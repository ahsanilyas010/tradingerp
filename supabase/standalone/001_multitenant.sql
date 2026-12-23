-- TradeDesk ERP: multi-tenant schema for Supabase.
-- Run in the Supabase SQL editor of a project that runs nothing but TradeDesk. These files (001 to 007) are kept outside
-- supabase/migrations so that `supabase db push` never runs them: in a shared project they would replace the other apps'
-- sign-up steps. See README, "Sharing a Supabase project that already runs other apps".
--
-- Model
--   tenants          one row per customer business (the thing you sell to)
--   tenant_members   which login belongs to which tenant (one tenant per login for now)
--   tenant_data      the tenant's business data (one JSON snapshot per tenant)
--   platform_admins  you, the founder. Not readable from the browser at all.
--
-- Isolation: every table has row-level security. A signed-in user can only see rows of
-- their own tenant. Nothing the browser sends can change plan, status or admin rights.
-- The founder dashboard reads through security-definer functions that check platform_admins.

do $$ begin
  if to_regclass('public.user_roles') is not null or to_regclass('public.tradedesk_logins') is not null then
    raise exception 'This project already runs other apps. Use supabase/shared/tradedesk_shared_project.sql instead.';
  end if;
end $$;

create extension if not exists pgcrypto;

-- ───────────────────────── tables ─────────────────────────
create table if not exists public.tenants (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(name) between 2 and 120),
  edition       text not null check (edition in ('distribution','importer','retail','wholesale','services','manufacturing','automotive','exporter')),
  seed_mode     text not null default 'sample' check (seed_mode in ('sample','blank')),
  plan          text not null default 'trial' check (plan in ('trial','starter','growth','enterprise')),
  status        text not null default 'trial' check (status in ('trial','active','suspended','cancelled')),
  trial_ends_at timestamptz not null default (now() + interval '14 days'),
  country       text,
  phone         text,
  notes         text,                       -- founder-only notes (never returned to the tenant, see my_workspace)
  created_at    timestamptz not null default now()
);

create table if not exists public.tenant_members (
  tenant_id    uuid not null references public.tenants(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  email        text,
  full_name    text,
  role         text not null default 'member' check (role in ('owner','admin','member')),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz,
  primary key (tenant_id, user_id),
  unique (user_id)                          -- one workspace per login for now
);
create index if not exists tenant_members_tenant_idx on public.tenant_members(tenant_id);

create table if not exists public.tenant_data (
  tenant_id  uuid primary key references public.tenants(id) on delete cascade,
  snapshot   jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.platform_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ───────────────────────── helpers ─────────────────────────
create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;

create or replace function public.my_tenant_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select tenant_id from public.tenant_members where user_id = auth.uid();
$$;

-- A tenant can read and write its data while active, or on trial that has not run out.
create or replace function public.tenant_is_open(tid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.tenants t
    where t.id = tid and (t.status = 'active' or (t.status = 'trial' and t.trial_ends_at > now()))
  );
$$;

-- ───────────────────────── row-level security ─────────────────────────
alter table public.tenants         enable row level security;
alter table public.tenant_members  enable row level security;
alter table public.tenant_data     enable row level security;
alter table public.platform_admins enable row level security;   -- no policies: closed to the browser

drop policy if exists tenants_select on public.tenants;
create policy tenants_select on public.tenants for select to authenticated
  using (id in (select public.my_tenant_ids()));

drop policy if exists members_select on public.tenant_members;
create policy members_select on public.tenant_members for select to authenticated
  using (tenant_id in (select public.my_tenant_ids()));

drop policy if exists data_select on public.tenant_data;
create policy data_select on public.tenant_data for select to authenticated
  using (tenant_id in (select public.my_tenant_ids()) and public.tenant_is_open(tenant_id));
drop policy if exists data_insert on public.tenant_data;
create policy data_insert on public.tenant_data for insert to authenticated
  with check (tenant_id in (select public.my_tenant_ids()) and public.tenant_is_open(tenant_id));
drop policy if exists data_update on public.tenant_data;
create policy data_update on public.tenant_data for update to authenticated
  using (tenant_id in (select public.my_tenant_ids()) and public.tenant_is_open(tenant_id))
  with check (tenant_id in (select public.my_tenant_ids()) and public.tenant_is_open(tenant_id));

-- The browser may read, and only through the policies above. All writes to tenants,
-- tenant_members and platform_admins go through the functions below or the SQL editor.
revoke all on public.tenants, public.tenant_members, public.tenant_data, public.platform_admins from anon, authenticated;
grant select on public.tenants, public.tenant_members to authenticated;
grant select, insert, update on public.tenant_data to authenticated;

-- ───────────────────────── sign-up ─────────────────────────
-- The browser calls auth.signUp with the company and business type as metadata. This trigger
-- turns that into a tenant plus an owner membership in the same transaction, so sign-up works
-- even when email confirmation is on. Metadata is user-controlled, so every value is validated.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  nm text := btrim(coalesce(new.raw_user_meta_data->>'company', ''));
  ed text := coalesce(new.raw_user_meta_data->>'edition', 'distribution');
  sm text := coalesce(new.raw_user_meta_data->>'seed_mode', 'sample');
  tid uuid;
begin
  if char_length(nm) < 2 then
    return new;                                   -- e.g. a user you add by hand: no tenant
  end if;
  if ed not in ('distribution','importer','retail','wholesale','services','manufacturing','automotive','exporter') then ed := 'distribution'; end if;
  if sm not in ('sample','blank') then sm := 'sample'; end if;
  insert into public.tenants (name, edition, seed_mode, phone, country)
    values (left(nm, 120), ed, sm, left(new.raw_user_meta_data->>'phone', 40), left(new.raw_user_meta_data->>'country', 60))
    returning id into tid;
  insert into public.tenant_members (tenant_id, user_id, email, full_name, role)
    values (tid, new.id, new.email, left(coalesce(new.raw_user_meta_data->>'full_name', ''), 120), 'owner');
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ───────────────────────── functions the app calls ─────────────────────────
-- Everything about the signed-in user in one call. Founder notes are not included.
create or replace function public.my_workspace() returns jsonb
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

create or replace function public.touch_member() returns void
language sql security definer set search_path = public as $$
  update public.tenant_members set last_seen_at = now() where user_id = auth.uid();
$$;

-- ───────────────────────── founder dashboard ─────────────────────────
create or replace function public.founder_overview() returns jsonb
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

create or replace function public.founder_set_tenant(p_tenant uuid, p_status text default null, p_plan text default null,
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

-- Only signed-in users may call these (they check the caller themselves where it matters).
revoke all on function public.is_platform_admin(), public.my_tenant_ids(), public.tenant_is_open(uuid),
  public.my_workspace(), public.touch_member(), public.founder_overview(),
  public.founder_set_tenant(uuid, text, text, timestamptz, text) from public, anon;
grant execute on function public.is_platform_admin(), public.my_tenant_ids(), public.tenant_is_open(uuid),
  public.my_workspace(), public.touch_member(), public.founder_overview(),
  public.founder_set_tenant(uuid, text, text, timestamptz, text) to authenticated;

-- ───────────────────────── make yourself the founder ─────────────────────────
-- 1. Register normally in the app with your own email.
-- 2. Then run (once, with your email):
--      insert into public.platform_admins (user_id) select id from auth.users where email = 'you@example.com';
