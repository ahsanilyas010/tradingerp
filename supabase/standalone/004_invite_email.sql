-- TradeDesk ERP: limits for emailing invites. Run after 003_roles.sql.
--
-- The email itself is sent by the tradedesk-invite edge function (supabase/functions/tradedesk-invite), which holds
-- the email-provider key. Before it sends, it "claims" a slot here, so a runaway or malicious admin cannot
-- use the app to spam people: at most 1 email per address per minute, 3 per address per day, 20 per
-- workspace per hour. If sending fails the slot is released.

create table if not exists public.tenant_invite_emails (
  id        uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  email     text not null,
  sent_at   timestamptz not null default now()
);
create index if not exists tenant_invite_emails_idx on public.tenant_invite_emails (tenant_id, lower(email), sent_at desc);
alter table public.tenant_invite_emails enable row level security;      -- no policies: functions only
revoke all on public.tenant_invite_emails from anon, authenticated;

create or replace function public.claim_invite_email(p_email text) returns uuid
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

create or replace function public.release_invite_email(p_log uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.tenant_invite_emails l where l.id = p_log
    and exists (select 1 from public.tenant_members m where m.user_id = auth.uid() and m.tenant_id = l.tenant_id and m.role in ('owner','admin'));
$$;

-- list_team now also says when each pending invite was last emailed.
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
              from public.tenant_invites i where i.tenant_id = tid and i.accepted_at is null), '[]'::jsonb) else '[]'::jsonb end
  );
end $$;

revoke all on function public.claim_invite_email(text), public.release_invite_email(uuid), public.list_team() from public, anon;
grant execute on function public.claim_invite_email(text), public.release_invite_email(uuid), public.list_team() to authenticated;
