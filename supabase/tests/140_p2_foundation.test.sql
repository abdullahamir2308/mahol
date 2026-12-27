-- Phase 2 schema v2 (W2.1) foundation: new tables and RLS, Realtime, pg_cron jobs, the rate
-- limiter (private and service-role entry points), blocks RLS, audit_log (moderators read,
-- append-only) and profiles.notification_prefs.
begin;
select plan(73);
-- The seed raises the abuse limits for e2e; tests use the production defaults.
update public.app_settings set rate_limits = '{}'::jsonb;

select tests.create_user('fa_user', 'male');
select tests.create_user('fa_other', 'female');
select tests.create_user('fa_mod', 'female', 'moderator');
select tests.create_user('fa_admin', 'male', 'admin');

-- ======================================== schema ===============================================
select has_table('public', t, t || ' exists')
from unnest(array['messages', 'notifications', 'push_subscriptions', 'ratings', 'follows', 'crews',
                  'crew_members', 'reports', 'blocks', 'host_verifications', 'family_share_links',
                  'audit_log', 'moderation_terms']) as t;
select has_column('public', 'profiles', 'notification_prefs', 'profiles.notification_prefs exists');
select columns_are('public', 'notifications',
  array['id', 'user_id', 'type', 'payload', 'read_at', 'created_at', 'updated_at', 'deliver_after',
        'delivery_status', 'attempts', 'last_error', 'sent_at'],
  'notifications has the Wave 1 contract columns (+ updated_at)');
select columns_are('public', 'push_subscriptions',
  array['id', 'user_id', 'kind', 'endpoint', 'p256dh', 'auth', 'user_agent', 'created_at', 'updated_at',
        'last_seen_at', 'failed_count'],
  'push_subscriptions has the Wave 1 contract columns (+ updated_at)');
select enum_has_labels('public', 'notification_delivery_status',
  array['pending', 'sent', 'failed', 'skipped', 'dead'], 'delivery_status values');
select col_default_is('public', 'notifications', 'delivery_status', 'pending'::public.notification_delivery_status,
  'delivery_status defaults to pending');
select col_default_is('public', 'notifications', 'attempts', '0', 'attempts defaults to 0');
select ok(exists (select 1 from pg_extension where extname = 'pg_cron'), 'pg_cron is enabled');
select ok(exists (select 1 from pg_extension where extname = 'pg_net'), 'pg_net is enabled');
select is(
  (select string_agg(tablename::text, ',' order by tablename) from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'),
  'messages',
  'Realtime: messages is the only public table in supabase_realtime');
select is(
  (select string_agg(jobname || ' ' || schedule, ', ' order by jobname) from cron.job where jobname like 'mahol-%'),
  'mahol-auth-log-cleanup 43 1 * * *, mahol-auto-complete */15 * * * *, mahol-email-code-cleanup */15 * * * *, mahol-expire-family-links 7 * * * *, mahol-health */10 * * * *, mahol-invite-cleanup 41 1 * * *, '
  || 'mahol-notifications-sweep */5 * * * *, mahol-phone-gate-cleanup */15 * * * *, mahol-plan-reminders */5 * * * *, '
  || 'mahol-purge-evidence 47 * * * *, mahol-purge-report-snapshots 52 * * * *, mahol-purge-verifications 17 * * * *, mahol-rate-limit-cleanup 37 * * * *, mahol-signup-cleanup */15 * * * *, mahol-unfinished-accounts 37 1 * * *',
  'pg_cron: the fifteen Mahol jobs are scheduled');
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'private' and c.relkind = 'r' and not c.relrowsecurity $$,
  'private tables (rate_limits, storage_deletions) have RLS on too');
select ok(not has_table_privilege('authenticated', 'private.rate_limits', 'select'), 'rate_limits: no access for authenticated');

-- ======================================== rate limiter =========================================
select ok(private.check_rate_limit('t:a', 2, interval '1 minute'), 'limiter: hit 1 of 2 allowed');
select ok(private.check_rate_limit('t:a', 2, interval '1 minute'), 'limiter: hit 2 of 2 allowed');
select ok(not private.check_rate_limit('t:a', 2, interval '1 minute'), 'limiter: hit 3 of 2 refused');
select ok(private.check_rate_limit('t:b', 2, interval '1 minute'), 'limiter: keys are independent');
select throws_ok($$ select private.enforce_rate_limit('t:a', 2, interval '1 minute') $$,
  'PT429', 'rate_limited', 'enforce_rate_limit raises rate_limited (PT429 = HTTP 429)');
-- Admin overrides (app_settings.rate_limits), keyed by the prefix before ':'.
update public.app_settings set rate_limits = '{"t": 3, "bad": "x", "neg": 0}'::jsonb;
select is(private.rate_limit_for('t', 2), 3, 'override: a positive number replaces the default');
select is(private.rate_limit_for('bad', 2), 2, 'override: a non-number is ignored');
select is(private.rate_limit_for('neg', 2), 2, 'override: zero or negative is ignored');
select is(private.rate_limit_for('other', 2), 2, 'override: missing = default');
select lives_ok($$ select private.enforce_rate_limit('t:z', 2, interval '1 minute') from generate_series(1, 3) $$,
  'override: enforce_rate_limit applies it (3 hits allowed instead of 2)');
select throws_ok($$ update public.app_settings set rate_limits = '[]'::jsonb $$, '23514', null,
  'override: must be an object');
update public.app_settings set rate_limits = '{}'::jsonb;
select ok(not has_function_privilege('authenticated', 'private.rate_limit_for(text, integer)', 'execute'),
  'rate_limit_for: not callable by API roles');
select throws_ok($$ select private.check_rate_limit('', 2, interval '1 minute') $$,
  '22023', 'invalid_input', 'limiter: empty key refused');
select throws_ok($$ select private.check_rate_limit('t:c', 0, interval '1 minute') $$,
  '22023', 'invalid_input', 'limiter: limit must be >= 1');
select throws_ok($$ select private.check_rate_limit('t:c', 1, interval '30 days') $$,
  '22023', 'invalid_input', 'limiter: window at most 7 days');

select is((select allowed from public.check_rate_limit('otp:phone:+923001112223', 1, 3600)), true,
  'check_rate_limit (service entry): first hit allowed');
select is((select (allowed, hits) from public.check_rate_limit('otp:phone:+923001112223', 1, 3600)), (false, 2),
  'check_rate_limit (service entry): second hit refused, hits = 2');
select ok((select reset_at > now() and reset_at <= now() + interval '1 hour'
           from public.check_rate_limit('otp:ip:203.0.113.9', 5, 3600)),
  'check_rate_limit: reset_at is the end of the current window');
select ok(exists (select 1 from private.rate_limits where key = 'ext:otp:phone:+923001112223'),
  'check_rate_limit: keys are namespaced under ext:');
select ok(has_function_privilege('service_role', 'public.check_rate_limit(text, integer, integer)', 'execute'),
  'check_rate_limit: service_role can execute');
select ok(not has_function_privilege('anon', 'public.check_rate_limit(text, integer, integer)', 'execute'),
  'check_rate_limit: anon cannot execute');
select ok(not has_function_privilege('authenticated', 'public.check_rate_limit(text, integer, integer)', 'execute'),
  'check_rate_limit: authenticated cannot execute');
select throws_ok($$ select * from public.check_rate_limit('k', 1, 0) $$, '22023', 'invalid_input',
  'check_rate_limit: window must be positive');

-- ======================================== blocks ===============================================
select tests.authenticate_as('fa_user');
select throws_ok(
  format($$ insert into public.blocks (blocker_id, blocked_id) values (%L, %L) $$,
         tests.user_id('fa_user'), tests.user_id('fa_other')),
  '42501', null, 'blocks: no direct insert (block_user only)');
select is(public.block_user(tests.user_id('fa_other')), true, 'blocks: block_user works');
select is(public.block_user(tests.user_id('fa_other')), true, 'blocks: block_user is idempotent');
select is((select count(*)::int from public.blocks), 1, 'blocks: blocker sees their block');
select throws_ok(format($$ select public.block_user(%L) $$, tests.user_id('fa_user')), '22023', 'invalid_input',
  'blocks: cannot block yourself');
select throws_ok($$ select public.block_user(gen_random_uuid()) $$, 'P0002', 'user_not_found',
  'blocks: unknown user');
select tests.authenticate_as('fa_other');
select is((select count(*)::int from public.blocks), 0, 'blocks: the blocked person never sees the row');
select is(tests.rows_affected('delete from public.blocks'), 0, 'blocks: the blocked person cannot delete it');
select tests.authenticate_as('fa_mod');
select is((select count(*)::int from public.blocks), 1, 'blocks: moderators can read blocks');
select tests.authenticate_as('fa_user');
select is(public.unblock_user(tests.user_id('fa_other')), true, 'blocks: unblock_user removes the block');
select is((select count(*)::int from public.blocks), 0, 'blocks: gone after unblock');
select tests.authenticate_as_anon();
select throws_ok($$ select count(*) from public.blocks $$, '42501', null, 'blocks: anon has no access');

-- ======================================== audit_log ============================================
select tests.clear_authentication();
select private.write_audit(tests.user_id('fa_admin'), 'test.action', 'user', tests.user_id('fa_user'), '{"k":1}');
select tests.authenticate_as('fa_user');
select is((select count(*)::int from public.audit_log), 0, 'audit_log: users cannot read it');
select throws_ok($$ insert into public.audit_log (action, target_type) values ('x.y', 'user') $$,
  '42501', null, 'audit_log: users cannot write it');
select tests.authenticate_as('fa_mod');
select is((select count(*)::int from public.audit_log where action = 'test.action'), 1, 'audit_log: moderators can read it');
select throws_ok($$ delete from public.audit_log $$, '42501', null, 'audit_log: moderators cannot delete');
select tests.authenticate_as_anon();
select throws_ok($$ select count(*) from public.audit_log $$, '42501', null, 'audit_log: anon has no access');
select tests.clear_authentication();
select throws_ok($$ update public.audit_log set action = 'tampered.x' $$, '42501', 'audit_log_append_only',
  'audit_log: append-only even for the owner role');
select throws_ok($$ delete from public.audit_log $$, '42501', 'audit_log_append_only', 'audit_log: no deletes');
select lives_ok(
  format($$ update public.audit_log set actor_id = null where actor_id = %L $$, tests.user_id('fa_admin')),
  'audit_log: the FK may null actor_id (account deletion)');

-- ======================================== notification_prefs ===================================
select tests.authenticate_as('fa_user');
select is((select notification_prefs from public.profiles where id = auth.uid()), '{}'::jsonb,
  'notification_prefs defaults to {} (everything on)');
select lives_ok($$ update public.profiles set notification_prefs = '{"chat": false, "social": true}' where id = auth.uid() $$,
  'notification_prefs: owner can switch categories');
select throws_ok($$ update public.profiles set notification_prefs = '{"marketing": true}' where id = auth.uid() $$,
  '23514', null, 'notification_prefs: unknown keys refused');
select throws_ok($$ update public.profiles set notification_prefs = '{"chat": "no"}' where id = auth.uid() $$,
  '23514', null, 'notification_prefs: values must be booleans');
select is(tests.rows_affected(format($$ update public.profiles set notification_prefs = '{}' where id = %L $$,
  tests.user_id('fa_other'))), 0, 'notification_prefs: cannot change someone else''s');

select * from finish();
rollback;
