-- TradeDesk ERP: fixes from code review. Run after 006_pending_invites.sql.
--
-- 1. Viewers are read-only in the database too. Until now only the browser stopped a Viewer from saving, so a
--    Viewer could call save_snapshot directly and overwrite the workspace.
-- 2. Inviting the same address again keeps the same link. Before, a repeat invite replaced the token, so the link
--    in an email that had already been sent stopped working (and the 1-per-minute email limit then blocked the
--    new email). A changed role is applied to the existing link and its 7 days start again.

create or replace function public.save_snapshot(p_tenant uuid, p_snapshot jsonb, p_expected integer) returns integer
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
     + (select count(*) from public.tenant_invites where tenant_id = tid and accepted_at is null and expires_at > now()) >= 25 then
      raise exception 'Team size limit reached.';
    end if;
    delete from public.tenant_invites where tenant_id = tid and lower(email) = em and accepted_at is null;   -- only an expired one can be here
    insert into public.tenant_invites (tenant_id, email, role, invited_by) values (tid, em, p_role, auth.uid()) returning * into inv;
  end if;
  return jsonb_build_object('id', inv.id, 'email', inv.email, 'role', inv.role, 'token', inv.token, 'expires_at', inv.expires_at);
end $$;

revoke all on function public.save_snapshot(uuid, jsonb, integer), public.create_invite(text, text) from public, anon;
grant execute on function public.save_snapshot(uuid, jsonb, integer), public.create_invite(text, text) to authenticated;
