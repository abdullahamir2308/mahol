-- Phase 2.5 G3b (20261226130000): the project-wide hourly limit on sign-in codes. Parallel sends are
-- tested with real connections in packages/db/test/integration/otp-gate.test.ts.
begin;
select plan(46);

select tests.create_user('sc_admin', 'male', 'admin');
select tests.create_user('sc_mod', 'male', 'moderator');
select tests.create_user('sc_user', 'male');
delete from private.sms_hook_decisions;

-- One announced send, as the hook makes it. The number is +92300000 and four digits.
create function pg_temp.send(p_n int, p_id text default null) returns jsonb language plpgsql as $$
begin
  perform public.create_otp_send_allowance('92300000' || lpad(p_n::text, 4, '0'));
  return public.consume_otp_send_allowance(jsonb_build_object('phone', '92300000' || lpad(p_n::text, 4, '0')),
                                           coalesce(p_id, 'sc_' || p_n));
end $$;
create function pg_temp.counted() returns int language sql as $$
  select count(*)::int from private.sms_hook_decisions where allowed and created_at > clock_timestamp() - interval '1 hour' $$;

-- ======================================== the setting ==========================================
select is((select sms_sends_per_hour from public.app_settings), 30, 'the default is 30 an hour, as Auth''s limit was');
select throws_ok($$ update public.app_settings set sms_sends_per_hour = -1 $$, '23514', null, 'not negative');
select throws_ok($$ update public.app_settings set sms_sends_per_hour = 501 $$, '23514', null, 'not above the hard maximum');
select throws_ok($$ update public.app_settings set sms_sends_per_hour = null $$, '23502', null, 'not empty');
select lives_ok($$ update public.app_settings set sms_sends_per_hour = 500 $$, 'the hard maximum itself is accepted');
update public.app_settings set sms_sends_per_hour = 30;

select tests.clear_authentication();
set local role anon;
select throws_ok($$ select sms_sends_per_hour from public.app_settings $$, '42501', null, 'anon cannot read it');
select throws_ok($$ update public.app_settings set sms_sends_per_hour = 500 $$, '42501', null, 'anon cannot change it');
reset role;
select tests.authenticate_as('sc_user');
select is_empty($$ select sms_sends_per_hour from public.app_settings $$, 'an ordinary user cannot read it');
select is(tests.rows_affected('update public.app_settings set sms_sends_per_hour = 500'), 0, 'an ordinary user cannot change it');
select tests.authenticate_as('sc_mod');
select is(tests.rows_affected('update public.app_settings set sms_sends_per_hour = 500'), 0, 'a moderator cannot change it');
select tests.authenticate_as('sc_admin');
select is((select sms_sends_per_hour from public.app_settings), 30, 'an admin reads it');
select is(tests.rows_affected('update public.app_settings set sms_sends_per_hour = 5 where id'), 1, 'an admin changes it');
select tests.clear_authentication();
select is((select metadata -> 'changed' from public.audit_log
            where action = 'app_settings.update' and actor_id = tests.user_id('sc_admin')),
  '["sms_sends_per_hour"]'::jsonb, 'the change is audited');

-- ======================================== access ===============================================
select ok(not has_function_privilege(r, 'public.consume_otp_send_allowance(jsonb, text)', 'execute'), r || ' still cannot call consume')
  from unnest(array['anon', 'authenticated']) r;
select ok(has_function_privilege('service_role', 'public.consume_otp_send_allowance(jsonb, text)', 'execute'), 'service_role still can');
select ok((select prosecdef and proconfig @> array['search_path=""', 'lock_timeout=1s'] from pg_proc
            where oid = 'public.consume_otp_send_allowance(jsonb, text)'::regprocedure),
  'definer, empty search_path, and it waits for a lock for a second at most');

-- ======================================== counting (limit 5) ===================================
select is(public.consume_otp_send_allowance('{"phone": "923000009999"}', 'sc_direct_' || i) ->> 'reason', 'no_allowance',
  'direct call ' || i || ' is refused') from generate_series(1, 6) i;
select is(public.consume_otp_send_allowance('{"phone": "14155550100"}', 'sc_country') ->> 'reason', 'invalid_phone', 'so is another country');
select is(pg_temp.counted(), 0, 'refused calls never count, however many');

select is(pg_temp.send(1), '{"allowed": true, "reason": "ok", "country": "PK", "replayed": false}'::jsonb, 'send 1 of 5');
select is(pg_temp.send(i) ->> 'near_cap', null, 'send ' || i || ' of 5: no warning yet') from generate_series(2, 3) i;
select is(pg_temp.send(4), '{"allowed": true, "reason": "ok", "country": "PK", "replayed": false, "near_cap": true}'::jsonb,
  'send 4 of 5 is allowed, and says that 80% is reached');
select is(public.consume_otp_send_allowance('{"phone": "923000000004"}', 'sc_4'),
  '{"allowed": true, "reason": "ok", "country": "PK", "replayed": true}'::jsonb, 'a repeated delivery gets the same answer');
select is(pg_temp.counted(), 4, 'and is not counted again');
select is(pg_temp.send(5) ->> 'allowed', 'true', 'send 5 of 5');
select is(pg_temp.send(6), '{"allowed": false, "reason": "send_cap_reached", "country": "PK", "replayed": false}'::jsonb,
  'the sixth is refused');
select is(pg_temp.counted(), 5, 'a send refused by the limit does not count');
select is_empty($$ select 1 from private.otp_send_allowances where phone_hash = private.phone_hash('923000000006') $$,
  'its allowance is used up');

-- ======================================== after the hour =======================================
update private.sms_hook_decisions set created_at = created_at - interval '59 minutes';
select private.cleanup_phone_gate();
select is(pg_temp.counted(), 5, 'the cleanup job keeps the last hour');
select is(pg_temp.send(7) ->> 'reason', 'send_cap_reached', 'after 59 minutes: still refused');
update private.sms_hook_decisions set created_at = created_at - interval '2 minutes' where allowed;
select is(public.consume_otp_send_allowance('{"phone": "923000000006"}', 'sc_6b') ->> 'reason', 'no_allowance',
  'after the hour, the refused send''s allowance does not come back');
select is(public.consume_otp_send_allowance('{"phone": "923000000006"}', 'sc_6') ->> 'reason', 'send_cap_reached',
  'nor does its webhook id');
select is(pg_temp.send(6, 'sc_6c') ->> 'allowed', 'true', 'a new request is sent');
select private.cleanup_phone_gate();
select is((select array_agg(webhook_id order by webhook_id) from private.sms_hook_decisions
            where webhook_id in ('sc_1', 'sc_6', 'sc_6c')), array['sc_1', 'sc_6', 'sc_6c'],
  'the cleanup job keeps sent codes for a day and refusals for an hour');
update private.sms_hook_decisions set created_at = created_at - interval '2 minutes' where webhook_id = 'sc_6';
select private.cleanup_phone_gate();
select is((select array_agg(webhook_id order by webhook_id) from private.sms_hook_decisions
            where webhook_id in ('sc_1', 'sc_6', 'sc_6c')), array['sc_1', 'sc_6c'],
  'a refusal older than an hour is removed');

-- ======================================== fails closed =========================================
update public.app_settings set sms_sends_per_hour = 0;
select is(pg_temp.send(8) ->> 'reason', 'send_cap_reached', 'a limit of 0 stops every code');
alter table public.app_settings alter column sms_sends_per_hour drop not null, drop constraint app_settings_sms_sends_per_hour_range;
update public.app_settings set sms_sends_per_hour = null;
select is(pg_temp.send(9) ->> 'reason', 'send_cap_missing', 'no value: refused');
update public.app_settings set sms_sends_per_hour = 501;
select is(pg_temp.send(10) ->> 'reason', 'send_cap_missing', 'a value above the maximum: refused');
delete from public.app_settings;
select is(pg_temp.send(11), '{"allowed": false, "reason": "send_cap_missing", "country": "PK", "replayed": false}'::jsonb,
  'no settings row: refused');

select * from finish();
rollback;
