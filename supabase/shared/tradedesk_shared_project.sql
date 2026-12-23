-- TradeDesk ERP accounts inside a Supabase project that ALREADY runs other apps (the APT CRM project).
-- The end state of supabase/migrations 001 to 007 in one file. Do not run those files, or setup-accounts-database.sql, in a shared
-- project: they would replace the other apps' handle_new_user() and on_auth_user_created.
--
-- This file only adds objects:
--   * TradeDesk's own tables and functions.
--   * Its own sign-up trigger, tradedesk_on_signup. It ignores every sign-up that does not carry app = 'tradedesk'.
--     It runs after on_auth_user_created (triggers fire in name order) and removes the APT CRM profile and rider role
--     which that trigger has just given to the new TradeDesk login.
--   * A restrictive policy on the APT CRM tables that any signed-in user could otherwise use, and a trigger that refuses
--     orders and returns from TradeDesk logins.
-- Then run supabase/migrations/008_auth_mail_and_copies.sql (and anything numbered after it that says it is safe here).
-- To undo: supabase/shared/tradedesk_shared_project_undo.sql
begin;

do $$ begin
  if to_regclass('public.tenants') is not null then raise exception 'public.tenants already exists: TradeDesk may already be installed here.'; end if;
  if to_regclass('public.user_roles') is null or to_regclass('public.profiles') is null then raise exception 'This is not the shared APT CRM project. Use the plain migrations instead.'; end if;
end $$;

-- ───────────── tables ─────────────
create table public.tradedesk_logins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table public.tenants (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(name) between 2 and 120),
  edition       text not null check (edition in ('distribution','importer','retail','wholesale','services','manufacturing','automotive','exporter')),
  seed_mode     text not null default 'sample' check (seed_mode in ('sample','blank')),
  plan          text not null default 'trial' check (plan in ('trial','starter','growth','enterprise')),
  status        text not null default 'trial' check (status in ('trial','active','suspended','cancelled')),
  trial_ends_at timestamptz not null default (now() + interval '14 days'),
  country       text,
  phone         text,
  notes         text,
  created_at    timestamptz not null default now()
);
create table public.tenant_members (
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  email        text,
  full_name    text,
  role         text not null default 'member',
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz,
  primary key (tenant_id, user_id),
  unique (user_id),
  constraint tenant_members_role_check check (role in ('owner','admin','member','accounts','sales','storekeeper','viewer'))
);
create index tenant_members_tenant_idx on public.tenant_members(tenant_id);
create table public.tenant_data (
  tenant_id  uuid primary key references public.tenants(id) on delete cascade,
  snapshot   jsonb not null,
  updated_at timestamptz not null default now(),
  version    integer not null default 1
);
create table public.platform_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table public.tenant_invites (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  email       text not null,
  role        text not null,
  token       text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  invited_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  constraint tenant_invites_role_check check (role in ('admin','member','accounts','sales','storekeeper','viewer'))
);
create unique index tenant_invites_one_pending on public.tenant_invites (tenant_id, lower(email)) where accepted_at is null;
create table public.tenant_invite_emails (
  id        uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  email     text not null,
  sent_at   timestamptz not null default now()
);
create index tenant_invite_emails_idx on public.tenant_invite_emails (tenant_id, lower(email), sent_at desc);

alter table public.tradedesk_logins enable row level security;
alter table public.tenants enable row level security;
alter table public.tenant_members enable row level security;
alter table public.tenant_data enable row level security;
alter table public.platform_admins enable row level security;
alter table public.tenant_invites enable row level security;
alter table public.tenant_invite_emails enable row level security;
revoke all on public.tradedesk_logins, public.tenants, public.tenant_members, public.tenant_data, public.platform_admins,
  public.tenant_invites, public.tenant_invite_emails from anon, authenticated;
grant select on public.tenants, public.tenant_members, public.tenant_data to authenticated;

-- ───────────── functions ─────────────
create function public.is_tradedesk_login() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tradedesk_logins where user_id = auth.uid());
$$;
create function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;
create function public.my_tenant_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select tenant_id from public.tenant_members where user_id = auth.uid();
$$;
create function public.tenant_is_open(tid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.tenants t
    where t.id = tid and (t.status = 'active' or (t.status = 'trial' and t.trial_ends_at > now()))
  );
$$;
create function public.my_workspace() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'is_founder', public.is_platform_admin(),
    'role', m.role,
    'full_name', m.full_name,
    'tenant', case when t.id is null then null else jsonb_build_object(
        'id', t.id, 'name', t.name, 'edition', t.edition, 'seed_mode', t.seed_mode, 'plan', t.plan,
        'status', t.status, 'trial_ends_at', t.trial_ends_at, 'created_at', t.created_at,
        'open', public.tenant_is_open(t.id)) end
  )
  from (select 1) x
  left join public.tenant_members m on m.user_id = auth.uid()
  left join public.tenants t on t.id = m.tenant_id;
$$;
create function public.touch_member() returns void
language sql security definer set search_path = public as $$
  update public.tenant_members set last_seen_at = now() where user_id = auth.uid();
$$;
create function public.founder_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not authorized' using errcode = '42501'; end if;
  return jsonb_build_object(
    'tenants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'edition', t.edition, 'seed_mode', t.seed_mode, 'plan', t.plan, 'status', t.status,
        'trial_ends_at', t.trial_ends_at, 'created_at', t.created_at, 'country', t.country, 'phone', t.phone, 'notes', t.notes,
        'members', (select count(*) from public.tenant_members m where m.tenant_id = t.id),
        'owner_email', (select m.email from public.tenant_members m where m.tenant_id = t.id and m.role = 'owner' limit 1),
        'owner_name', (select m.full_name from public.tenant_members m where m.tenant_id = t.id and m.role = 'owner' limit 1),
        'last_seen_at', (select max(m.last_seen_at) from public.tenant_members m where m.tenant_id = t.id),
        'data_kb', coalesce((select (pg_column_size(d.snapshot) / 1024) from public.tenant_data d where d.tenant_id = t.id), 0),
        'data_updated_at', (select d.updated_at from public.tenant_data d where d.tenant_id = t.id),
        'invoices', coalesce((select jsonb_array_length(d.snapshot->'db'->'invoices') from public.tenant_data d where d.tenant_id = t.id), 0),
        'customers', coalesce((select jsonb_array_length(d.snapshot->'db'->'customers') from public.tenant_data d where d.tenant_id = t.id), 0)
      ) order by t.created_at desc) from public.tenants t), '[]'::jsonb),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('tenant_id', m.tenant_id, 'email', m.email, 'full_name', m.full_name, 'role', m.role,
        'created_at', m.created_at, 'last_seen_at', m.last_seen_at) order by m.created_at)
      from public.tenant_members m), '[]'::jsonb)
  );
end $$;
create function public.founder_set_tenant(p_tenant uuid, p_status text default null, p_plan text default null,
                                                    p_trial_ends timestamptz default null, p_notes text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not authorized' using errcode = '42501'; end if;
  update public.tenants set
    status        = coalesce(p_status, status),
    plan          = coalesce(p_plan, plan),
    trial_ends_at = coalesce(p_trial_ends, trial_ends_at),
    notes         = coalesce(p_notes, notes)
  where id = p_tenant;
end $$;
create function public.snapshot_version(p_tenant uuid) returns integer
language sql stable security definer set search_path = public as $$
  select d.version from public.tenant_data d
  where d.tenant_id = p_tenant and p_tenant in (select public.my_tenant_ids()) and public.tenant_is_open(p_tenant);
$$;
create function public.save_snapshot(p_tenant uuid, p_snapshot jsonb, p_expected integer) returns integer
language plpgsql security definer set search_path = public as $$
declare v integer;
begin
  if p_tenant not in (select public.my_tenant_ids()) or not public.tenant_is_open(p_tenant) then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  if exists (select 1 from public.tenant_members where tenant_id = p_tenant and user_id = auth.uid() and role = 'viewer') then
    raise exception 'Viewers have read-only access.' using errcode = '42501';
  end if;
  if coalesce(p_expected, 0) = 0 then
    insert into public.tenant_data (tenant_id, snapshot, version) values (p_tenant, p_snapshot, 1)
      on conflict (tenant_id) do nothing returning version into v;
  else
    update public.tenant_data set snapshot = p_snapshot, version = version + 1, updated_at = now()
      where tenant_id = p_tenant and version = p_expected returning version into v;
  end if;
  if v is null then raise exception 'conflict' using errcode = '40001'; end if;
  return v;
end $$;
create function public.invite_info(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object('valid', true, 'company', t.name, 'email', i.email, 'role', i.role)
    from public.tenant_invites i join public.tenants t on t.id = i.tenant_id
    where i.token = p_token and i.accepted_at is null and i.expires_at > now()
  ), jsonb_build_object('valid', false));
$$;
create function public.accept_invite(p_token text) returns void
language plpgsql security definer set search_path = public as $$
declare inv public.tenant_invites; me text; nm text;
begin
  if auth.uid() is null then raise exception 'not authorized' using errcode = '42501'; end if;
  if exists (select 1 from public.tenant_members where user_id = auth.uid()) then
    raise exception 'This login already belongs to a workspace.';
  end if;
  select email, raw_user_meta_data->>'full_name' into me, nm from auth.users where id = auth.uid();
  select * into inv from public.tenant_invites
    where token = p_token and accepted_at is null and expires_at > now() and lower(email) = lower(me) for update;
  if not found then raise exception 'This invitation is invalid, has expired, or was sent to a different email address.'; end if;
  insert into public.tenant_members (tenant_id, user_id, email, full_name, role)
    values (inv.tenant_id, auth.uid(), me, left(coalesce(nm, ''), 120), inv.role);
  update public.tenant_invites set accepted_at = now() where id = inv.id;
end $$;
create function public.list_team() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare tid uuid; r text;
begin
  select tenant_id, role into tid, r from public.tenant_members where user_id = auth.uid();
  if tid is null then raise exception 'not authorized' using errcode = '42501'; end if;
  return jsonb_build_object(
    'me', auth.uid(), 'role', r,
    'members', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', m.email, 'full_name', m.full_name, 'role', m.role,
                'created_at', m.created_at, 'last_seen_at', m.last_seen_at) order by (m.role = 'owner') desc, m.created_at)
              from public.tenant_members m where m.tenant_id = tid), '[]'::jsonb),
    'invites', case when r in ('owner','admin') then coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'email', i.email, 'role', i.role,
                'token', i.token, 'created_at', i.created_at, 'expires_at', i.expires_at,
                'emailed_at', (select max(l.sent_at) from public.tenant_invite_emails l where l.tenant_id = tid and lower(l.email) = lower(i.email))) order by i.created_at desc)
              from public.tenant_invites i where i.tenant_id = tid and i.accepted_at is null and i.expires_at > now()), '[]'::jsonb) else '[]'::jsonb end
  );
end $$;
create function public.create_invite(p_email text, p_role text) returns jsonb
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
    if r <> 'owner' and (inv.role = 'admin' or p_role = 'admin') then raise exception 'Only the owner can change an admin invitation.'; end if;
    update public.tenant_invites set role = p_role, expires_at = now() + interval '7 days', invited_by = auth.uid() where id = inv.id returning * into inv;
  else
    if (select count(*) from public.tenant_members where tenant_id = tid)
     + (select count(*) from public.tenant_invites where tenant_id = tid and accepted_at is null and expires_at > now()) >= 25 then
      raise exception 'Team size limit reached.';
    end if;
    delete from public.tenant_invites where tenant_id = tid and lower(email) = em and accepted_at is null;   -- only an expired one can be here
    insert into public.tenant_invites (tenant_id, email, role, invited_by) values (tid, em, p_role, auth.uid()) returning * into inv;
  end if;
  return jsonb_build_object('id', inv.id, 'email', inv.email, 'role', inv.role, 'token', inv.token, 'expires_at', inv.expires_at);
end $$;
create function public.revoke_invite(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.tenant_invites i where i.id = p_id and i.accepted_at is null
    and exists (select 1 from public.tenant_members m where m.user_id = auth.uid() and m.tenant_id = i.tenant_id and m.role in ('owner','admin'));
  if not found then raise exception 'not authorized' using errcode = '42501'; end if;
end $$;
create function public.remove_member(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare tid uuid; r text; tr text;
begin
  select tenant_id, role into tid, r from public.tenant_members where user_id = auth.uid() and role in ('owner','admin');
  if tid is null then raise exception 'not authorized' using errcode = '42501'; end if;
  select role into tr from public.tenant_members where tenant_id = tid and user_id = p_user;
  if tr is null then raise exception 'That person is not in your team.'; end if;
  if p_user = auth.uid() then raise exception 'You cannot remove yourself.'; end if;
  if tr = 'owner' then raise exception 'The owner cannot be removed.'; end if;
  if tr = 'admin' and r <> 'owner' then raise exception 'Only the owner can remove an admin.'; end if;
  delete from public.tenant_members where tenant_id = tid and user_id = p_user;
end $$;
create function public.set_member_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare tid uuid; r text; tr text;
begin
  select tenant_id, role into tid, r from public.tenant_members where user_id = auth.uid() and role in ('owner','admin');
  if tid is null then raise exception 'Only the owner or an admin can change roles.' using errcode = '42501'; end if;
  if p_role not in ('admin','member','accounts','sales','storekeeper','viewer') then raise exception 'Choose a role.'; end if;
  select role into tr from public.tenant_members where tenant_id = tid and user_id = p_user;
  if tr is null then raise exception 'That person is not in your team.'; end if;
  if tr = 'owner' then raise exception 'The owner role cannot be changed.'; end if;
  if r = 'admin' and (tr = 'admin' or p_role = 'admin') then raise exception 'Only the owner can add or change admins.'; end if;
  update public.tenant_members set role = p_role where tenant_id = tid and user_id = p_user;
end $$;
create function public.claim_invite_email(p_email text) returns uuid
language plpgsql security definer set search_path = public as $$
declare tid uuid; em text := lower(btrim(coalesce(p_email, ''))); lid uuid;
begin
  select tenant_id into tid from public.tenant_members where user_id = auth.uid() and role in ('owner','admin');
  if tid is null then raise exception 'not authorized' using errcode = '42501'; end if;
  if exists (select 1 from public.tenant_invite_emails where tenant_id = tid and lower(email) = em and sent_at > now() - interval '1 minute') then
    raise exception 'An email was just sent to this address. Please wait a minute before sending it again.';
  end if;
  if (select count(*) from public.tenant_invite_emails where tenant_id = tid and lower(email) = em and sent_at > now() - interval '1 day') >= 3 then
    raise exception 'This address has already been emailed 3 times today. Share the invite link instead.';
  end if;
  if (select count(*) from public.tenant_invite_emails where tenant_id = tid and sent_at > now() - interval '1 hour') >= 20 then
    raise exception 'Hourly invite email limit reached. Please try again later or share the invite link.';
  end if;
  insert into public.tenant_invite_emails (tenant_id, email) values (tid, em) returning id into lid;
  return lid;
end $$;
create function public.release_invite_email(p_log uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.tenant_invite_emails l where l.id = p_log
    and exists (select 1 from public.tenant_members m where m.user_id = auth.uid() and m.tenant_id = l.tenant_id and m.role in ('owner','admin'));
$$;
create function public.tradedesk_handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  tok text := nullif(btrim(coalesce(new.raw_user_meta_data->>'invite_token', '')), '');
  inv public.tenant_invites;
  nm text := btrim(coalesce(new.raw_user_meta_data->>'company', ''));
  ed text := coalesce(new.raw_user_meta_data->>'edition', 'distribution');
  sm text := coalesce(new.raw_user_meta_data->>'seed_mode', 'sample');
  tid uuid;
begin
  if coalesce(new.raw_user_meta_data->>'app', '') <> 'tradedesk' then return new; end if;   -- another app's sign-up
  insert into public.tradedesk_logins (user_id) values (new.id);
  delete from public.user_roles where user_id = new.id;
  delete from public.profiles where id = new.id;
  if tok is not null then
    select * into inv from public.tenant_invites
      where token = tok and accepted_at is null and expires_at > now() and lower(email) = lower(new.email) for update;
    if not found then
      raise exception 'This invitation is invalid, has expired, or was sent to a different email address.';
    end if;
    insert into public.tenant_members (tenant_id, user_id, email, full_name, role)
      values (inv.tenant_id, new.id, new.email, left(coalesce(new.raw_user_meta_data->>'full_name', ''), 120), inv.role);
    update public.tenant_invites set accepted_at = now() where id = inv.id;
    return new;
  end if;
  if char_length(nm) < 2 then return new; end if;
  if ed not in ('distribution','importer','retail','wholesale','services','manufacturing','automotive','exporter') then ed := 'distribution'; end if;
  if sm not in ('sample','blank') then sm := 'sample'; end if;
  insert into public.tenants (name, edition, seed_mode, phone, country)
    values (left(nm, 120), ed, sm, left(new.raw_user_meta_data->>'phone', 40), left(new.raw_user_meta_data->>'country', 60))
    returning id into tid;
  insert into public.tenant_members (tenant_id, user_id, email, full_name, role)
    values (tid, new.id, new.email, left(coalesce(new.raw_user_meta_data->>'full_name', ''), 120), 'owner');
  return new;
end $$;

revoke all on function public.is_tradedesk_login(), public.is_platform_admin(), public.my_tenant_ids(), public.tenant_is_open(uuid),
  public.my_workspace(), public.touch_member(), public.founder_overview(), public.founder_set_tenant(uuid, text, text, timestamptz, text),
  public.snapshot_version(uuid), public.save_snapshot(uuid, jsonb, integer), public.accept_invite(text), public.list_team(),
  public.create_invite(text, text), public.revoke_invite(uuid), public.remove_member(uuid), public.set_member_role(uuid, text),
  public.claim_invite_email(text), public.release_invite_email(uuid), public.invite_info(text) from public, anon;
grant execute on function public.is_tradedesk_login(), public.is_platform_admin(), public.my_tenant_ids(), public.tenant_is_open(uuid),
  public.my_workspace(), public.touch_member(), public.founder_overview(), public.founder_set_tenant(uuid, text, text, timestamptz, text),
  public.snapshot_version(uuid), public.save_snapshot(uuid, jsonb, integer), public.accept_invite(text), public.list_team(),
  public.create_invite(text, text), public.revoke_invite(uuid), public.remove_member(uuid), public.set_member_role(uuid, text),
  public.claim_invite_email(text), public.release_invite_email(uuid), public.invite_info(text) to authenticated;
grant execute on function public.invite_info(text) to anon;   -- needed before the person has an account
revoke all on function public.tradedesk_handle_new_user() from public, anon, authenticated;

-- ───────────── row-level security ─────────────
create policy tenants_select on public.tenants for select to authenticated using (id in (select public.my_tenant_ids()));
create policy members_select on public.tenant_members for select to authenticated using (tenant_id in (select public.my_tenant_ids()));
create policy data_select on public.tenant_data for select to authenticated
  using (tenant_id in (select public.my_tenant_ids()) and public.tenant_is_open(tenant_id));

-- Keep TradeDesk logins out of APT CRM. Restrictive policies are ANDed with the existing ones, so nothing changes for
-- any other login.
do $$ declare t text; begin
  foreach t in array array['app_settings','areas','products','stores','profiles','push_subscriptions'] loop
    execute format('create policy "not for tradedesk logins" on public.%I as restrictive for all to authenticated using (not (select public.is_tradedesk_login())) with check (not (select public.is_tradedesk_login()))', t);
  end loop;
end $$;

-- submit_order() and create_return() only check that the caller is signed in. A trigger keeps TradeDesk logins out of
-- them without touching either function.
create function public.tradedesk_block_apt_write() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_tradedesk_login() then raise exception 'not authorized' using errcode = '42501'; end if;
  return new;
end $$;
revoke all on function public.tradedesk_block_apt_write() from public, anon, authenticated;
create trigger a_tradedesk_block before insert on public.orders for each row execute function public.tradedesk_block_apt_write();
create trigger a_tradedesk_block before insert on public.returns for each row execute function public.tradedesk_block_apt_write();

-- ───────────── sign-up ─────────────
create trigger tradedesk_on_signup after insert on auth.users
  for each row execute function public.tradedesk_handle_new_user();

commit;
