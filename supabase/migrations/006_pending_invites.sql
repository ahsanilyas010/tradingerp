-- TradeDesk ERP: list only live invitations. Run after 005_invite_privacy.sql.
-- list_team used to include invitations past their expiry date, so the Team screen showed "pending" invites whose
-- link no longer works (the local demo backend already hid them). Expired invites are now left out of the list.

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
                'token', i.token, 'created_at', i.created_at, 'expires_at', i.expires_at,
                'emailed_at', (select max(l.sent_at) from public.tenant_invite_emails l where l.tenant_id = tid and lower(l.email) = lower(i.email))) order by i.created_at desc)
              from public.tenant_invites i where i.tenant_id = tid and i.accepted_at is null and i.expires_at > now()), '[]'::jsonb) else '[]'::jsonb end
  );
end $$;

revoke all on function public.list_team() from public, anon;
grant execute on function public.list_team() to authenticated;
