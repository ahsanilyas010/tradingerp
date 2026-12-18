-- TradeDesk ERP: stop invites from revealing who else uses the platform. Run after 004_invite_email.sql.
--
-- Before, create_invite refused an address with "That email already belongs to a workspace" when it was a member of ANY
-- workspace, so an admin of one business could test lists of addresses to learn who is a TradeDesk customer elsewhere.
-- Now it only refuses people already in the caller's own team. An address that has an account elsewhere gets an invite
-- like any other; it simply cannot be accepted (a login belongs to one workspace), and only that person ever sees why.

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
  if (select count(*) from public.tenant_members where tenant_id = tid)
   + (select count(*) from public.tenant_invites where tenant_id = tid and accepted_at is null and expires_at > now()) >= 25 then
    raise exception 'Team size limit reached.';
  end if;
  delete from public.tenant_invites where tenant_id = tid and lower(email) = em and accepted_at is null;
  insert into public.tenant_invites (tenant_id, email, role, invited_by) values (tid, em, p_role, auth.uid()) returning * into inv;
  return jsonb_build_object('id', inv.id, 'email', inv.email, 'role', inv.role, 'token', inv.token, 'expires_at', inv.expires_at);
end $$;

revoke all on function public.create_invite(text, text) from public, anon;
grant execute on function public.create_invite(text, text) to authenticated;
