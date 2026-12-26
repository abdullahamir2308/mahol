-- Phase 2.6, R4: the database watches what a web check can't see, and keeps the list of deleted account ids
-- that a restore needs. Forward-only, additive (expand). docs/runbooks/oncall.md, "Health job".
--
--  * private.health_problems() names the checks that fail. Names only: never a person, an address or a count.
--  * Every 10 minutes pg_cron runs private.report_health(). All fine: GET <url>. Something failing: POST
--    <url>/fail with the names. <url> is the Better Stack heartbeat in Vault `health_heartbeat_url`. Without it
--    (local, CI, a new project) nothing is sent and nothing fails. A paused database sends nothing, so the
--    heartbeat goes silent and Better Stack raises the alert.
--  * private.deleted_accounts: ids of deleted accounts. .github/workflows/deletion-ledger.yml copies them,
--    encrypted, out of the database, so that a restore can delete them again (docs/runbooks/restore.md).

set local lock_timeout = '3s';

-- =============================================================================================
-- 1. Settings (SQL editor only; no grant to the API roles)
-- =============================================================================================
alter table public.app_settings
  add column health_sms_alert boolean not null default true,
  add column health_ledger_expected boolean not null default true,
  add column health_db_limit_mb integer not null default 500
    constraint app_settings_health_db_limit_range check (health_db_limit_mb between 1 and 1000000);
comment on column public.app_settings.health_sms_alert is
  'Health job: any text message sent raises an alert. True in production, where none should be sent. Set false on staging, or when phone codes are brought back.';
comment on column public.app_settings.health_ledger_expected is
  'Health job: deleted accounts must be copied out of the database within 3 hours (deletion-ledger.yml). Set false where no backup runs (staging).';
comment on column public.app_settings.health_db_limit_mb is
  'Health job: the plan''s database size limit in MB; alert at 70% (500 on the free plan, 8192 on Pro).';

-- =============================================================================================
-- 2. Deleted accounts
-- =============================================================================================
create table private.deleted_accounts (
  user_id uuid primary key,
  deleted_at timestamptz not null default now(),
  exported_at timestamptz
);
alter table private.deleted_accounts enable row level security;
revoke all on private.deleted_accounts from public, anon, authenticated;
comment on table private.deleted_accounts is
  'Ids (nothing else) of deleted accounts, 38 days (longer than any backup lives). Copied out by scripts/backup/ledger.sh so a restore can delete them again.';

create function private.note_deleted_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.deleted_accounts (user_id) values (old.id)
  on conflict (user_id) do update set deleted_at = now(), exported_at = null;
  return null;
end;
$$;
revoke all on function private.note_deleted_account() from public, anon, authenticated;

create trigger auth_users_note_deleted after delete on auth.users
  for each row execute function private.note_deleted_account();

-- =============================================================================================
-- 3. The checks
-- =============================================================================================
-- When the health job first saw a cron job. A job that disappears is reported; a migration that unschedules
-- one must delete its row here.
create table private.health_jobs (
  jobname text primary key,
  first_seen timestamptz not null
);
alter table private.health_jobs enable row level security;
revoke all on private.health_jobs from public, anon, authenticated;

-- Minutes between runs, for the schedule shapes we use. Anything else is treated as daily.
create function private.cron_interval_minutes(p_schedule text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when p_schedule ~ '^\*/[0-9]{1,2} \* \* \* \*$' then substring(p_schedule from '^\*/([0-9]+)')::integer
    when p_schedule ~ '^[0-9]{1,2} \* \* \* \*$' then 60
    else 1440
  end;
$$;
revoke all on function private.cron_interval_minutes(text) from public, anon, authenticated;

create function private.health_problems(p_now timestamptz default now())
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_failed text[] := '{}';
  v_settings public.app_settings;
  v_today date := (p_now at time zone 'utc')::date;
  v_row record;
  v_bad integer;
  v_all integer;
begin
  select * into v_settings from public.app_settings s where s.id;
  if not found then
    return array['app_settings'];
  end if;

  -- Late cron jobs: no successful run for two intervals and 5 minutes (not this job itself).
  insert into private.health_jobs (jobname, first_seen)
  select j.jobname, p_now from cron.job j where j.jobname like 'mahol-%' and j.jobname <> 'mahol-health'
  on conflict (jobname) do nothing;
  for v_row in
    select h.jobname
      from private.health_jobs h
      left join cron.job j on j.jobname = h.jobname and j.active
     where j.jobid is null
        or coalesce((select max(d.end_time) from cron.job_run_details d
                      where d.jobid = j.jobid and d.status = 'succeeded'), h.first_seen)
           < p_now - make_interval(mins => 2 * private.cron_interval_minutes(j.schedule) + 5)
     order by h.jobname
  loop
    v_failed := v_failed || ('cron_late:' || v_row.jobname);
  end loop;

  -- Push notifications (docs/ops.md §9.3): more than 5% failed in the last hour, at least 3.
  select count(*) filter (where n.delivery_status in ('failed', 'dead')), count(*)
    into v_bad, v_all
    from public.notifications n
   where n.delivery_status in ('sent', 'failed', 'dead') and n.updated_at > p_now - interval '1 hour';
  if v_bad >= 3 and v_bad * 20 > v_all then
    v_failed := v_failed || 'push_failures'::text;
  end if;

  -- E-mail codes that fail: the sender refused them, or our function was never asked (the permission expired
  -- unused). Unused permissions are cleaned up after 15 minutes, so this looks at the recent ones.
  select count(*) filter (where d.returned), count(*) into v_bad, v_all
    from private.email_hook_decisions d
   where d.allowed and d.created_at > p_now - interval '1 hour';
  if (v_bad >= 2 and v_bad * 5 >= v_all)
     or (select count(*) from private.email_send_allowances a where a.expires_at <= p_now) >= 3 then
    v_failed := v_failed || 'email_failures'::text;
  end if;

  -- Daily e-mail codes: two thirds used (60 of 90), or 70% of the month.
  select coalesce(sum(d.new_accounts + d.members), 0) into v_all
    from private.email_send_days d where d.day = v_today;
  if v_settings.email_sends_per_day > 0 and v_all * 3 >= v_settings.email_sends_per_day * 2 then
    v_failed := v_failed || 'email_daily_cap'::text;
  end if;
  select coalesce(sum(d.new_accounts + d.members), 0) into v_all
    from private.email_send_days d where d.day between date_trunc('month', v_today)::date and v_today;
  if v_settings.email_sends_per_month > 0 and v_all * 10 >= v_settings.email_sends_per_month * 7 then
    v_failed := v_failed || 'email_monthly_cap'::text;
  end if;
  if exists (select 1 from private.email_sender s where s.paused_until > p_now) then
    v_failed := v_failed || 'email_sender_paused'::text;
  end if;

  -- New accounts: 80% of an hourly limit (a limit of 0 means closed on purpose).
  select count(*), count(*) filter (where a.kind = 'email') into v_all, v_bad
    from private.signup_attempts a where a.created_at > p_now - interval '1 hour';
  if (v_settings.signups_per_hour > 0 and v_all * 5 >= v_settings.signups_per_hour * 4)
     or (v_settings.email_signups_per_hour > 0 and v_bad * 5 >= v_settings.email_signups_per_hour * 4) then
    v_failed := v_failed || 'signup_limit_near'::text;
  end if;

  -- A text message although none should be sent: allowed by our hook, or sent by Auth's own provider (which
  -- is what happens when the hook is off), seen on the phone accounts.
  if v_settings.health_sms_alert and (
       exists (select 1 from private.sms_hook_decisions d
                where d.allowed and d.created_at > p_now - interval '1 hour')
       or exists (select 1 from auth.users u
                   where u.phone is not null and u.phone <> '' and coalesce(u.email, '') = ''
                     and greatest(u.confirmation_sent_at, u.recovery_sent_at) > p_now - interval '1 hour')
     ) then
    v_failed := v_failed || 'sms_sent'::text;
  end if;

  if pg_database_size(current_database()) * 10 >= v_settings.health_db_limit_mb::bigint * 1024 * 1024 * 7 then
    v_failed := v_failed || 'database_size'::text;
  end if;

  if v_settings.health_ledger_expected
     and exists (select 1 from private.deleted_accounts a
                  where a.exported_at is null and a.deleted_at < p_now - interval '3 hours') then
    v_failed := v_failed || 'deletion_ledger'::text;
  end if;

  return v_failed;
end;
$$;
revoke all on function private.health_problems(timestamptz) from public, anon, authenticated;

-- For an admin looking into an alert: the same answer through the API, service role only.
create function public.health_check()
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  select jsonb_build_object('ok', cardinality(p.failed) = 0, 'failed', to_jsonb(p.failed))
    from (select private.health_problems() as failed) p;
$$;
revoke all on function public.health_check() from public, anon, authenticated;
grant execute on function public.health_check() to service_role;
comment on function public.health_check() is
  'Service role only: {ok, failed: [check names]}, what the health job reports to Better Stack (docs/runbooks/oncall.md). No personal data.';

-- =============================================================================================
-- 4. Reporting
-- =============================================================================================
-- Returns what it did: not_configured, ok or failing.
create function private.report_health(p_now timestamptz default now())
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text := private.vault_secret('health_heartbeat_url');
  v_failed text[];
begin
  -- Housekeeping, with or without a URL: cron's history would grow for ever.
  delete from cron.job_run_details d where d.end_time < p_now - interval '7 days';
  delete from private.deleted_accounts a
   where a.deleted_at < p_now - interval '38 days' and (a.exported_at is not null
     or not coalesce((select s.health_ledger_expected from public.app_settings s where s.id), true));

  if v_url is null then
    return 'not_configured';
  end if;
  v_failed := private.health_problems(p_now);
  if cardinality(v_failed) = 0 then
    perform net.http_get(url := v_url, timeout_milliseconds := 5000);
    return 'ok';
  end if;
  perform net.http_post(
    url := rtrim(v_url, '/') || '/fail',
    body := jsonb_build_object('failed', v_failed),
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 5000);
  return 'failing';
end;
$$;
revoke all on function private.report_health(timestamptz) from public, anon, authenticated;

select cron.schedule('mahol-health', '*/10 * * * *', 'select private.report_health()');
