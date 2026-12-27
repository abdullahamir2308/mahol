-- Phase 2.6: accounts that never finished sign-up are deleted 30 days after they were created. Forward-only,
-- additive (expand).
--
-- "Never finished" is the app's own gate (isProfileOnboarded: name, initial, gender, 18+, city), decided by the
-- one field of the five that can't be emptied again. complete_onboarding writes all five at once and profiles_guard
-- locks the gender from then on, while a person may empty the other four with a direct update. So somebody who
-- finished never counts as unfinished. A gender that only an admin could have removed is caught by what
-- complete_onboarding also leaves behind: the acceptance of the terms (no role can remove it) and the interests.
set local lock_timeout = '3s';

-- =============================================================================================
-- 1. Who is deleted
-- =============================================================================================
create function private.account_is_unfinished(p_user_id uuid, p_now timestamptz default now())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from auth.users u
      join public.profiles p on p.id = u.id
     where u.id = p_user_id
       and p.gender is null
       and not exists (select 1 from public.legal_acceptances a where a.user_id = u.id)
       and not exists (select 1 from public.user_interests i where i.user_id = u.id)
       -- 30 days old, and nobody in the middle of it: no sign-in, code or open session in the last 30 days.
       and u.created_at < p_now - interval '30 days'
       and coalesce(greatest(u.last_sign_in_at, u.confirmation_sent_at, u.recovery_sent_at), u.created_at)
           < p_now - interval '30 days'
       and not exists (select 1 from auth.sessions s
                        where s.user_id = u.id
                          and greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'utc') >= p_now - interval '30 days')
       -- Staff, and anyone suspended or banned (here or in Auth): never by a job.
       and p.role = 'user' and p.status = 'active' and u.banned_until is null
       -- Demo and test accounts: marked, or one of our reserved numbers (seed.sql, config.jsonc).
       and coalesce(u.raw_user_meta_data ->> 'seed', '') <> 'true'
       and coalesce(u.phone, '') !~ '^\+?9230000000[0-9]{2}$'
       -- Anything done in the app, or a report about them.
       and not exists (select 1 from public.plans x where x.host_id = u.id)
       and not exists (select 1 from public.plan_members x where x.user_id = u.id)
       and not exists (select 1 from public.crew_members x where x.user_id = u.id)
       and not exists (select 1 from public.messages x where x.sender_id = u.id)
       and not exists (select 1 from public.host_verifications x where x.user_id = u.id)
       and not exists (select 1 from public.reports x
                        where x.reporter_id = u.id or (x.target_type = 'user' and x.target_id = u.id))
       and not exists (select 1 from private.report_snapshots x where x.offender_id = u.id)
       and not exists (select 1 from private.moderation_evidence x where x.offender_id = u.id));
$$;
revoke all on function private.account_is_unfinished(uuid, timestamptz) from public, anon, authenticated;

-- After a restore the job must wait: a backup holds no sessions, so somebody whose last sign-in is old but who was
-- using the app would look long gone. The job still runs and does nothing, so the health job stays quiet.
alter table public.app_settings add column unfinished_accounts_paused_until timestamptz;
comment on column public.app_settings.unfinished_accounts_paused_until is
  'Until then no unfinished account is deleted. scripts/backup/restore.sh sets it to 30 days after a restore; it ends by itself. SQL editor only.';

-- =============================================================================================
-- 2. Accounts that could not be deleted
-- =============================================================================================
create table private.unfinished_account_failures (
  user_id uuid primary key references auth.users (id) on delete cascade,
  tries integer not null default 1,
  failed_at timestamptz not null,
  error_code text not null
);
alter table private.unfinished_account_failures enable row level security;
revoke all on private.unfinished_account_failures from public, anon, authenticated;
comment on table private.unfinished_account_failures is
  'Unfinished accounts the daily job could not delete (id and SQLSTATE only). From the second try the health job reports unfinished_accounts. Goes with the account, or when it no longer has to be deleted.';

-- =============================================================================================
-- 3. The trigger that removes a person's traces (from 20261230100000): when it may leave Auth's log alone
-- =============================================================================================
-- Finding a person's rows reads the whole log. Two cases don't need that per account:
--  * never confirmed and never signed in: mahol-auth-log-cleanup removes rows of accounts that are gone, daily.
--  * cleanup_unfinished_accounts, which reads the log once for all accounts it deleted, in the same transaction.
create or replace function private.forget_account_traces()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.signup_email_invites i where i.email_key = any (private.account_mailboxes(old.id));
  if old.phone <> '' and old.phone_confirmed_at is not null then
    delete from public.signup_invites i where i.phone = '+' || ltrim(old.phone, '+');
  end if;
  if (old.email_confirmed_at is null and old.phone_confirmed_at is null and old.last_sign_in_at is null)
     or current_setting('mahol.auth_log_at_the_end', true) = 'on' then
    return old;
  end if;
  -- Auth writes its "user_deleted" row, with the address, before it deletes: it is included.
  begin
    delete from auth.audit_log_entries e
     where e.payload ->> 'actor_id' = old.id::text or e.payload -> 'traits' ->> 'user_id' = old.id::text;
  exception when insufficient_privilege or undefined_table then
    -- Never keep an account because of this. The daily job fails too then, and that is reported.
    raise warning 'auth_log_not_cleaned: no permission to delete from auth.audit_log_entries';
  end;
  return old;
end;
$$;

-- =============================================================================================
-- 4. The job
-- =============================================================================================
-- Returns how many accounts it deleted.
create function private.cleanup_unfinished_accounts(p_now timestamptz default now(), p_limit integer default 500)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_deleted uuid[] := '{}';
  v_code text;
begin
  if p_now is null or p_limit is null or p_limit not between 1 and 500 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_now is required, p_limit must be 1..500';
  end if;
  delete from private.unfinished_account_failures f where not private.account_is_unfinished(f.user_id, p_now);
  if exists (select 1 from public.app_settings s where s.id and s.unfinished_accounts_paused_until > p_now) then
    return 0;
  end if;

  -- For the trigger above. For this transaction only, and off again after the loop; an error undoes it too.
  perform set_config('mahol.auth_log_at_the_end', 'on', true);
  for v_id in
    select p.id
      from public.profiles p
      join auth.users u on u.id = p.id
      left join private.unfinished_account_failures f on f.user_id = p.id
     where p.gender is null and u.created_at < p_now - interval '30 days'
       and private.account_is_unfinished(p.id, p_now)
     -- Those that failed before come last, so they can't fill the batch.
     order by f.failed_at nulls first, u.created_at
     limit p_limit
  loop
    begin
      -- The user, then the profile, as every deletion does. Somebody signing in or finishing right now holds
      -- one of the two: next time. With both locked nothing can be added to the account any more, so the
      -- answer of the check below, a new statement, holds.
      perform 1 from auth.users u where u.id = v_id for update skip locked;
      continue when not found;
      perform 1 from public.profiles p where p.id = v_id for update skip locked;
      continue when not found;
      delete from auth.users u where u.id = v_id and private.account_is_unfinished(v_id, p_now);
      if found then
        v_deleted := v_deleted || v_id;
      end if;
    exception when others then
      -- Only this account stays. The message may hold an address, so only the code is kept.
      v_code := sqlstate;
      begin
        insert into private.unfinished_account_failures as f (user_id, failed_at, error_code)
        select u.id, p_now, v_code from auth.users u where u.id = v_id
        on conflict (user_id) do update
          set tries = f.tries + 1, failed_at = excluded.failed_at, error_code = excluded.error_code;
      exception when foreign_key_violation then
        null; -- Our locks went with the failed deletion, and somebody else deleted the account just now.
      end;
      raise warning 'unfinished_account_not_deleted: % (%)', v_id, v_code;
    end;
  end loop;
  perform set_config('mahol.auth_log_at_the_end', '', true);

  if cardinality(v_deleted) > 0 then
    begin
      delete from auth.audit_log_entries e
       where e.payload ->> 'actor_id' = any (v_deleted::text[]) or e.payload -> 'traits' ->> 'user_id' = any (v_deleted::text[]);
    exception when insufficient_privilege or undefined_table then
      raise warning 'auth_log_not_cleaned: no permission to delete from auth.audit_log_entries';
    end;
  end if;
  return cardinality(v_deleted);
end;
$$;
revoke all on function private.cleanup_unfinished_accounts(timestamptz, integer) from public, anon, authenticated;

-- Before mahol-auth-log-cleanup (01:43). The health job reports it when it is late (cron_late), as every mahol-% job.
select cron.schedule('mahol-unfinished-accounts', '37 1 * * *', 'select private.cleanup_unfinished_accounts()');

-- =============================================================================================
-- 5. The health job: plus unfinished_accounts (the rest is unchanged, from 20261229100000)
-- =============================================================================================
create or replace function private.health_problems(p_now timestamptz default now())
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

  -- An account the daily job could not delete, twice or more.
  if exists (select 1 from private.unfinished_account_failures f where f.tries >= 2) then
    v_failed := v_failed || 'unfinished_accounts'::text;
  end if;

  return v_failed;
end;
$$;
