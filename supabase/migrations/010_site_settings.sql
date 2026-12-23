-- Site settings: what the people who run TradeDesk change from the founder dashboard instead of in the code (contact
-- details, plans and prices, trial length, people per workspace, legal text).
-- Works in a TradeDesk-only project (after 001 to 009) and in the shared APT CRM project (after
-- shared/tradedesk_shared_project.sql, 008 and 009): it only touches TradeDesk's own tables and functions.
-- Nothing changes until something is saved: with no row, the values below are the ones used so far.
create table if not exists public.tradedesk_site_settings (
  id              boolean primary key default true check (id),                                             -- one row at most
  public_values   jsonb not null default '{}'::jsonb check (jsonb_typeof(public_values) = 'object'),       -- anyone can read these
  private_values  jsonb not null default '{}'::jsonb check (jsonb_typeof(private_values) = 'object'),      -- founders only
  updated_at      timestamptz not null default now(),
  updated_by      uuid references auth.users(id) on delete set null
);
alter table public.tradedesk_site_settings enable row level security;
revoke all on public.tradedesk_site_settings from public, anon, authenticated;                              -- only through the functions below

create or replace function public.tradedesk_trial_days() returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select (public_values->>'trialDays')::integer from public.tradedesk_site_settings), 14);
$$;
create or replace function public.tradedesk_team_limit() returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select (public_values->>'teamLimit')::integer from public.tradedesk_site_settings), 25);
$$;
create or replace function public.tradedesk_plan_ids() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce((select array(select p->>'id' from jsonb_array_elements(private_values->'plans') p)
                   from public.tradedesk_site_settings where jsonb_typeof(private_values->'plans') = 'array'),
                  array['starter', 'growth', 'enterprise']);
$$;
revoke all on function public.tradedesk_trial_days(), public.tradedesk_team_limit(), public.tradedesk_plan_ids() from public, anon, authenticated;

-- What the public pages need. Prices and the plan list are not in it.
create or replace function public.site_settings() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select public_values from public.tradedesk_site_settings), '{}'::jsonb);
$$;
revoke all on function public.site_settings() from public;
grant execute on function public.site_settings() to anon, authenticated;

create or replace function public.founder_site_settings() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not authorized' using errcode = '42501'; end if;
  return coalesce((select jsonb_build_object('public', public_values, 'private', private_values, 'updated_at', updated_at)
                   from public.tradedesk_site_settings),
                  jsonb_build_object('public', '{}'::jsonb, 'private', '{}'::jsonb, 'updated_at', null));
end $$;

create or replace function public.founder_save_site_settings(p_public jsonb, p_private jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare plans jsonb := p_private->'plans'; gone text;
begin
  if not public.is_platform_admin() then raise exception 'not authorized' using errcode = '42501'; end if;
  if jsonb_typeof(p_public) is distinct from 'object' or jsonb_typeof(p_private) is distinct from 'object'
     or octet_length(p_public::text) + octet_length(p_private::text) > 300000 then
    raise exception 'These settings cannot be saved.';
  end if;
  -- The database itself uses these, so a wrong value must never get in.
  if p_public ? 'trialDays' and (p_public->>'trialDays') !~ '^[1-9][0-9]{0,2}$' then raise exception 'The free trial must be 1 to 999 days.'; end if;
  if p_public ? 'teamLimit' and (p_public->>'teamLimit') !~ '^[1-9][0-9]{0,3}$' then raise exception 'People per workspace must be 1 to 9999.'; end if;
  if p_public ? 'whatsapp' and (p_public->>'whatsapp') !~ '^[1-9][0-9]{7,14}$' then raise exception 'Enter the WhatsApp number with its country code.'; end if;
  if p_public ? 'email' and (p_public->>'email') !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then raise exception 'Enter a valid contact email.'; end if;
  if jsonb_typeof(plans) is distinct from 'array' then raise exception 'Add at least one plan.'; end if;
  if jsonb_array_length(plans) not between 1 and 20 then raise exception 'Keep between 1 and 20 plans.'; end if;
  if exists (select 1 from jsonb_array_elements(plans) p where coalesce(p->>'id', '') !~ '^[a-z0-9][a-z0-9-]{0,39}$' or p->>'id' = 'trial'
               or char_length(btrim(coalesce(p->>'name', ''))) not between 1 and 40
               or case when jsonb_typeof(p->'price') = 'number' then (p->>'price')::numeric not between 0 and 100000000 else true end) then
    raise exception 'Every plan needs a name and a monthly price.';
  end if;
  if (select count(distinct p->>'id') from jsonb_array_elements(plans) p) < jsonb_array_length(plans) then raise exception 'Two plans have the same name.'; end if;
  select t.name into gone from public.tenants t
    where t.plan <> 'trial' and t.plan not in (select p->>'id' from jsonb_array_elements(plans) p) limit 1;
  if gone is not null then raise exception '% is on a plan you removed. Move them to another plan first.', gone; end if;
  insert into public.tradedesk_site_settings (id, public_values, private_values, updated_at, updated_by)
    values (true, p_public, p_private, now(), auth.uid())
  on conflict (id) do update set public_values = excluded.public_values, private_values = excluded.private_values,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by;
end $$;
revoke all on function public.founder_site_settings(), public.founder_save_site_settings(jsonb, jsonb) from public, anon;
grant execute on function public.founder_site_settings(), public.founder_save_site_settings(jsonb, jsonb) to authenticated;

-- New workspaces get the trial length that is set now. A running trial keeps its own end date.
alter table public.tenants alter column trial_ends_at set default (now() + make_interval(days => public.tradedesk_trial_days()));

-- Plans are named by the founder, so the list is checked where a plan is set instead of being fixed in the table.
alter table public.tenants drop constraint if exists tenants_plan_check;
alter table public.tenants add constraint tenants_plan_check check (plan ~ '^[a-z0-9][a-z0-9-]{0,39}$');

create or replace function public.founder_set_tenant(p_tenant uuid, p_status text default null, p_plan text default null,
                                                     p_trial_ends timestamptz default null, p_notes text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not authorized' using errcode = '42501'; end if;
  if p_plan <> 'trial' and p_plan <> all (public.tradedesk_plan_ids()) then raise exception 'That plan no longer exists. Choose another one.'; end if;
  update public.tenants set
    status        = coalesce(p_status, status),
    plan          = coalesce(p_plan, plan),
    trial_ends_at = coalesce(p_trial_ends, trial_ends_at),
    notes         = coalesce(p_notes, notes)
  where id = p_tenant;
end $$;

-- As before, with the limit from the site settings instead of 25.
create or replace function public.create_invite(p_email text, p_role text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tid uuid; r text; em text := lower(btrim(coalesce(p_email, ''))); inv public.tenant_invites;
begin
  select tenant_id, role into tid, r from public.tenant_members where user_id = auth.uid() and role in ('owner','admin');
  if tid is null then raise exception 'not authorized' using errcode = '42501'; end if;
  if em !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then raise exception 'Enter a valid email address.'; end if;
  if p_role not in ('admin','member','accounts','sales','storekeeper','viewer') then raise exception 'Choose a role.'; end if;
  if p_role = 'admin' and r <> 'owner' then raise exception 'Only the owner can invite an admin.'; end if;
  if exists (select 1 from public.tenant_members where tenant_id = tid and lower(email) = em) then raise exception 'That person is already in your team.'; end if;
  select * into inv from public.tenant_invites where tenant_id = tid and lower(email) = em and accepted_at is null for update;
  if found and inv.expires_at > now() then
    -- a live invitation for this address: keep its link, apply the role (an admin may not touch an admin invite)
    if r <> 'owner' and (inv.role = 'admin' or p_role = 'admin') then raise exception 'Only the owner can change an admin invitation.'; end if;
    update public.tenant_invites set role = p_role, expires_at = now() + interval '7 days', invited_by = auth.uid() where id = inv.id returning * into inv;
  else
    if (select count(*) from public.tenant_members where tenant_id = tid)
     + (select count(*) from public.tenant_invites where tenant_id = tid and accepted_at is null and expires_at > now()) >= public.tradedesk_team_limit() then
      raise exception 'Team size limit reached.';
    end if;
    delete from public.tenant_invites where tenant_id = tid and lower(email) = em and accepted_at is null;   -- only an expired one can be here
    insert into public.tenant_invites (tenant_id, email, role, invited_by) values (tid, em, p_role, auth.uid()) returning * into inv;
  end if;
  return jsonb_build_object('id', inv.id, 'email', inv.email, 'role', inv.role, 'token', inv.token, 'expires_at', inv.expires_at);
end $$;
revoke all on function public.founder_set_tenant(uuid, text, text, timestamptz, text), public.create_invite(text, text) from public, anon;
grant execute on function public.founder_set_tenant(uuid, text, text, timestamptz, text), public.create_invite(text, text) to authenticated;
