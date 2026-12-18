-- TradeDesk ERP: staff invites and safe concurrent saving. Run after 001_multitenant.sql.
--
-- Invites: an owner or admin invites a colleague by email and role. The colleague opens the invite
-- link, creates (or signs in to) an account with that same email, and joins the workspace.
-- Roles: owner (one, the person who registered) · admin (can manage the team) · member.
--
-- Saving: the workspace is stored as one snapshot, so two people saving at once could overwrite
-- each other. Every snapshot now has a version; a save only succeeds if it was made from the latest
-- version, otherwise the database refuses it and the app asks the person to reload.

-- ───────────────────────── versioned snapshots ─────────────────────────
alter table public.tenant_data add column if not exists version integer not null default 1;

-- Writes now go only through save_snapshot() so the version check cannot be skipped.
drop policy if exists data_insert on public.tenant_data;
drop policy if exists data_update on public.tenant_data;
revoke insert, update on public.tenant_data from authenticated;

create or replace function public.save_snapshot(p_tenant uuid, p_snapshot jsonb, p_expected integer) returns integer
language plpgsql security definer set search_path = public as $$
declare v integer;
begin
  if p_tenant not in (select public.my_tenant_ids()) or not public.tenant_is_open(p_tenant) then
    raise exception 'not authorized' using errcode = '42501';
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

create or replace function public.snapshot_version(p_tenant uuid) returns integer
language sql stable security definer set search_path = public as $$
  select d.version from public.tenant_data d
  where d.tenant_id = p_tenant and p_tenant in (select public.my_tenant_ids()) and public.tenant_is_open(p_tenant);
$$;

-- ───────────────────────── invites ─────────────────────────
create table if not exists public.tenant_invites (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenants(id) on delete cascade,
  email       text not null,
  role        text not null check (role in ('admin','member')),
  token       text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  invited_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz
);
create unique index if not exists tenant_invites_one_pending on public.tenant_invites (tenant_id, lower(email)) where accepted_at is null;
alter table public.tenant_invites enable row level security;     -- no policies: only the functions below touch it
revoke all on public.tenant_invites from anon, authenticated;

-- Sign-up: either join a workspace by invite, or start a new one (as in 001).
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  tok text := nullif(btrim(coalesce(new.raw_user_meta_data->>'invite_token', '')), '');
  inv public.tenant_invites;
  nm text := btrim(coalesce(new.raw_user_meta_data->>'company', ''));
  ed text := coalesce(new.raw_user_meta_data->>'edition', 'distribution');
  sm text := coalesce(new.raw_user_meta_data->>'seed_mode', 'sample');
  tid uuid;
begin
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

-- What the join page shows before the person has an account. The token is the secret.
create or replace function public.invite_info(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object('valid', true, 'company', t.name, 'email', i.email, 'role', i.role)
    from public.tenant_invites i join public.tenants t on t.id = i.tenant_id
    where i.token = p_token and i.accepted_at is null and i.expires_at > now()
  ), jsonb_build_object('valid', false));
$$;

-- For someone who already has a login but no workspace (for example after being removed from one).
create or replace function public.accept_invite(p_token text) returns void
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

-- ───────────────────────── team management ─────────────────────────
create or replace function public.list_team() returns jsonb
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
                'token', i.token, 'created_at', i.created_at, 'expires_at', i.expires_at) order by i.created_at desc)
              from public.tenant_invites i where i.tenant_id = tid and i.accepted_at is null), '[]'::jsonb) else '[]'::jsonb end
  );
end $$;

create or replace function public.create_invite(p_email text, p_role text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tid uuid; r text; em text := lower(btrim(coalesce(p_email, ''))); inv public.tenant_invites;
begin
  select tenant_id, role into tid, r from public.tenant_members where user_id = auth.uid() and role in ('owner','admin');
  if tid is null then raise exception 'not authorized' using errcode = '42501'; end if;
  if em !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then raise exception 'Enter a valid email address.'; end if;
  if p_role not in ('admin','member') then raise exception 'Choose a role.'; end if;
  if p_role = 'admin' and r <> 'owner' then raise exception 'Only the owner can invite an admin.'; end if;
  if exists (select 1 from public.tenant_members where lower(email) = em) then raise exception 'That email already belongs to a workspace.'; end if;
  if (select count(*) from public.tenant_members where tenant_id = tid)
   + (select count(*) from public.tenant_invites where tenant_id = tid and accepted_at is null and expires_at > now()) >= 25 then
    raise exception 'Team size limit reached.';
  end if;
  delete from public.tenant_invites where tenant_id = tid and lower(email) = em and accepted_at is null;   -- re-inviting refreshes the link
  insert into public.tenant_invites (tenant_id, email, role, invited_by) values (tid, em, p_role, auth.uid()) returning * into inv;
  return jsonb_build_object('id', inv.id, 'email', inv.email, 'role', inv.role, 'token', inv.token, 'expires_at', inv.expires_at);
end $$;

create or replace function public.revoke_invite(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.tenant_invites i where i.id = p_id and i.accepted_at is null
    and exists (select 1 from public.tenant_members m where m.user_id = auth.uid() and m.tenant_id = i.tenant_id and m.role in ('owner','admin'));
  if not found then raise exception 'not authorized' using errcode = '42501'; end if;
end $$;

create or replace function public.remove_member(p_user uuid) returns void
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

create or replace function public.set_member_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare tid uuid;
begin
  select tenant_id into tid from public.tenant_members where user_id = auth.uid() and role = 'owner';
  if tid is null then raise exception 'Only the owner can change roles.' using errcode = '42501'; end if;
  if p_role not in ('admin','member') then raise exception 'Choose a role.'; end if;
  update public.tenant_members set role = p_role where tenant_id = tid and user_id = p_user and role <> 'owner';
end $$;

revoke all on function public.save_snapshot(uuid, jsonb, integer), public.snapshot_version(uuid), public.accept_invite(text),
  public.list_team(), public.create_invite(text, text), public.revoke_invite(uuid), public.remove_member(uuid),
  public.set_member_role(uuid, text), public.invite_info(text) from public, anon;
grant execute on function public.save_snapshot(uuid, jsonb, integer), public.snapshot_version(uuid), public.accept_invite(text),
  public.list_team(), public.create_invite(text, text), public.revoke_invite(uuid), public.remove_member(uuid),
  public.set_member_role(uuid, text) to authenticated;
grant execute on function public.invite_info(text) to anon, authenticated;   -- needed before the person has an account
