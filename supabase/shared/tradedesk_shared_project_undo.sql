-- Removes everything tradedesk_shared_project.sql added. DELETES all TradeDesk workspaces and their data: export first.
-- TradeDesk logins stay in auth.users (listed in tradedesk_logins); without the restrictive policies they are ordinary
-- signed-in users there, so delete those logins first if this project keeps running other apps.
begin;
drop trigger if exists tradedesk_on_signup on auth.users;
drop trigger if exists a_tradedesk_block on public.orders;
drop trigger if exists a_tradedesk_block on public.returns;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'tradedesk-daily-copy';
  end if;
end $$;
do $$ declare t text; begin
  foreach t in array array['app_settings','areas','products','stores','profiles','push_subscriptions'] loop
    execute format('drop policy if exists "not for tradedesk logins" on public.%I', t);
  end loop;
end $$;
drop table if exists public.tradedesk_failures, public.tradedesk_site_settings, public.tenant_data_copies, public.auth_mail, public.tenant_invite_emails, public.tenant_invites, public.tenant_data, public.tenant_members, public.platform_admins, public.tenants, public.tradedesk_logins cascade;
drop function if exists public.tradedesk_block_apt_write(), public.claim_auth_mail(text, text, uuid), public.release_auth_mail(uuid),
  public.confirm_email(text), public.copy_tenant_data(), public.save_my_profile(text, jsonb), public.tradedesk_handle_new_user(), public.is_tradedesk_login(), public.is_platform_admin(), public.my_tenant_ids(),
  public.tenant_is_open(uuid), public.my_workspace(), public.touch_member(), public.founder_overview(),
  public.founder_set_tenant(uuid, text, text, timestamptz, text), public.save_snapshot(uuid, jsonb, integer), public.snapshot_version(uuid),
  public.invite_info(text), public.accept_invite(text), public.list_team(), public.create_invite(text, text), public.revoke_invite(uuid),
  public.remove_member(uuid), public.set_member_role(uuid, text), public.claim_invite_email(text), public.release_invite_email(uuid),
  public.site_settings(), public.founder_site_settings(), public.founder_save_site_settings(jsonb, jsonb), public.tradedesk_trial_days(), public.tradedesk_team_limit(),
  public.tradedesk_plan_ids(),
  public.tradedesk_record_failure(uuid, jsonb), public.tradedesk_failure_not_mailed(uuid), public.founder_failures(), public.founder_clear_failure(text);
commit;
