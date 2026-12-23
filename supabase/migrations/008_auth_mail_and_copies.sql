-- Password-reset and confirm-your-email messages (sent by the tradedesk-mail edge function), and daily copies of each
-- workspace. Works in a TradeDesk-only project (after 001 to 007) and in the shared APT CRM project (after
-- shared/tradedesk_shared_project.sql): it only touches TradeDesk's own tables.

-- ───────────── confirm your email ─────────────
-- A new account works straight away. Until the person opens the link we email them, the app and the founder dashboard
-- show the address as not confirmed.
alter table public.tenant_members add column if not exists email_verified_at timestamptz;

create table if not exists public.auth_mail (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('reset','verify')),
  user_id    uuid not null references auth.users(id) on delete cascade,
  email      text not null,
  token_hash text unique,                     -- verify only; the link itself is never stored
  sent_at    timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '3 days')
);
create index if not exists auth_mail_recent_idx on public.auth_mail (kind, user_id, sent_at desc);
create index if not exists auth_mail_sent_idx on public.auth_mail (sent_at);
alter table public.auth_mail enable row level security;          -- no policies: functions only
revoke all on public.auth_mail from anon, authenticated;

-- Called by the edge function with the service key. Decides whether an email may go out, and to whom.
--   reset : p_email is what the person typed. Unknown addresses, and logins of other apps in a shared project, get send = false.
--   verify: p_user is the signed-in person. Returns the token for the link.
create or replace function public.claim_auth_mail(p_kind text, p_email text default null, p_user uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid; em text; tok text; mid uuid;
begin
  if p_kind = 'reset' then
    select u.id, u.email into uid, em from auth.users u
      where lower(u.email) = lower(btrim(coalesce(p_email, '')))
        and (exists (select 1 from public.tenant_members m where m.user_id = u.id)
          or exists (select 1 from public.platform_admins a where a.user_id = u.id)) limit 1;
    if uid is null then return jsonb_build_object('send', false); end if;
  elsif p_kind = 'verify' then
    select u.id, u.email into uid, em from auth.users u join public.tenant_members m on m.user_id = u.id
      where u.id = p_user and m.email_verified_at is null;
    if uid is null then return jsonb_build_object('send', false); end if;
  else raise exception 'unknown kind'; end if;

  perform pg_advisory_xact_lock(hashtext('auth_mail'));
  if exists (select 1 from public.auth_mail where kind = p_kind and user_id = uid and sent_at > now() - interval '1 minute') then
    return jsonb_build_object('send', false, 'wait', 'We just sent an email. Please wait a minute before asking again.');
  end if;
  if (select count(*) from public.auth_mail where kind = p_kind and user_id = uid and sent_at > now() - interval '1 day') >= 5 then
    return jsonb_build_object('send', false, 'wait', 'We have already sent several emails today. Please check your spam folder, or try again tomorrow.');
  end if;
  if (select count(*) from public.auth_mail where sent_at > now() - interval '1 hour') >= 40 then
    return jsonb_build_object('send', false, 'wait', 'Too many emails are being sent right now. Please try again in an hour.');
  end if;

  if p_kind = 'verify' then tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); end if;
  insert into public.auth_mail (kind, user_id, email, token_hash)
    values (p_kind, uid, em, case when tok is null then null else encode(sha256(convert_to(tok, 'UTF8')), 'hex') end) returning id into mid;
  delete from public.auth_mail where sent_at < now() - interval '30 days';
  return jsonb_build_object('send', true, 'id', mid, 'email', em, 'token', tok);
end $$;

-- The email could not be sent: give the slot back.
create or replace function public.release_auth_mail(p_id uuid) returns void
language sql security definer set search_path = public as $$
  delete from public.auth_mail where id = p_id;
$$;

-- Opened from the emailed link, signed in or not. True when the address is now confirmed.
create or replace function public.confirm_email(p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  select a.user_id into uid from public.auth_mail a join auth.users u on u.id = a.user_id and lower(u.email) = lower(a.email)
    where a.kind = 'verify' and a.expires_at > now() and a.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  if uid is null then return false; end if;
  update public.tenant_members set email_verified_at = coalesce(email_verified_at, now()) where user_id = uid;
  return found;
end $$;

create or replace function public.my_workspace() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'is_founder', public.is_platform_admin(),
    'role', m.role,
    'full_name', m.full_name,
    'email_verified', m.email_verified_at is not null,
    'tenant', case when t.id is null then null else jsonb_build_object(
        'id', t.id, 'name', t.name, 'edition', t.edition, 'seed_mode', t.seed_mode, 'plan', t.plan,
        'status', t.status, 'trial_ends_at', t.trial_ends_at, 'created_at', t.created_at,
        'open', public.tenant_is_open(t.id)) end
  )
  from (select 1) x
  left join public.tenant_members m on m.user_id = auth.uid()
  left join public.tenants t on t.id = m.tenant_id;
$$;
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
        'owner_verified', (select m.email_verified_at is not null from public.tenant_members m where m.tenant_id = t.id and m.role = 'owner' limit 1),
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

-- ───────────── daily copies ─────────────
-- One copy per workspace per day, only when something changed, kept for 30 days. They protect against a bad edit or a
-- deleted workspace. They live in the same database, so they are NOT a replacement for real database backups.
-- No foreign key, so the copies outlive a deleted workspace. To restore one:
--   update tenant_data d set snapshot = b.snapshot, version = d.version + 1, updated_at = now()
--     from tenant_data_copies b where b.id = <copy id> and d.tenant_id = b.tenant_id;
create table if not exists public.tenant_data_copies (
  id        bigint generated always as identity primary key,
  tenant_id uuid not null,
  name      text,
  version   integer not null,
  snapshot  jsonb not null,
  taken_at  timestamptz not null default now()
);
create index if not exists tenant_data_copies_idx on public.tenant_data_copies (tenant_id, taken_at desc);
alter table public.tenant_data_copies enable row level security; -- no policies: SQL editor and the job below only
revoke all on public.tenant_data_copies from anon, authenticated;

create or replace function public.copy_tenant_data() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  insert into public.tenant_data_copies (tenant_id, name, version, snapshot)
    select d.tenant_id, t.name, d.version, d.snapshot from public.tenant_data d join public.tenants t on t.id = d.tenant_id
    where d.updated_at > coalesce((select max(c.taken_at) from public.tenant_data_copies c where c.tenant_id = d.tenant_id), '-infinity');
  get diagnostics n = row_count;
  -- keep 30 days, plus the latest copy of every workspace that still exists
  delete from public.tenant_data_copies c where c.taken_at < now() - interval '30 days'
    and (not exists (select 1 from public.tenants t where t.id = c.tenant_id)
      or c.id <> (select x.id from public.tenant_data_copies x where x.tenant_id = c.tenant_id order by x.taken_at desc, x.id desc limit 1));
  return n;
end $$;

revoke all on function public.claim_auth_mail(text, text, uuid), public.release_auth_mail(uuid), public.copy_tenant_data() from public, anon, authenticated;
grant execute on function public.claim_auth_mail(text, text, uuid), public.release_auth_mail(uuid) to service_role;
revoke all on function public.confirm_email(text) from public;
grant execute on function public.confirm_email(text) to anon, authenticated;

-- 01:15 in Pakistan. Needs the pg_cron extension (Supabase: Database > Extensions); skipped without it.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('tradedesk-daily-copy', '15 20 * * *', 'select public.copy_tenant_data()');
  end if;
end $$;
