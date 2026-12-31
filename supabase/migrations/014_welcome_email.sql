-- The welcome email that a founder sends to a customer from the founder dashboard (the tradedesk-welcome edge function).
-- Nothing here sends by itself: there is no trigger and no schedule. One email goes out for each time a founder presses Send.
-- Works in a TradeDesk-only project (after 001 to 010) and in the shared APT CRM project (after
-- shared/tradedesk_shared_project.sql and 008 to 010): it only adds a table and functions of its own. 011 and 012 are
-- kept for staff roles and 013 for the failure alarm; this file needs none of them.
--
-- To take it out again:
--   drop function public.release_welcome_email(uuid), public.claim_welcome_email(uuid, text), public.founder_welcome_info(uuid);
--   drop table public.tenant_welcome_emails;
create table if not exists public.tenant_welcome_emails (
  id        uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  email     text not null,
  sent_by   uuid references auth.users(id) on delete set null,
  sent_at   timestamptz not null default now()
);
create index if not exists tenant_welcome_emails_idx on public.tenant_welcome_emails (tenant_id, sent_at desc);
alter table public.tenant_welcome_emails enable row level security;      -- no policies: only through the functions below
revoke all on public.tenant_welcome_emails from public, anon, authenticated;

-- What the email says about this customer, and when it was last sent. The address is the one the owner signs in with.
create or replace function public.founder_welcome_info(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not authorized' using errcode = '42501'; end if;
  return (
    select jsonb_build_object(
      'company', t.name, 'edition', t.edition, 'status', t.status, 'trial_ends_at', t.trial_ends_at, 'open', public.tenant_is_open(t.id),
      'owner_name', m.full_name, 'email', u.email, 'email_verified', m.email_verified_at is not null,
      'samples', t.seed_mode = 'sample' and not coalesce((select d.snapshot->'db' ? '_cleared_at' from public.tenant_data d where d.tenant_id = t.id), false),
      'whatsapp', (select s.public_values->>'whatsapp' from public.tradedesk_site_settings s),
      'sent_at', (select max(w.sent_at) from public.tenant_welcome_emails w where w.tenant_id = t.id))
    from public.tenants t
    join public.tenant_members m on m.tenant_id = t.id and m.role = 'owner'
    join auth.users u on u.id = m.user_id
    where t.id = p_tenant limit 1);
end $$;

-- Called just before sending. p_email is the address the founder saw: if the owner has another one by now, nothing goes out.
create or replace function public.claim_welcome_email(p_tenant uuid, p_email text) returns uuid
language plpgsql security definer set search_path = public as $$
declare em text; wid uuid;
begin
  if not public.is_platform_admin() then raise exception 'not authorized' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('welcome:' || p_tenant));
  select u.email into em from public.tenant_members m join auth.users u on u.id = m.user_id
    where m.tenant_id = p_tenant and m.role = 'owner' and public.tenant_is_open(p_tenant) limit 1;
  if em is null then raise exception 'This workspace is locked or has no owner, so no welcome email can go out.'; end if;
  if lower(em) is distinct from lower(btrim(p_email)) then raise exception 'The owner''s email address has changed. Close this window and open it again.'; end if;
  if exists (select 1 from public.tenant_welcome_emails where tenant_id = p_tenant and sent_at > now() - interval '1 day') then
    raise exception 'This customer already got the welcome email in the last 24 hours.';
  end if;
  insert into public.tenant_welcome_emails (tenant_id, email, sent_by) values (p_tenant, em, auth.uid()) returning id into wid;
  return wid;
end $$;

-- The email could not be sent: forget it, so the founder can try again.
create or replace function public.release_welcome_email(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not authorized' using errcode = '42501'; end if;
  delete from public.tenant_welcome_emails where id = p_id and sent_by = auth.uid() and sent_at > now() - interval '10 minutes';
end $$;

revoke all on function public.founder_welcome_info(uuid), public.claim_welcome_email(uuid, text), public.release_welcome_email(uuid) from public, anon;
grant execute on function public.founder_welcome_info(uuid), public.claim_welcome_email(uuid, text), public.release_welcome_email(uuid) to authenticated;
