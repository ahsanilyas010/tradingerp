-- TradeDesk ERP: business roles for screen access. Run after 002_staff_invites.sql.
--
-- Roles: owner, admin, member (staff), accounts, sales, storekeeper, viewer.
-- What each role can open is defined in the app (src/lib/access.js). The database only stores and
-- protects the role: who may hand it out, and that it cannot be edited from the browser directly.
-- Existing 'member' rows keep working (member is now called Staff in the app).

do $$
declare c record;
begin
  for c in select conrelid::regclass as tbl, conname from pg_constraint
           where contype = 'c' and conrelid in ('public.tenant_members'::regclass, 'public.tenant_invites'::regclass)
             and pg_get_constraintdef(oid) ilike '%role%' loop
    execute format('alter table %s drop constraint %I', c.tbl, c.conname);
  end loop;
end $$;

alter table public.tenant_members add constraint tenant_members_role_check
  check (role in ('owner','admin','member','accounts','sales','storekeeper','viewer'));
alter table public.tenant_invites add constraint tenant_invites_role_check
  check (role in ('admin','member','accounts','sales','storekeeper','viewer'));

create or replace function public.create_invite(p_email text, p_role text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare tid uuid; r text; em text := lower(btrim(coalesce(p_email, ''))); inv public.tenant_invites;
begin
  select tenant_id, role into tid, r from public.tenant_members where user_id = auth.uid() and role in ('owner','admin');
  if tid is null then raise exception 'not authorized' using errcode = '42501'; end if;
  if em !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then raise exception 'Enter a valid email address.'; end if;
  if p_role not in ('admin','member','accounts','sales','storekeeper','viewer') then raise exception 'Choose a role.'; end if;
  if p_role = 'admin' and r <> 'owner' then raise exception 'Only the owner can invite an admin.'; end if;
  if exists (select 1 from public.tenant_members where lower(email) = em) then raise exception 'That email already belongs to a workspace.'; end if;
  if (select count(*) from public.tenant_members where tenant_id = tid)
   + (select count(*) from public.tenant_invites where tenant_id = tid and accepted_at is null and expires_at > now()) >= 25 then
    raise exception 'Team size limit reached.';
  end if;
  delete from public.tenant_invites where tenant_id = tid and lower(email) = em and accepted_at is null;
  insert into public.tenant_invites (tenant_id, email, role, invited_by) values (tid, em, p_role, auth.uid()) returning * into inv;
  return jsonb_build_object('id', inv.id, 'email', inv.email, 'role', inv.role, 'token', inv.token, 'expires_at', inv.expires_at);
end $$;

-- The owner can set any role except owner. An admin can move people between the non-admin roles
-- but cannot touch admins or make anyone an admin.
create or replace function public.set_member_role(p_user uuid, p_role text) returns void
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

revoke all on function public.create_invite(text, text), public.set_member_role(uuid, text) from public, anon;
grant execute on function public.create_invite(text, text), public.set_member_role(uuid, text) to authenticated;
