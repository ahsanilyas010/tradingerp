-- What failed in the app, so the people who run TradeDesk hear of it before a client has to call. The app reports it
-- through the tradedesk-mail edge function; the founder dashboard shows the list, and a new failure sends an email.
-- Works in a TradeDesk-only project (after 001 to 010) and in the shared APT CRM project (after
-- shared/tradedesk_shared_project.sql and 008 to 010): it only adds a table and functions of its own. 011 and 012 are
-- not needed for it.
-- Nothing a client typed is in a report (src/lib/failures.js).
-- To undo it, run this. The app then shows its error screens as before, but nobody is told:
--   drop function public.founder_clear_failure(text), public.founder_failures(), public.tradedesk_failure_not_mailed(uuid), public.tradedesk_record_failure(uuid, jsonb);
--   drop table public.tradedesk_failures;
create table if not exists public.tradedesk_failures (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null,                                          -- the same part, screen and error are the same kind
  tenant_id  uuid references public.tenants(id) on delete cascade,   -- empty for a visitor without a workspace
  part       text not null check (char_length(part) <= 60),
  screen     text not null check (char_length(screen) <= 60),
  error      text not null check (char_length(error) <= 300),
  place      text check (char_length(place) <= 500),
  version    text check (char_length(version) <= 60),
  browser    text check (char_length(browser) <= 100),
  edition    text check (char_length(edition) <= 60),
  role       text,
  times      integer not null default 1,
  first_at   timestamptz not null default now(),
  last_at    timestamptz not null default now(),
  mailed_at  timestamptz
);
alter table public.tradedesk_failures enable row level security;     -- no policies: only through the functions below
revoke all on public.tradedesk_failures from public, anon, authenticated;

-- Called by the edge function with the service key. The same failure of the same business is counted, not stored again.
-- Answers to whom an email about it is due now, if any.
create or replace function public.tradedesk_record_failure(p_user uuid, p_failure jsonb) returns jsonb
language plpgsql security definer set search_path = public set lock_timeout = '3s' as $$
declare
  who record; f public.tradedesk_failures; mailed record; emails jsonb; k text;
begin
  select m.tenant_id, m.role, t.name, t.edition into who
    from public.tenant_members m join public.tenants t on t.id = m.tenant_id where m.user_id = p_user;
  -- What happens to visitors is a kind of its own: anyone can send such a report, and it must not hide a client's.
  k := encode(sha256(convert_to(concat_ws('|', case when who.tenant_id is null then 'visitor' end, p_failure->>'part', p_failure->>'screen', p_failure->>'error'), 'UTF8')), 'hex');

  perform pg_advisory_xact_lock(hashtext('tradedesk_failures'));
  delete from public.tradedesk_failures where last_at < now() - interval '30 days';
  update public.tradedesk_failures set times = times + 1, last_at = now(), role = who.role,
      place = p_failure->>'place', version = p_failure->>'version', browser = p_failure->>'browser'
    where kind = k and tenant_id is not distinct from who.tenant_id returning * into f;
  if not found then
    insert into public.tradedesk_failures (kind, tenant_id, part, screen, error, place, version, browser, edition, role)
      values (k, who.tenant_id, p_failure->>'part', p_failure->>'screen', p_failure->>'error', p_failure->>'place',
              p_failure->>'version', p_failure->>'browser', coalesce(who.edition, p_failure->>'edition'), who.role) returning * into f;
    -- The newest 50 for each business are kept, far more than a real problem needs, so made-up reports cannot fill the
    -- database. Those with an email today stay as well, because the limits below count them.
    delete from public.tradedesk_failures where id in (
      select id from public.tradedesk_failures where tenant_id is not distinct from who.tenant_id and id <> f.id
      order by coalesce(mailed_at > now() - interval '1 day', false) desc, last_at desc offset 49);
  end if;

  -- One email a day for the same failure while it goes on, whichever client it happens to. Two a day about one business and
  -- five about all of them, so one business, or somebody with a trial account, cannot use up the five. Visitors need no
  -- login to send a report: one a day about all of theirs, apart from the five.
  select count(*) filter (where kind = k) as same, count(*) filter (where tenant_id is not distinct from f.tenant_id) as theirs, count(tenant_id) as clients
    into mailed from public.tradedesk_failures where mailed_at > now() - interval '1 day';
  if mailed.same = 0 and (case when f.tenant_id is null then mailed.theirs < 1 else mailed.theirs < 2 and mailed.clients < 5 end) then
    select jsonb_agg(u.email) into emails from public.platform_admins a join auth.users u on u.id = a.user_id where u.email is not null;
    if emails is not null then update public.tradedesk_failures set mailed_at = now() where id = f.id; end if;
  end if;
  return jsonb_build_object('id', f.id, 'mail_to', emails, 'business', who.name);
end $$;

-- The email could not be sent: the next report of this failure tries again.
create or replace function public.tradedesk_failure_not_mailed(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.tradedesk_failures set mailed_at = null where id = p_id;
$$;
revoke all on function public.tradedesk_record_failure(uuid, jsonb), public.tradedesk_failure_not_mailed(uuid) from public, anon, authenticated;
grant execute on function public.tradedesk_record_failure(uuid, jsonb), public.tradedesk_failure_not_mailed(uuid) to service_role;

-- For the founder dashboard: one entry for each kind of failure, with the businesses it happened to and the latest details.
create or replace function public.founder_failures() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not authorized' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('kind', k.kind, 'times', k.times, 'first_at', k.first_at, 'last_at', k.last_at, 'businesses', k.businesses,
        'part', f.part, 'screen', f.screen, 'error', f.error, 'place', f.place, 'version', f.version, 'browser', f.browser, 'edition', f.edition, 'role', f.role)
      order by k.last_at desc)
    from (select x.kind, sum(x.times) as times, min(x.first_at) as first_at, max(x.last_at) as last_at,
                 jsonb_agg(coalesce(t.name, 'A visitor') order by x.last_at desc) as businesses, (array_agg(x.id order by x.last_at desc))[1] as latest
          from public.tradedesk_failures x left join public.tenants t on t.id = x.tenant_id group by x.kind) k
    join public.tradedesk_failures f on f.id = k.latest), '[]'::jsonb);
end $$;

-- Dealt with. If it happens again it counts as new, with an email.
create or replace function public.founder_clear_failure(p_kind text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not authorized' using errcode = '42501'; end if;
  delete from public.tradedesk_failures where kind = p_kind;
end $$;
revoke all on function public.founder_failures(), public.founder_clear_failure(text) from public, anon;
grant execute on function public.founder_failures(), public.founder_clear_failure(text) to authenticated;
