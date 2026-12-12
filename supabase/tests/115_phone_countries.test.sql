-- Phone-country allowlist (allowed_phone_countries, list_phone_countries, hook, invites).
begin;
select plan(55);

select tests.create_user('pc_admin', 'male', 'admin');
select tests.create_user('pc_user', 'female');
update public.app_settings set public_signup = true;

-- ========================================= seed / schema =====================================
select is((select (iso_code, calling_code, name_key, national_pattern, enabled)::text
             from public.allowed_phone_countries where iso_code = 'PK'),
  '(PK,92,pk,^3[0-9]{9}$,t)', 'seed: Pakistan is enabled with the mobile pattern');
select is((select count(*)::int from public.allowed_phone_countries where enabled), 1,
  'seed: Pakistan is the only enabled country');
select ok((select relrowsecurity from pg_class where oid = 'public.allowed_phone_countries'::regclass),
  'allowed_phone_countries: RLS is on');
select ok(not has_function_privilege('anon', 'private.phone_is_allowed(text)', 'execute')
      and not has_function_privilege('authenticated', 'private.phone_is_allowed(text)', 'execute'),
  'phone_is_allowed: clients cannot execute it');
select ok(has_function_privilege('anon', 'public.list_phone_countries()', 'execute')
      and has_function_privilege('authenticated', 'public.list_phone_countries()', 'execute'),
  'list_phone_countries: anon and authenticated can execute it');
select ok((select 'search_path=""' = any (proconfig) from pg_proc where oid = 'private.hook_before_user_created(jsonb)'::regprocedure),
  'hook: search_path is still pinned to empty');
select ok((select prosecdef from pg_proc where oid = 'private.hook_before_user_created(jsonb)'::regprocedure),
  'hook: still security definer');
select ok(has_function_privilege('supabase_auth_admin', 'private.hook_before_user_created(jsonb)', 'execute')
      and not has_function_privilege('authenticated', 'private.hook_before_user_created(jsonb)', 'execute'),
  'hook: grants unchanged (Supabase Auth only)');

-- ====================================== hook: Pakistan only ==================================
select is(private.hook_before_user_created('{"user":{"phone":"923001234567"}}'), '{}'::jsonb,
  'hook: a Pakistani mobile is allowed');
select is(private.hook_before_user_created('{"user":{"phone":"+923451234567"}}'), '{}'::jsonb,
  'hook: the + form of a Pakistani mobile is allowed');
select is(private.hook_before_user_created('{"user":{"phone":"924212345678"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: a Pakistani landline (Lahore 42) is rejected');
select is(private.hook_before_user_created('{"user":{"phone":"92512345678"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: a Pakistani landline (Islamabad 51) is rejected');
select is(private.hook_before_user_created('{"user":{"phone":"9230012345678"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: a Pakistani mobile with an extra digit is rejected');
select is(private.hook_before_user_created('{"user":{"phone":"92300123456"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: a Pakistani mobile one digit short is rejected');
select is(private.hook_before_user_created('{"user":{"phone":"971501234567"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: a country that is not enabled (AE) is rejected');
select is((private.hook_before_user_created('{"user":{"phone":"971501234567"}}') -> 'error' ->> 'http_code')::int,
  400, 'hook: a country that is not enabled answers 400');
select is(private.hook_before_user_created('{"user":{"phone":"14155550100"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: a US number is rejected');
select is(private.hook_before_user_created('{"user":{"phone":"92 300 1234567"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: non-digit characters are rejected');
select is(private.hook_before_user_created('{"user":{}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: a missing phone is rejected');

-- Invite logic is unchanged: closed sign-up still needs an invite.
update public.app_settings set public_signup = false;
select is(private.hook_before_user_created('{"user":{"phone":"923001234567"}}') -> 'error' ->> 'message',
  'signup_closed', 'hook: closed sign-up still rejects an uninvited Pakistani mobile');
select is(private.hook_before_user_created('{"user":{"phone":"924212345678"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: closed sign-up checks the country first');

-- ===================================== RLS: who may write ====================================
select tests.authenticate_as_anon();
select throws_ok($$ select * from public.allowed_phone_countries $$, '42501', null,
  'allowed_phone_countries: anon has no table access');
select throws_ok($$ update public.allowed_phone_countries set enabled = true $$, '42501', null,
  'allowed_phone_countries: anon cannot write');
select is((select array_agg(iso_code || ':' || calling_code || ':' || name_key order by iso_code)::text
             from public.list_phone_countries()),
  '{PK:92:pk}', 'list_phone_countries: anon sees the enabled list');

select tests.authenticate_as('pc_user');
select is((select count(*)::int from public.allowed_phone_countries), 0,
  'allowed_phone_countries: a user reads nothing');
select is(tests.rows_affected($$ update public.allowed_phone_countries set enabled = false $$), 0,
  'allowed_phone_countries: a user cannot disable a country');
select throws_ok($$ insert into public.allowed_phone_countries (iso_code, calling_code, name_key, national_max_digits, enabled)
                    values ('AE', '971', 'ae', 9, true) $$, '42501', null,
  'allowed_phone_countries: a user cannot add a country');
select is(tests.rows_affected($$ delete from public.allowed_phone_countries $$), 0,
  'allowed_phone_countries: a user cannot delete a country');

select tests.authenticate_as('pc_admin');
select lives_ok($$ insert into public.allowed_phone_countries (iso_code, calling_code, name_key, national_pattern, national_max_digits, sort)
                   values ('AE', '971', 'ae', '^5[0-9]{8}$', 9, 1) $$,
  'allowed_phone_countries: an admin can add a country (disabled by default)');
select throws_ok($$ insert into public.allowed_phone_countries (iso_code, calling_code, name_key, national_pattern, national_max_digits)
                    values ('GB', '44', 'gb', '^7[0-9{9}$', 10) $$, '2201B', null,
  'allowed_phone_countries: an invalid regex is rejected');
select throws_ok($$ insert into public.allowed_phone_countries (iso_code, calling_code, name_key, national_pattern, national_max_digits)
                    values ('GB', '44', 'gb', '7[0-9]{9}', 10) $$, '23514', null,
  'allowed_phone_countries: an unanchored regex is rejected');
select throws_ok($$ insert into public.allowed_phone_countries (iso_code, calling_code, name_key, national_max_digits)
                    values ('gb', '+44', 'gb', 10) $$, '23514', null,
  'allowed_phone_countries: ISO and calling codes are validated');
select throws_ok($$ insert into public.allowed_phone_countries (iso_code, calling_code, name_key, national_max_digits)
                    values ('GB', '440', 'gb', 13) $$, '23514', null,
  'allowed_phone_countries: calling code + national digits cannot exceed 15 (E.164)');
select tests.clear_authentication();

-- Added but disabled: still rejected, still hidden from the UI list.
select is(private.hook_before_user_created('{"user":{"phone":"971501234567"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: a disabled country is still rejected');
select tests.authenticate_as_anon();
select is((select count(*)::int from public.list_phone_countries()), 1,
  'list_phone_countries: disabled countries are not listed');
select tests.clear_authentication();

-- ===================================== enabling a second country =============================
select tests.authenticate_as('pc_admin');
select is(tests.rows_affected($$ update public.allowed_phone_countries set enabled = true where iso_code = 'AE' $$), 1,
  'allowed_phone_countries: an admin can enable a country');
select tests.clear_authentication();

update public.app_settings set public_signup = true;
select is(private.hook_before_user_created('{"user":{"phone":"971501234567"}}'), '{}'::jsonb,
  'hook: an enabled second country (AE mobile) is allowed');
select is(private.hook_before_user_created('{"user":{"phone":"97141234567"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: the second country''s pattern still applies (AE landline)');
select is(private.hook_before_user_created('{"user":{"phone":"923001234567"}}'), '{}'::jsonb,
  'hook: Pakistan is still allowed');

select tests.authenticate_as_anon();
select is(array(select iso_code from public.list_phone_countries())::text,
  '{PK,AE}', 'list_phone_countries: anon sees both enabled countries, in sort order');
select tests.clear_authentication();

-- Invites follow the same config.
select tests.authenticate_as('pc_admin');
select lives_ok($$ insert into public.signup_invites (phone) values ('+971501112233') $$,
  'signup_invites: an admin can invite a number from an enabled country');
select throws_ok($$ insert into public.signup_invites (phone) values ('+14155550100') $$, '23514', 'invalid_phone',
  'signup_invites: a number from a country that is not enabled is rejected');
select throws_ok($$ insert into public.signup_invites (phone) values ('+924212345678') $$, '23514', 'invalid_phone',
  'signup_invites: a Pakistani landline is rejected');
select tests.clear_authentication();

-- ========================================= send_sms hook =====================================
-- Back to Pakistan only for these checks.
update public.allowed_phone_countries set enabled = false where iso_code = 'AE';
select ok(not has_function_privilege('anon', 'private.hook_send_sms(jsonb)', 'execute')
      and not has_function_privilege('authenticated', 'private.hook_send_sms(jsonb)', 'execute'),
  'send_sms: clients cannot execute it');
select ok(has_function_privilege('supabase_auth_admin', 'private.hook_send_sms(jsonb)', 'execute'),
  'send_sms: Supabase Auth can execute it');
select ok((select prosecdef and 'search_path=""' = any (proconfig) from pg_proc
            where oid = 'private.hook_send_sms(jsonb)'::regprocedure),
  'send_sms: security definer with an empty search_path');
select is(private.hook_send_sms('{"user":{"phone":"923001234567"},"sms":{"otp":"123456"}}'), '{}'::jsonb,
  'send_sms: a code to a Pakistani mobile is sent');
select is(private.hook_send_sms('{"user":{"phone":"14155550100"},"sms":{"otp":"123456"}}') -> 'error' ->> 'message',
  'invalid_phone', 'send_sms: a code to a country that is not enabled is refused');
select is(private.hook_send_sms('{"user":{"phone":"923001234567","new_phone":"971501234567"},"sms":{"otp":"1"}}') -> 'error' ->> 'message',
  'invalid_phone', 'send_sms: a phone change to a country that is not enabled is refused');
select is((private.hook_send_sms('{"user":{"phone":"923001234567","new_phone":"14155550100"},"sms":{"otp":"1"}}') -> 'error' ->> 'http_code')::int,
  400, 'send_sms: a refused phone change answers 400');
select is(private.hook_send_sms('{"user":{"phone":"923001234567","phone_change":"14155550100"},"sms":{"otp":"1"}}') -> 'error' ->> 'message',
  'invalid_phone', 'send_sms: the phone_change spelling is checked too');
select is(private.hook_send_sms('{"user":{"phone":"923001234567","new_phone":"924212345678"},"sms":{"otp":"1"}}') -> 'error' ->> 'message',
  'invalid_phone', 'send_sms: a phone change to a Pakistani landline is refused');
select is(private.hook_send_sms('{"user":{"phone":"923001234567","new_phone":"923451234567"},"sms":{"otp":"1"}}'), '{}'::jsonb,
  'send_sms: a phone change to another Pakistani mobile is sent');
select is(private.hook_send_sms('{"user":{"phone":"","new_phone":"971501234567"},"sms":{"otp":"1"}}') -> 'error' ->> 'message',
  'invalid_phone', 'send_sms: adding a first phone from a country that is not enabled is refused');
select is(private.hook_send_sms('{"user":{},"sms":{"otp":"1"}}') -> 'error' ->> 'message',
  'invalid_phone', 'send_sms: no phone at all is refused');

select * from finish();
rollback;
