-- Phase 2.6 R2 (20261226160100, ..160200): who may create an account with Google or e-mail, the limits on new
-- accounts, invites by e-mail, unconfirmed accounts, and identities that are added later.
begin;
select plan(109);
update public.app_settings set rate_limits = '{}'::jsonb, public_signup = false, hosts_need_checked_id = false;

-- Accounts as Supabase Auth makes them: user first, then the identity. Nothing here has a phone.
create function pg_temp.email_user(p_key text, p_email text, p_confirmed boolean default true) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated', p_email, case when p_confirmed then now() end,
          jsonb_build_object('test_key', p_key), '{"provider":"email","providers":["email"]}', now(), now());
  insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at)
  values (v, 'email', v::text, jsonb_build_object('sub', v, 'email', p_email, 'email_verified', p_confirmed), now(), now());
  if p_confirmed then
    update public.profiles set first_name = 'Test', last_initial = 'T', gender = 'male', is_18_confirmed = true, birth_year = 1995 where id = v;
  end if;
  return v;
end $$;
create function pg_temp.link_google(p_user uuid, p_sub text, p_email text, p_verified boolean default true) returns void language sql as $$
  insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at)
  values (p_user, 'google', p_sub, jsonb_build_object('sub', p_sub, 'email', p_email, 'email_verified', p_verified), now(), now()) $$;
create function pg_temp.google_user(p_key text, p_sub text, p_email text) returns uuid language plpgsql as $$
declare v uuid := pg_temp.email_user(p_key, p_email);
begin
  delete from auth.identities where user_id = v;
  perform pg_temp.link_google(v, p_sub, p_email);
  return v;
end $$;
-- The hook event for a Google account, and what the caller reads ('ok' or the message).
create function pg_temp.google_event(p_sub text, p_email text, p_verified boolean default true, p_ip text default '203.0.113.9') returns jsonb language sql as $$
  select jsonb_build_object('metadata', jsonb_build_object('ip_address', p_ip),
    'user', jsonb_build_object('email', lower(p_email), 'phone', '', 'identities', '[]'::jsonb,
      'app_metadata', '{"provider":"google","providers":["google"]}'::jsonb,
      'user_metadata', jsonb_build_object('sub', p_sub, 'email', p_email, 'email_verified', p_verified))) $$;
create function pg_temp.email_event(p_email text, p_data jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('metadata', '{"ip_address":"203.0.113.9"}'::jsonb,
    'user', jsonb_build_object('email', p_email, 'phone', '', 'identities', '[]'::jsonb,
      'app_metadata', '{"provider":"email","providers":["email"]}'::jsonb, 'user_metadata', p_data)) $$;
create function pg_temp.ask(p_event jsonb) returns text language plpgsql as $$
declare v jsonb := private.hook_before_user_created(p_event);
begin
  return case when v = '{}'::jsonb then 'ok' else (v -> 'error' ->> 'http_code') || ' ' || (v -> 'error' ->> 'message') end;
end $$;
create function pg_temp.reserve(p_email text, p_ip text default '203.0.113.9') returns text language sql as $$
  select public.reserve_email_signup(p_email, p_ip) ->> 'reason' $$;
create function pg_temp.blocked(p_kind text, p_value text) returns text language sql as $$
  select reason from private.phone_blocks where phone_hash = private.identity_hash(p_kind, p_value) and kind = p_kind $$;

delete from private.phone_blocks; delete from private.signup_attempts; delete from private.signup_email_invites;
select tests.create_user('sg_admin', 'male', 'admin');
select tests.create_user('sg_mod', 'male', 'moderator');
select tests.create_user('sg_user', 'female');

-- ======================================== access ===============================================
select ok((select relrowsecurity from pg_class where oid = ('private.' || t)::regclass), 'RLS is on: ' || t) -- x3
  from unnest(array['signup_email_invites', 'signup_attempts', 'disposable_email_domains']) t;
select ok(not has_table_privilege(r, 'private.' || t, 'select, insert, update, delete'), r || ' has no access to private.' || t) -- x9
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['signup_email_invites', 'signup_attempts', 'disposable_email_domains']) t;
select is_empty($$ select r || ' ' || p.oid::regprocedure from pg_proc p, unnest(array['anon', 'authenticated']) r
  where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')
    and p.proname in ('add_email_invite', 'email_hint', 'require_admin', 'connection_hash', 'signup_hash', 'take_signup_place', 'phone_signup_answer', 'hook_before_user_created',
      'account_is_unconfirmed', 'check_new_identity', 'auth_users_account_gate', 'auth_identities_gate', 'profiles_require_confirmed', 'cleanup_signups', 'email_is_disposable') $$,
  'no API role can run the helpers');
select ok(has_function_privilege('service_role', 'public.reserve_email_signup(text, text)', 'execute')
          and not has_function_privilege('authenticated', 'public.reserve_email_signup(text, text)', 'execute')
          and not has_function_privilege('anon', 'public.reserve_email_signup(text, text)', 'execute'), 'reserve_email_signup: service role only');
select ok(has_function_privilege('supabase_auth_admin', 'private.hook_before_user_created(jsonb)', 'execute'), 'the hook: Supabase Auth only');

-- ======================================== invites ==============================================
select tests.authenticate_as('sg_user');
select throws_ok($$ select * from public.admin_add_email_invites(array['a@example.pk']) $$, '42501', 'forbidden', 'invites: an ordinary user can''t add');
select throws_ok($$ select * from public.admin_list_email_invites() $$, '42501', 'forbidden', 'invites: nor list');
select tests.authenticate_as('sg_mod');
select throws_ok($$ select * from public.admin_add_email_invites(array['a@example.pk']) $$, '42501', 'forbidden', 'invites: nor a moderator');
select throws_ok($$ select public.admin_remove_email_invite(gen_random_uuid()) $$, '42501', 'forbidden', 'invites: nor remove');
select tests.authenticate_as('sg_admin');
select throws_ok($$ select * from public.admin_add_email_invites('{}') $$, '22023', 'invalid_input', 'invites: at least one');
select results_eq($$ select entry, result from public.admin_add_email_invites(array['Ali.Khan@gmail.com', 'alikhan+2@googlemail.com', 'nope', 'x@mailinator.com', 'x@sub.mailinator.com', 'sara@example.pk']) $$,
  $$ values (1, 'added'), (2, 'already_invited'), (3, 'invalid'), (4, 'not_accepted'), (5, 'not_accepted'), (6, 'added') $$, 'invites: an answer per entry');
select results_eq($$ select email_hint, joined from public.admin_list_email_invites() order by email_hint $$, $$ values ('a***n@gmail.com', false), ('s***a@example.pk', false) $$, 'invites: listed partly hidden');
select is((select count(*)::int from public.admin_list_email_invites('ALIKHAN@gmail.com')), 1, 'invites: found by the exact address');
select is((select count(*)::int from public.admin_list_email_invites('ali@gmail.com')), 0, 'invites: not by a part of it');
select is((select count(*)::int from (select l.* from (select * from public.admin_list_email_invites(null, 1)) a, public.admin_list_email_invites(null, 5, a.created_at, a.id) l) x), 1, 'invites: the next page');
select is(public.admin_remove_email_invite((select id from public.admin_list_email_invites('sara@example.pk'))), '{"removed": true}', 'invites: removed');
select is(public.admin_remove_email_invite(gen_random_uuid()), '{"removed": false}', 'invites: nothing to remove');
select tests.clear_authentication();
select ok((select count(*) from public.audit_log where action like 'email_invite.%') = 2
  and not exists (select 1 from public.audit_log where action like 'email_invite.%' and metadata::text ~ '@'), 'invites: audited without addresses');

-- ======================================== Google, sign-up closed ===============================
select is(pg_temp.ask(pg_temp.google_event('2001', 'alikhan@gmail.com')), 'ok', 'google: invited');
select is(pg_temp.ask(pg_temp.google_event('2002', 'stranger@gmail.com')), '403 signup_closed', 'google: not invited');
select is(pg_temp.ask(pg_temp.google_event('2001', 'alikhan@gmail.com', false)), '400 invalid_account', 'google: an address Google didn''t verify');
select is(pg_temp.ask(pg_temp.google_event('2001', 'alikhan@gmail.com') #- '{user,user_metadata,sub}'), '400 invalid_account', 'google: no account number');
select is(pg_temp.ask(jsonb_set(pg_temp.google_event('2001', 'alikhan@gmail.com'), '{user,email}', '"other@gmail.com"')), '400 invalid_account', 'google: the address isn''t the one in the token');
select is(pg_temp.ask(pg_temp.google_event('2003', 'x@mailinator.com')), '403 email_not_accepted', 'google: a throw-away address');
select is(pg_temp.ask('{"user":{"is_anonymous":true,"app_metadata":{"provider":"anonymous"}}}'), '400 signup_not_supported', 'anonymous accounts are refused');
select is(pg_temp.ask('{"user":{"email":"alikhan@gmail.com","app_metadata":{"provider":"apple"}}}'), '400 signup_not_supported', 'other providers are refused');
select is(pg_temp.ask('{}'), '400 invalid_phone', 'an empty event is refused');
select is(pg_temp.ask(jsonb_set(pg_temp.google_event('2001', 'alikhan@gmail.com'), '{user,phone}', '"923000000091"')), '400 signup_not_supported', 'an event with a phone and another provider is refused');

-- ======================================== e-mail ===============================================
select is(pg_temp.ask(pg_temp.email_event('alikhan@gmail.com')), '403 email_refused: no_allowance', 'e-mail: a direct call is refused, invited or not');
select is(pg_temp.ask(pg_temp.email_event('stranger@example.pk')), '403 email_refused: no_allowance', 'e-mail: with the same answer');
select is(pg_temp.reserve('stranger@example.pk'), 'signup_closed', 'reserve: not invited');
select is(public.reserve_email_signup('Ali.Khan+3@gmail.com', '203.0.113.9'), '{"allowed": true, "new_account": true, "reason": "ok"}', 'reserve: invited, any spelling');
select is(pg_temp.ask(pg_temp.email_event('alikhan@gmail.com')), '403 email_refused: no_allowance', 'the permit is for exactly that address');
select is(pg_temp.ask(pg_temp.email_event('ali.khan+3@gmail.com', '{"sub":"1","email_verified":true}')), 'ok', 'with the permit the account may be created');
select is(pg_temp.ask(pg_temp.email_event('ali.khan+3@gmail.com')), 'ok', 'this hook doesn''t use it up: the Send Email hook does (350_email_codes)');
select is(pg_temp.reserve('ali.khan+3@gmail.com'), 'ok', 'reserve: again within the hour');
update private.signup_attempts set permit_expires_at = clock_timestamp() - interval '1 second' where kind = 'email';
select is(pg_temp.ask(pg_temp.email_event('ali.khan+3@gmail.com')), '403 email_refused: no_allowance', 'an expired permit is worth nothing');
select is(pg_temp.reserve('nope') || ' ' || pg_temp.reserve(null) || ' ' || pg_temp.reserve('x@mailinator.com'), 'invalid_email invalid_email email_not_accepted', 'reserve: bad and throw-away addresses');
select pg_temp.email_user('sg_member', 'member@example.pk');
select is(public.reserve_email_signup('Member@example.pk', null), '{"allowed": true, "new_account": false, "reason": "existing_account"}', 'reserve: an existing account needs no invite and no place');

-- ======================================== a ban, and coming back ===============================
select private.add_email_invite('bad.person@gmail.com');
select pg_temp.google_user('sg_bad', '3001', 'bad.person@gmail.com');
update public.profiles set status = 'banned' where id = tests.user_id('sg_bad');
select is(pg_temp.reserve('bad.person@gmail.com'), 'existing_account', 'banned: can still sign in, to read why');
delete from auth.users where id = tests.user_id('sg_bad');
select is(pg_temp.ask(pg_temp.google_event('3001', 'bad.person@gmail.com')), '403 signup_closed', 'banned: the same Google account reads what a stranger reads');
select is(pg_temp.ask(pg_temp.google_event('3001', 'new.address@gmail.com')), '403 signup_closed', 'banned: the same Google account with another address');
select is(pg_temp.reserve('badperson+x@googlemail.com') || ' ' || pg_temp.reserve('bad.person@gmail.com'), 'blocked blocked', 'banned: by e-mail, also dotted or with "+"');
select is(pg_temp.ask(pg_temp.email_event('bad.person@gmail.com')), pg_temp.ask(pg_temp.email_event('stranger@example.pk')), 'banned: a direct e-mail call learns nothing');
update public.app_settings set public_signup = true;
select is(pg_temp.ask(pg_temp.google_event('3001', 'x1@gmail.com')) || ' ' || pg_temp.ask(pg_temp.google_event('3002', 'badperson@gmail.com')), '429 signup_limit 429 signup_limit', 'banned, sign-up open: "try later", by number or by address');
select is(pg_temp.ask(pg_temp.google_event('3003', 'stranger@gmail.com')), 'ok', 'sign-up open: a stranger may join');
select is(pg_temp.reserve('stranger2@example.pk'), 'ok', 'sign-up open: by e-mail too');
insert into private.phone_blocks (phone_hash, kind, reason) values (private.identity_hash('email', 'stranger2@example.pk'), 'email', 'banned');
select is(pg_temp.ask(pg_temp.email_event('stranger2@example.pk')), '403 email_refused: no_allowance', 'a ban between the permit and the hook counts');
insert into private.phone_blocks (phone_hash, kind, reason, expires_at) values (private.identity_hash('google', '3009'), 'google', 'suspended', now() - interval '1 second');
select is(pg_temp.ask(pg_temp.google_event('3009', 'back@gmail.com')), 'ok', 'an expired block no longer counts');

-- ======================================== limits ===============================================
delete from private.signup_attempts;
update public.app_settings set signups_per_hour = 5, email_signups_per_hour = 4, signups_per_connection_per_hour = 2;
select is(pg_temp.ask(pg_temp.google_event('4001', 'l1@gmail.com')) || pg_temp.reserve('l2@example.pk') || ' ' || pg_temp.ask(pg_temp.google_event('4003', 'l3@gmail.com')) || ' ' || pg_temp.reserve('l4@example.pk'),
  'okok 429 signup_limit connection_limit', 'per connection: Google and e-mail together');
select is(pg_temp.ask(pg_temp.google_event('4001', 'l1@gmail.com')) || pg_temp.reserve('l2@example.pk'), 'okok', 'trying again within the hour takes no new place');
select is(pg_temp.reserve('l2+a@example.pk'), 'connection_limit', 'but a "+" version of the address does');
select is(pg_temp.reserve('l5@example.pk', '2001:db8:1:2::1') || pg_temp.reserve('l6@example.pk', '2001:db8:1:2:ffff::9') || ' ' || pg_temp.reserve('l7@example.pk', '2001:db8:1:2::5'), 'okok connection_limit', 'IPv6: the first 64 bits are one connection');
select is(pg_temp.reserve('l8@example.pk', '::ffff:203.0.113.9'), 'connection_limit', 'an IPv4 address in IPv6 form is the same connection');
select is(pg_temp.reserve('l9@example.pk', null) || ' ' || pg_temp.reserve('l10@example.pk', '198.51.100.7'), 'ok signup_limit', 'in total: five');
select ok(not exists (select 1 from private.signup_attempts a where to_jsonb(a)::text ~ '203\.0|@|2001:db8'), 'nothing readable is stored');
delete from private.signup_attempts;
update public.app_settings set signups_per_connection_per_hour = 100, email_signups_per_hour = 2;
select is(pg_temp.reserve('m1@example.pk') || ' ' || pg_temp.reserve('m2@example.pk') || ' ' || pg_temp.reserve('m3@example.pk') || ' ' || pg_temp.reserve('m1@example.pk'), 'ok ok email_limit ok', 'e-mail accounts have a lower limit of their own');
select is((select string_agg(pg_temp.ask(pg_temp.google_event('45' || n, 'g' || n || '@gmail.com')), ' ' order by n) from generate_series(1, 4) n), 'ok ok ok 429 signup_limit', 'and leave the other places to Google');
update public.app_settings set signups_per_connection_per_hour = 2, email_signups_per_hour = 4;
update private.signup_attempts set created_at = clock_timestamp() - interval '61 minutes';
select is(pg_temp.reserve('l10@example.pk', '198.51.100.7'), 'ok', 'after an hour there is room again');
update public.app_settings set signups_per_hour = 0;
select is(pg_temp.reserve('l10@example.pk', '198.51.100.7') || ' ' || pg_temp.ask(pg_temp.google_event('4010', 'l11@gmail.com')), 'signup_limit 429 signup_limit', '0 stops new accounts');
select is(pg_temp.ask('{"user":{"phone":"923009998877"}}'), 'ok', 'phone accounts have their own limit and don''t count here');
select throws_ok($$ update public.app_settings set signups_per_hour = 5001 $$, '23514', null, 'setting: range of the total');
select throws_ok($$ update public.app_settings set signups_per_connection_per_hour = 0 $$, '23514', null, 'setting: range per connection');
select is((select column_default from information_schema.columns where table_schema = 'public' and table_name = 'app_settings' and column_name = 'email_signups_per_hour'), '40', 'setting: 40 of the 100 for e-mail by default');
select tests.authenticate_as('sg_mod');
select is(tests.rows_affected('update public.app_settings set signups_per_hour = 7'), 0, 'setting: not a moderator');
select tests.authenticate_as('sg_admin');
select is(tests.rows_affected('update public.app_settings set signups_per_hour = 7, signups_per_connection_per_hour = 3, email_signups_per_hour = 4'), 1, 'setting: an admin');
select tests.clear_authentication();
select is((select metadata -> 'new' from public.audit_log where action = 'app_settings.update' and actor_id = tests.user_id('sg_admin') order by created_at desc limit 1) @> '{"signups_per_hour": 7, "signups_per_connection_per_hour": 3, "email_signups_per_hour": 4}', true, 'setting: audited with the new values');

-- ======================================== the key is missing ===================================
update public.app_settings set signups_per_hour = 100;
create temp table old_key as select decrypted_secret as k from vault.decrypted_secrets where name = 'phone_hash_key';
delete from vault.secrets where name = 'phone_hash_key';
select is(pg_temp.ask(pg_temp.google_event('5001', 'k@gmail.com')) || ', ' || pg_temp.ask(pg_temp.email_event('k@example.pk')) || ', ' || pg_temp.reserve('k@example.pk'),
  '500 signup_check_unavailable, 500 signup_check_unavailable, unavailable', 'no key: no new accounts');
select throws_ok($$ select pg_temp.email_user('sg_nokey', 'nokey@example.pk') $$, 'P0001', 'signup_check_unavailable', 'no key: no confirmed address either');
do $$ begin perform vault.create_secret((select k from old_key), 'phone_hash_key', 'back'); end $$;

-- ======================================== unconfirmed addresses ================================
select pg_temp.email_user('sg_unconf', 'owner@example.pk', false);
select throws_ok($$ update public.profiles set gender = 'male', is_18_confirmed = true where id = tests.user_id('sg_unconf') $$, '42501', 'email_not_confirmed', 'unconfirmed: can''t get a profile');
select tests.authenticate_as('sg_unconf');
select throws_ok($$ update public.profiles set gender = 'male' where id = tests.user_id('sg_unconf') $$, '42501', 'email_not_confirmed', 'unconfirmed: nor by a direct update');
select throws_ok($$ select public.complete_onboarding('Ali', 'K', 'male', true, (select id from public.cities where slug = 'lahore'),
    array(select i.id from public.interests i join public.categories c on c.id = i.category_id and c.is_live limit 3), 'en') $$, '42501', 'email_not_confirmed', 'unconfirmed: nor through the sign-up form');
select tests.clear_authentication();
select is(public.reserve_email_signup('owner@example.pk', '192.0.2.1'), '{"allowed": true, "new_account": true, "reason": "ok"}', 'unconfirmed: the owner can still ask for a code');
select lives_ok($$ select pg_temp.link_google(tests.user_id('sg_unconf'), '6001', 'owner@example.pk') $$, 'unconfirmed: and Google can take the account over');
select lives_ok($$ update auth.users set email_confirmed_at = now() where id = tests.user_id('sg_unconf') $$, 'and confirm it');
select lives_ok($$ update public.profiles set gender = 'male', is_18_confirmed = true where id = tests.user_id('sg_unconf') $$, 'then the account works');

-- An account made before the ban, confirmed after it.
select pg_temp.email_user('sg_early', 'early.bird@gmail.com', false);
insert into private.phone_blocks (phone_hash, kind, reason) values (private.identity_hash('email', 'earlybird@gmail.com'), 'email', 'banned');
select throws_ok($$ update auth.users set email_confirmed_at = now() where id = tests.user_id('sg_early') $$, '42501', 'identity_not_accepted', 'a blocked address can''t be confirmed');

-- ======================================== identities added or changed later ====================
select throws_ok($$ select pg_temp.link_google(tests.user_id('sg_member'), '3001', 'fresh@gmail.com') $$, '42501', 'identity_not_accepted', 'link: a blocked Google account');
select throws_ok($$ select pg_temp.link_google(tests.user_id('sg_member'), '6002', 'bad.person@gmail.com') $$, '42501', 'identity_not_accepted', 'link: a Google account with a blocked address');
select throws_ok($$ insert into auth.identities (user_id, provider, provider_id, identity_data) values (tests.user_id('sg_member'), 'apple', 'a1', '{"sub":"a1"}') $$, '42501', 'identity_not_accepted', 'link: other providers');
select lives_ok($$ select pg_temp.link_google(tests.user_id('sg_member'), '6003', 'member@example.pk') $$, 'link: an ordinary Google account');
select lives_ok($$ update auth.identities set last_sign_in_at = now(), identity_data = identity_data || '{"name":"New"}' where provider_id = '6003' $$, 'a later sign-in with it');
select throws_ok($$ update auth.identities set identity_data = identity_data || '{"email":"badperson@gmail.com"}' where provider_id = '6003' $$, '42501', 'identity_not_accepted', 'Google''s address changed to a blocked one');
select throws_ok($$ update auth.users set email = 'badperson@gmail.com' where id = tests.user_id('sg_member') $$, '42501', 'identity_not_accepted', 'the address changed to a blocked one');
select throws_ok($$ update auth.users set email = 'a@mailinator.com' where id = tests.user_id('sg_member') $$, '42501', 'email_not_accepted', 'the address changed to a throw-away one');
select lives_ok($$ update auth.users set email_change = 'badperson@gmail.com' where id = tests.user_id('sg_member') $$, 'only asking for a change says nothing about the address');
select lives_ok($$ update auth.users set email = 'member2@example.pk' where id = tests.user_id('sg_member') $$, 'an ordinary change of address');
update public.profiles set status = 'suspended' where id = tests.user_id('sg_member');
select throws_ok($$ update auth.users set email = 'member3@example.pk' where id = tests.user_id('sg_member') $$, '42501', 'account_inactive', 'suspended: can''t swap the address');
select throws_ok($$ delete from auth.identities where provider_id = '6003' $$, '42501', 'account_inactive', 'suspended: can''t unlink Google');
update public.profiles set status = 'banned' where id = tests.user_id('sg_member');
select lives_ok($$ select pg_temp.link_google(tests.user_id('sg_member'), '6004', 'member2@example.pk') $$, 'banned: signing in with Google for the first time works, to read why');
select is(pg_temp.blocked('google', '6004'), 'banned', 'banned: and that Google account is listed too');
select lives_ok($$ delete from auth.users where id = tests.user_id('sg_member') $$, 'and the account can be deleted');

-- ======================================== passwords ============================================
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', 'pw@example.pk', '$2a$10$abcdefghijklmnopqrstuv', '{"test_key":"sg_pw"}');
select is((select encrypted_password from auth.users where email = 'pw@example.pk'), '', 'a password given at sign-up is not kept');
select throws_ok($$ update auth.users set encrypted_password = '$2a$10$abcdefghijklmnopqrstuv' where email = 'pw@example.pk' $$, '42501', 'passwords_not_supported', 'nor can one be set later');
select lives_ok($$ update auth.users set encrypted_password = '$2a$10$abcdefghijklmnopqrstuv', phone = '923000000091' where id = tests.user_id('sg_user') $$, 'phone accounts: as before');

-- ======================================== cleanup ==============================================
select pg_temp.email_user('sg_old', 'old@example.pk', false), pg_temp.email_user('sg_old2', 'old2@example.pk', false), pg_temp.email_user('sg_ok', 'ok@example.pk');
update auth.users set created_at = now() - interval '25 hours' where email in ('old@example.pk', 'old2@example.pk', 'ok@example.pk');
update auth.users set confirmation_sent_at = now() - interval '1 hour' where email = 'old2@example.pk';
update private.signup_attempts set created_at = now() - interval '25 hours' where kind = 'google';
select ok(private.cleanup_signups() >= 1, 'cleanup runs');
select results_eq($$ select email::text from auth.users where email in ('old@example.pk', 'old2@example.pk', 'ok@example.pk') order by 1 $$, $$ values ('ok@example.pk'), ('old2@example.pk') $$,
  'cleanup: an address that was never confirmed goes after a day, not one with a recent code, and no confirmed account');
select is((select count(*)::int from private.signup_attempts where kind = 'google'), 0, 'cleanup: attempts go after a day');
select ok(exists (select 1 from private.signup_attempts), 'cleanup: younger ones stay');

select * from finish();
rollback;
