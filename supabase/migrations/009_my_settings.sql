-- Personal settings: each person's own name, colours, text size, start page and menu.
-- Works in a TradeDesk-only project (after 001 to 008) and in the shared APT CRM project (after
-- shared/tradedesk_shared_project.sql and 008): it only touches TradeDesk's own table and functions.
alter table public.tenant_members add column if not exists settings jsonb not null default '{}'::jsonb;

-- A person can change only their own row, and only these two columns. Role, workspace and email stay out of reach.
create or replace function public.save_my_profile(p_name text, p_settings jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 120 then raise exception 'Please enter your full name.'; end if;
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' or octet_length(p_settings::text) > 8000 then raise exception 'These settings cannot be saved.'; end if;
  update public.tenant_members set full_name = btrim(p_name), settings = p_settings where user_id = auth.uid();
  if not found then raise exception 'not authorized' using errcode = '42501'; end if;
end $$;
revoke all on function public.save_my_profile(text, jsonb) from public, anon;
grant execute on function public.save_my_profile(text, jsonb) to authenticated;

create or replace function public.my_workspace() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'is_founder', public.is_platform_admin(),
    'role', m.role,
    'full_name', m.full_name,
    'email_verified', m.email_verified_at is not null,
    'settings', coalesce(m.settings, '{}'::jsonb),
    'tenant', case when t.id is null then null else jsonb_build_object(
        'id', t.id, 'name', t.name, 'edition', t.edition, 'seed_mode', t.seed_mode, 'plan', t.plan,
        'status', t.status, 'trial_ends_at', t.trial_ends_at, 'created_at', t.created_at,
        'open', public.tenant_is_open(t.id)) end
  )
  from (select 1) x
  left join public.tenant_members m on m.user_id = auth.uid()
  left join public.tenants t on t.id = m.tenant_id;
$$;
