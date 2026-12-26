-- Phase 2.6 R4 (20261229100000): the health job and the list of deleted accounts.
begin;
select plan(36);

select tests.create_user('hj_user', 'female');
select tests.create_user('hj_gone', 'male');

-- A quiet database, whatever the seed and earlier runs left behind.
delete from vault.secrets where name = 'health_heartbeat_url';
update public.app_settings set health_sms_alert = true, health_ledger_expected = true, health_db_limit_mb = 1000000,
  email_sends_per_day = 90, email_sends_per_month = 2900, signups_per_hour = 100, email_signups_per_hour = 40;
delete from private.email_send_days;
delete from private.email_send_allowances;
delete from private.email_hook_decisions;
delete from private.signup_attempts;
delete from private.sms_hook_decisions;
delete from private.deleted_accounts;
delete from private.health_jobs;
update private.email_sender set paused_until = null, pause_reason = null;
update public.notifications set delivery_status = 'skipped' where delivery_status in ('sent', 'failed', 'dead');
update auth.users set confirmation_sent_at = null, recovery_sent_at = null;

create temp table q0 on commit drop as select coalesce(max(id), 0) as m from net.http_request_queue;
create temp view beats as
  select r.method::text as method, r.url, convert_from(r.body, 'UTF8') as body
  from net.http_request_queue r where r.id > (select m from q0) and r.url like 'https://beat.example.test/%';

-- ---------------------------------------------------------------- privileges
select ok(not has_function_privilege('anon', 'public.health_check()', 'execute'), 'anon cannot run the check');
select ok(not has_function_privilege('authenticated', 'public.health_check()', 'execute'), 'a signed-in person cannot');
select ok(has_function_privilege('service_role', 'public.health_check()', 'execute'), 'the service role can');
select ok(not has_table_privilege('authenticated', 'private.deleted_accounts', 'select'), 'deleted ids are not readable');
select is((select count(*)::int from cron.job where jobname = 'mahol-health' and schedule = '*/10 * * * *' and active), 1,
  'the job runs every 10 minutes');

-- ---------------------------------------------------------------- reporting
select is(private.report_health(), 'not_configured', 'no URL: quiet');
select is((select count(*)::int from beats), 0, 'and nothing is sent');

select vault.create_secret('https://beat.example.test/h', 'health_heartbeat_url');
select is(private.health_problems(), '{}'::text[], 'nothing fails on a quiet database');
select is(public.health_check(), '{"ok": true, "failed": []}'::jsonb, 'health_check says so');
select is(private.report_health(), 'ok', 'all fine: reports in');
select results_eq('select method, url from beats', $$ values ('GET', 'https://beat.example.test/h') $$, 'one GET');

-- ---------------------------------------------------------------- each check
select is(private.cron_interval_minutes('*/5 * * * *'), 5, 'every 5 minutes');
select is(private.cron_interval_minutes('47 * * * *'), 60, 'hourly');
select ok('cron_late:mahol-plan-reminders' = any (private.health_problems(now() + interval '20 minutes')),
  'a job without a successful run for 20 minutes is late');
select ok(not 'cron_late:mahol-purge-evidence' = any (private.health_problems(now() + interval '20 minutes')),
  'an hourly one is not yet');
insert into private.health_jobs values ('mahol-was-here', now());
select ok('cron_late:mahol-was-here' = any (private.health_problems()), 'a job that disappeared is reported');
delete from private.health_jobs where jobname = 'mahol-was-here';

insert into private.email_send_days (day, new_accounts, members) values ((now() at time zone 'utc')::date, 40, 19);
select ok(not 'email_daily_cap' = any (private.health_problems()), '59 of 90 codes: quiet');
update private.email_send_days set members = 20;
select ok('email_daily_cap' = any (private.health_problems()), '60 of 90 codes: alert');
delete from private.email_send_days;

update private.email_sender set paused_until = now() + interval '1 hour', pause_reason = 'daily_limit';
select ok('email_sender_paused' = any (private.health_problems()), 'a paused sender');
update private.email_sender set paused_until = null, pause_reason = null;

insert into private.email_hook_decisions (webhook_id, allowed, reason, returned, created_at)
values ('hj1', true, 'ok', true, now()), ('hj2', true, 'ok', true, now());
select ok('email_failures' = any (private.health_problems()), 'codes the sender did not take');
delete from private.email_hook_decisions;

insert into private.signup_attempts (identity_hash, kind, connection_hash, created_at)
select extensions.digest('hj' || g, 'sha256'), 'google', extensions.digest('c', 'sha256'), now() from generate_series(1, 80) g;
select ok('signup_limit_near' = any (private.health_problems()), '80 of 100 new accounts in an hour');
delete from private.signup_attempts;

insert into public.notifications (user_id, type, payload, delivery_status, deliver_after)
select tests.user_id('hj_user'), 'new_follower', jsonb_build_object('n', g), 'dead', now() + interval '1 day'
from generate_series(1, 3) g;
select ok('push_failures' = any (private.health_problems()), 'failed pushes');
update public.notifications set delivery_status = 'skipped' where user_id = tests.user_id('hj_user');

insert into private.sms_hook_decisions (webhook_id, allowed, reason, created_at) values ('hj_sms', true, 'ok', now());
select ok('sms_sent' = any (private.health_problems()), 'a text message raises an alert');
update public.app_settings set health_sms_alert = false;
select ok(not 'sms_sent' = any (private.health_problems()), 'not where messages are expected (staging)');
update public.app_settings set health_sms_alert = true;
delete from private.sms_hook_decisions;
update auth.users set email = 'hj@example.pk', phone = null, confirmation_sent_at = now() where id = tests.user_id('hj_user');
select ok(not 'sms_sent' = any (private.health_problems()), 'an account without a phone sends no text message');
update auth.users set email = null, phone = '923000009999' where id = tests.user_id('hj_user');
select ok('sms_sent' = any (private.health_problems()), 'a code Auth sent by itself to a phone account is seen too');
update auth.users set confirmation_sent_at = null where id = tests.user_id('hj_user');

update public.app_settings set health_db_limit_mb = 1;
select ok('database_size' = any (private.health_problems()), 'the database is over 70% of its limit');

-- ---------------------------------------------------------------- failing report
select is(private.report_health(), 'failing', 'something fails');
select results_eq(
  $$ select method, url, (body::jsonb -> 'failed') ? 'database_size' from beats where method = 'POST' $$,
  $$ values ('POST', 'https://beat.example.test/h/fail', true) $$,
  'POST to /fail, naming the check');
select ok((select body !~ '(@|\+92)' from beats where method = 'POST'), 'no address or number in it');
update public.app_settings set health_db_limit_mb = 1000000;

-- ---------------------------------------------------------------- deleted accounts
create temp table gone on commit drop as select tests.user_id('hj_gone') as id;
delete from auth.users where id = (select id from gone);
select is((select count(*)::int from private.deleted_accounts where user_id = (select id from gone) and exported_at is null), 1,
  'a deleted account is noted');
select ok(not 'deletion_ledger' = any (private.health_problems()), 'not copied out yet: quiet for 3 hours');
select ok('deletion_ledger' = any (private.health_problems(now() + interval '4 hours')), 'then an alert');
update private.deleted_accounts set exported_at = now();
select ok(not 'deletion_ledger' = any (private.health_problems(now() + interval '4 hours')), 'copied out: quiet');

update private.deleted_accounts set deleted_at = now() - interval '37 days';
do $$ begin perform private.report_health(); end $$; -- its answer "ok" would read as a test result
select is((select count(*)::int from private.deleted_accounts), 1, 'an id is kept longer than a backup can live (35 days)');
update private.deleted_accounts set deleted_at = now() - interval '39 days';
do $$ begin perform private.report_health(); end $$; -- its answer "ok" would read as a test result
select is((select count(*)::int from private.deleted_accounts), 0, 'and removed after 38');

select * from finish();
rollback;
