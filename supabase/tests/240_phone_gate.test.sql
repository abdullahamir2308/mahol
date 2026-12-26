-- Phase 2.5 G1 part A (20261226100000): phone hashing, one-time SMS send allowances, the phone ban
-- list, admin_lift_phone_block and the cleanup job. Two simultaneous sends on one allowance are
-- tested with real connections in packages/db/test/integration/otp-gate.test.ts.
begin;
select plan(109);
update public.app_settings set public_signup = true;
-- Sends by earlier test runs would count towards the hourly limit (280_send_cap.test.sql).
delete from private.sms_hook_decisions;

-- Fixture phones: the seed's own reserved test numbers (local and CI only).
select tests.create_user('pg_admin', 'male', 'admin');
select tests.create_user('pg_mod', 'male', 'moderator');
select tests.create_user('pg_user', 'male');
create temp table hook_as (n int, phone text);
insert into hook_as values (1, '923000000091'), (2, '923000000092'), (3, '923000000093');
delete from auth.users where phone in (select phone from hook_as);
create function pg_temp.hook(p_phone text) returns text language sql as $$
  select coalesce(private.hook_before_user_created(jsonb_build_object('user', jsonb_build_object('phone', p_phone)))
                  -> 'error' ->> 'message', 'ok') $$;
create function pg_temp.new_user(p_key text, p_phone text) returns uuid language plpgsql as $$
declare v uuid;
begin
  v := tests.create_user(p_key, 'male');
  update auth.users set phone = p_phone where id = v;
  return v;
end $$;

-- ======================================== access ===============================================
select ok(c.relrowsecurity, 'RLS is on: private.' || t) from unnest(array['otp_send_allowances', 'sms_hook_decisions', 'phone_blocks']) t
  join pg_class c on c.oid = ('private.' || t)::regclass;
select ok(not has_table_privilege(r, 'private.' || t, 'select, insert, update, delete'), r || ' has no access to private.' || t)
  from unnest(array['anon', 'authenticated']) r, unnest(array['otp_send_allowances', 'sms_hook_decisions', 'phone_blocks']) t;
select ok(not has_function_privilege(r, f, 'execute'), r || ' cannot execute ' || f)
  from unnest(array['anon', 'authenticated']) r,
       unnest(array['public.create_otp_send_allowance(text)', 'public.consume_otp_send_allowance(jsonb, text)',
                    'private.phone_hash(text)', 'private.ensure_phone_hash_key()', 'private.backfill_phone_blocks()',
                    'private.block_phone_hash(bytea, text, timestamptz)', 'private.note_unlisted_phone(uuid, text)', 'private.cleanup_phone_gate(timestamptz)']) f;
select ok(has_function_privilege('service_role', 'public.create_otp_send_allowance(text)', 'execute')
          and has_function_privilege('service_role', 'public.consume_otp_send_allowance(jsonb, text)', 'execute'),
  'service_role can call both allowance RPCs');
select ok(not has_function_privilege('anon', 'public.admin_lift_phone_block(text, text)', 'execute')
          and has_function_privilege('authenticated', 'public.admin_lift_phone_block(text, text)', 'execute'),
  'admin_lift_phone_block: signed-in callers only (admin checked inside)');
select is_empty($$ select p.oid::regprocedure::text from pg_proc p
  where p.proname in ('ensure_phone_hash_key', 'phone_hash', 'create_otp_send_allowance', 'consume_otp_send_allowance',
    'block_phone_hash', 'note_unlisted_phone', 'profiles_phone_block', 'auth_users_phone_block_on_delete', 'backfill_phone_blocks',
    'admin_lift_phone_block', 'cleanup_phone_gate', 'hook_before_user_created')
    and not (p.prosecdef and 'search_path=""' = any (p.proconfig)) $$, 'every new function is definer with an empty search_path');

-- ======================================== hashing ==============================================
select is((select count(*)::int from vault.secrets where name = 'phone_hash_key'), 1, 'the migration created one key in Vault');
select is(private.ensure_phone_hash_key(), false, 'ensure_phone_hash_key: an existing key is kept');
select is(octet_length(private.phone_hash('923000000091')), 32, 'phone_hash: 32 bytes');
select is(private.phone_hash('+923000000091'), private.phone_hash('923000000091'), 'phone_hash: "+" makes no difference');
select isnt(private.phone_hash('923000000091'), private.phone_hash('923000000092'), 'phone_hash: differs per number');
select isnt(private.phone_hash('923000000091'), extensions.digest('923000000091', 'sha256'), 'phone_hash: not a plain SHA-256');
select ok(private.phone_hash('abc') is null and private.phone_hash(null) is null and private.phone_hash('0300') is null,
  'phone_hash: NULL for anything that is not E.164');

-- ======================================== allowance ============================================
set local role service_role;
select is(public.consume_otp_send_allowance('{"phone": "923000000091"}', 'wh_none') ->> 'reason', 'no_allowance',
  'a send without an allowance (direct /auth/v1/otp call) is refused');
select is(public.create_otp_send_allowance('+923000000091') ->> 'allowed', 'true', 'create: allowed');
select is(public.consume_otp_send_allowance('{"phone": "923000000092"}', 'wh_other') ->> 'reason', 'no_allowance',
  'an allowance is for one number only');
select is(public.consume_otp_send_allowance('{"phone": "923000000091"}', 'wh_1'),
  '{"allowed": true, "reason": "ok", "country": "PK", "replayed": false}'::jsonb, 'consume: allowed, with the country');
select is(public.consume_otp_send_allowance('{"phone": "923000000091"}', 'wh_1'),
  '{"allowed": true, "reason": "ok", "country": "PK", "replayed": true}'::jsonb, 'the same webhook id gets the same answer, marked replayed');
select is(public.consume_otp_send_allowance('{"phone": "923000000091"}', 'wh_2') ->> 'reason', 'no_allowance', 'single use: a second send is refused');
select is(public.create_otp_send_allowance('923000000091') ->> 'allowed', 'true', 'create: a new allowance');
select is(public.consume_otp_send_allowance('{"phone": "923000000091"}', 'wh_2') ->> 'allowed', 'false',
  'a refused webhook id stays refused, even with a new allowance');
select is(public.consume_otp_send_allowance('{"phone": "923000000092"}', 'wh_1') ->> 'reason', 'webhook_mismatch',
  'a webhook id reused for another number is refused');
select is(public.consume_otp_send_allowance('{"phone": "923000000091", "new_phone": "923000000092"}', 'wh_3') ->> 'reason', 'phone_change_not_supported',
  'a pending phone change is refused (new_phone)');
select is(public.consume_otp_send_allowance('{"phone": "923000000091", "phone_change": "923000000092"}', 'wh_3b') ->> 'reason',
  'phone_change_not_supported', 'a pending phone change is refused (phone_change)');
select is(public.consume_otp_send_allowance('{"phone": "923000000091", "new_phone": "", "phone_change": "923000000092"}', 'wh_3c') ->> 'reason',
  'phone_change_not_supported', 'an empty new_phone does not hide phone_change');
select is(public.consume_otp_send_allowance('{"phone": "923000000091", "new_phone": "923000000091"}', 'wh_3d') ->> 'reason',
  'phone_change_not_supported', 'a pending change to the same number is refused too');
select is(public.consume_otp_send_allowance('{"phone": "923000000091", "new_phone": "", "phone_change": null}', 'wh_4') ->> 'allowed', 'true',
  'refusing a phone change used up nothing, and empty change fields are no change');
select is(public.create_otp_send_allowance('14155550100') ->> 'reason', 'invalid_phone', 'create: a country that is not enabled is refused');
select is(public.create_otp_send_allowance(null) ->> 'reason', 'invalid_phone', 'create: no phone is refused');
select is(public.consume_otp_send_allowance('{"phone": "14155550100"}', 'wh_5'),
  '{"allowed": false, "reason": "invalid_phone", "country": null, "replayed": false}'::jsonb, 'consume: a country that is not enabled is refused');
select is(public.consume_otp_send_allowance('{}', 'wh_6') ->> 'reason', 'invalid_phone', 'consume: no phone is refused');
select throws_ok($$ select public.consume_otp_send_allowance('{"phone": "923000000091"}', ' ') $$, '22023', 'invalid_input', 'consume: a webhook id is required');
select throws_ok($$ select public.consume_otp_send_allowance('{"phone": "923000000091"}', repeat('x', 201)) $$, '22023', 'invalid_input', 'consume: webhook id length');
select throws_ok($$ select public.consume_otp_send_allowance(null, 'wh_9') $$, '22023', 'invalid_input', 'consume: a user object is required');
select throws_ok($$ select public.consume_otp_send_allowance('"923000000091"', 'wh_9') $$, '22023', 'invalid_input', 'consume: not a bare string');
select is(public.create_otp_send_allowance('923000000093') ->> 'allowed', 'true', 'create: before expiry');
reset role;
select ok((select expires_at between now() + interval '119 seconds' and now() + interval '121 seconds'
             from private.otp_send_allowances where phone_hash = private.phone_hash('923000000093')), 'an allowance lasts two minutes');
update private.otp_send_allowances set expires_at = now() - interval '1 second';
select is(public.consume_otp_send_allowance('{"phone": "923000000093"}', 'wh_7') ->> 'reason', 'no_allowance', 'an expired allowance is refused');
select tests.authenticate_as('pg_user');
select throws_ok($$ select public.create_otp_send_allowance('923000000091') $$, '42501', null, 'a signed-in user cannot give themselves an allowance');
select throws_ok($$ select public.consume_otp_send_allowance('{"phone": "923000000091"}', 'x') $$, '42501', null, 'a signed-in user cannot use one up');
select tests.clear_authentication();

-- ======================================== ban list =============================================
select pg_temp.new_user('pg_ban', '923000000091');
select pg_temp.new_user('pg_susp', '923000000092');
select is(pg_temp.hook('923000000091'), 'ok', 'hook: a number that is not listed may sign up');
select tests.authenticate_as('pg_mod');
select lives_ok($$ select public.set_user_status(tests.user_id('pg_ban'), 'banned', 'test') $$, 'a moderator bans');
select lives_ok($$ select public.set_user_status(tests.user_id('pg_susp'), 'suspended', 'test') $$, 'a moderator suspends');
select tests.clear_authentication();
select is(pg_temp.hook('923000000091'), 'sms_refused: no_allowance', 'hook: a banned number is refused');
select is(pg_temp.hook('+923000000091'), 'sms_refused: no_allowance', 'hook: with "+" too');
select is(pg_temp.hook('923000000092'), 'ok', 'suspending alone lists nothing');
insert into public.signup_invites (phone) values ('+923000000091');
update public.app_settings set public_signup = false;
select is(pg_temp.hook('923000000091'), 'signup_closed', 'hook: an invite does not get past a ban');
update public.app_settings set public_signup = true;

-- Reinstate, reduce to a suspension.
select tests.authenticate_as('pg_mod');
select public.set_user_status(tests.user_id('pg_ban'), 'active');
select tests.clear_authentication();
select is(pg_temp.hook('923000000091'), 'ok', 'reinstating removes the number');
-- An admin's direct update takes the same path.
select tests.authenticate_as('pg_admin');
update public.profiles set status = 'banned' where id = tests.user_id('pg_ban');
select tests.clear_authentication();
select is(pg_temp.hook('923000000091'), 'sms_refused: no_allowance', 'a ban by direct admin update lists the number');

-- The real auth.admin.deleteUser (as supabase_auth_admin) is in test/integration/otp-gate.test.ts.
delete from auth.users where phone in ('923000000091', '923000000092');
select is((select count(*)::int from auth.users where phone in ('923000000091', '923000000092')), 0, 'both accounts are deleted');
select is(pg_temp.hook('923000000091'), 'sms_refused: no_allowance', 'banned, then deleted the account: still refused');
select is(pg_temp.hook('923000000092'), 'sms_refused: no_allowance', 'suspended, then deleted the account: refused');
select ok((select expires_at between now() + interval '89 days' and now() + interval '91 days' from private.phone_blocks
            where phone_hash = private.phone_hash('923000000092')), 'a suspension blocks for 90 days after deletion');
select is((select expires_at from private.phone_blocks where phone_hash = private.phone_hash('923000000091')), null,
  'a ban has no end date');

-- Expiry and cleanup at a shifted time.
select private.cleanup_phone_gate(now() + interval '91 days');
select is(pg_temp.hook('923000000092'), 'ok', 'after 90 days the suspended number may sign up again');
select is(pg_temp.hook('923000000091'), 'sms_refused: no_allowance', 'the ban is still there after 91 days');
select is((select count(*)::int from private.otp_send_allowances) + (select count(*)::int from private.sms_hook_decisions), 0,
  'cleanup: expired allowances and old hook decisions are gone');
insert into private.phone_blocks (phone_hash, reason, expires_at)
values (private.phone_hash('923000000092'), 'suspended', now() - interval '1 second');
select is(pg_temp.hook('923000000092'), 'ok', 'an expired block does not count, even before the cleanup');
select private.block_phone_hash(private.phone_hash('923000000091'), 'suspended', now() + interval '1 day');
select is((select reason from private.phone_blocks where phone_hash = private.phone_hash('923000000091')), 'banned',
  'a time-limited block never replaces a ban');

-- An account without a phone can be banned and deleted.
select lives_ok($$ update public.profiles set status = 'banned' where id = tests.user_id('pg_user') $$, 'banning an account without a phone works');

-- ======================================== lifting ==============================================
select tests.authenticate_as_anon();
select throws_ok($$ select public.admin_lift_phone_block('923000000091') $$, '42501', null, 'lift: not for anon');
select tests.authenticate_as('pg_mod');
select throws_ok($$ select public.admin_lift_phone_block('923000000091') $$, '42501', 'forbidden', 'lift: not for moderators');
select tests.authenticate_as('pg_admin');
select throws_ok($$ select public.admin_lift_phone_block('0300') $$, '22023', 'invalid_input', 'lift: needs a full number');
select throws_ok($$ select public.admin_lift_phone_block('923000000091', repeat('x', 1001)) $$, '22023', 'invalid_input', 'lift: reason length');
select throws_ok(format('select public.admin_lift_phone_block(%L, %L)', '923000000091', t), '22023', 'invalid_input', 'lift: no phone in the reason: ' || t)
  from unnest(array['call 03000000091', '+92 300 000-0091', 'was 0300 - 0000 - 091 before', '۰۳۰۰۰۰۰۰۰۹۱']) t;
select is(public.admin_lift_phone_block('+92 300 0000091', 'SIM reissued'), '{"lifted": true}'::jsonb, 'lift: an admin lifts a typed number');
select is(public.admin_lift_phone_block('+923000000091', 'ticket 1234567, asked 2 times'), '{"lifted": false}'::jsonb, 'lift: a number that is not listed; a short number in the reason is fine');
select tests.clear_authentication();
select is(pg_temp.hook('923000000091'), 'ok', 'after the lift the person can join');
select is((select count(*)::int from public.audit_log where action = 'phone_block.lift' and actor_id = tests.user_id('pg_admin')), 2,
  'lift: audited, both times');
select ok(not exists (select 1 from public.audit_log where metadata::text ~ '3000000091'), 'the audit log holds no phone number');

-- ======================================== backfill and a lost key ==============================
select pg_temp.new_user('pg_old', '923000000093');
update public.profiles set status = 'banned' where id = tests.user_id('pg_old');
delete from private.phone_blocks;
select ok(private.backfill_phone_blocks() >= 1, 'backfill: counts banned accounts with a phone');
select is(pg_temp.hook('923000000093'), 'sms_refused: no_allowance', 'backfill: an account that was already banned is listed');
delete from vault.secrets where name = 'phone_hash_key';
select is(pg_temp.hook('923000000091'), 'phone_check_unavailable', 'no key: sign-up is refused, not waved through');
select is(public.create_otp_send_allowance('923000000091') ->> 'reason', 'unavailable', 'no key: no allowance');
select is(public.consume_otp_send_allowance('{"phone": "923000000091"}', 'wh_8') ->> 'reason', 'unavailable', 'no key: no send');
select lives_ok($$ update public.profiles set status = 'suspended' where id = tests.user_id('pg_old') $$, 'no key: moderation still works');
select is((select count(*)::int from public.audit_log where action = 'phone_block.failed'), 0, 'no key: nothing to report for a suspension by itself');
select tests.authenticate_as('pg_mod');
select lives_ok($$ select public.set_user_status(tests.user_id('pg_old'), 'banned') $$, 'no key: a ban still goes through');
select tests.clear_authentication();
select results_eq($$ select actor_id, target_id, metadata from public.audit_log where action = 'phone_block.failed' $$,
  $$ select tests.user_id('pg_mod'), tests.user_id('pg_old'), '{"block_reason": "banned", "cause": "phone_hash_unavailable"}'::jsonb $$,
  'no key: the ban leaves an audit row (who, which account, no phone)');
update public.profiles set status = 'suspended' where id = tests.user_id('pg_old');
create temp table old_id as select tests.user_id('pg_old') as id;
select lives_ok($$ delete from auth.users where id = (select id from old_id) $$, 'no key: a suspended account can still be deleted');
select is((select metadata ->> 'block_reason' from public.audit_log where action = 'phone_block.failed' and target_id = (select id from old_id)
            and actor_id is null), 'suspended', 'no key: that leaves an audit row too');
update public.profiles set status = 'active' where id = tests.user_id('pg_user');
update public.profiles set status = 'banned' where id = tests.user_id('pg_user');
select is((select count(*)::int from public.audit_log where action = 'phone_block.failed'), 2, 'an account without a phone leaves none');
select ok(not exists (select 1 from public.audit_log where metadata::text ~ '30000000'), 'and no audit row holds a phone number');
select is(private.ensure_phone_hash_key(), true, 'ensure_phone_hash_key: creates a missing key');

select * from finish();
rollback;
