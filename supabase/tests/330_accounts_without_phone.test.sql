-- Phase 2.6 R2 (20261226160300): functions that used to assume a phone, and the first admin.
begin;
select plan(38);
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

select tests.create_user('wp_mod', 'male', 'moderator');
select tests.create_user('wp_amb', 'male', 'ambassador');
select pg_temp.email_user('wp_host', 'host.one@gmail.com');
select pg_temp.google_user('wp_user', '7001', 'user.two@example.pk');
update public.profiles set is_verified_host = true, first_name = 'Nophone', city_id = (select id from public.cities where slug = 'lahore') where id = tests.user_id('wp_host');
select tests.create_user('wp_reporter', 'female');

-- ======================================== every function that mentions a phone =================
-- A new one must be added here, and tried with an account that has none.
select results_eq($$ select distinct (n.nspname || '.' || p.proname) collate "C" from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prosrc ~ '\mu\.phone|old\.phone|new\.phone|\.phone\M' order by 1 $$,
  $$ select x collate "C" from unnest(array[
    'private.account_identities', 'private.account_is_unconfirmed', 'private.account_is_unfinished', 'private.ban_deleted_account', 'private.cleanup_signups', 'private.forget_account_traces', 'private.health_problems', 'private.keep_evidence',
    'private.phone_signup_answer', 'private.signup_invites_check_country',
    'public.admin_search_users', 'public.ambassador_find_hosts', 'public.check_phone_signup_block', 'public.export_my_data']) x order by 1 $$,
  'the functions that read a phone are the ones tried below');

-- ======================================== search ===============================================
select tests.authenticate_as('wp_mod');
select results_eq($$ select id, phone_last4, email_hint from public.admin_search_users('Host.One+x@gmail.com') $$, $$ select tests.user_id('wp_host'), null::text, 'h***e@gmail.com' $$, 'search: by address, any spelling; shown partly hidden');
select is((select count(*)::int from public.admin_search_users('one@gmail.com')), 0, 'search: not by a part of the address');
select is((select phone_last4 is null and email_hint = 'u***o@example.pk' from public.admin_search_users(p_ids => array[tests.user_id('wp_user')])), true, 'search: by id, without a phone');
select ok((select count(*) from public.admin_search_users('Nophone')) >= 1, 'search: by name still works');
select throws_ok($$ select * from public.admin_search_users(repeat('x', 61)) $$, '22023', 'invalid_input', 'search: the length limit for names stays');
select tests.authenticate_as('wp_reporter');
select throws_ok($$ select * from public.admin_search_users('host.one@gmail.com') $$, '42501', 'forbidden', 'search: moderators and admins only');
select throws_ok($$ select * from public.ambassador_find_hosts(p_emails => array['host.one@gmail.com']) $$, '42501', 'forbidden', 'hosts: ambassadors and admins only');
select tests.authenticate_as('wp_amb');
select results_eq($$ select id, matched_email, matched_phone, phone_last4, email_hint from public.ambassador_find_hosts(p_emails => array['HOST.one@gmail.com', 'nobody@example.pk', 'junk']) $$,
  $$ select tests.user_id('wp_host'), 'host.one@gmail.com', null::text, null::text, 'h***e@gmail.com' $$, 'hosts: by address');
select is((select count(*)::int from public.ambassador_find_hosts(p_emails => array['user.two@example.pk'])), 0, 'hosts: only checked hosts');
select is((select count(*)::int from public.ambassador_find_hosts(p_emails => array['junk'])), 0, 'hosts: no valid address finds nobody, not everybody');
select is((select matched_email is null and matched_phone is null from public.ambassador_find_hosts('Nophone')), true, 'hosts: by name, nothing matched is echoed');
select throws_ok($$ select * from public.ambassador_find_hosts(p_emails => array_fill('a@b.pk'::text, array[201])) $$, '22023', 'invalid_input', 'hosts: at most 200');
select lives_ok($$ select public.create_plan_for_host(tests.user_id('wp_host'), (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
  'Football for all', now() + interval '3 days', 'family', 8, p_area_name => 'Gulberg', p_meeting_point_text => 'Gate 1') $$, 'a plan for a host without a phone');
select tests.clear_authentication();
select is((select sum(hits)::int from private.rate_limits where key = 'host_lookup:' || tests.user_id('wp_amb')), 3, 'hosts: each address counts as a lookup');

-- ======================================== export, status, deletion =============================
select tests.authenticate_as('wp_user');
select is((select (e -> 'profile' ->> 'email') || ' ' || (e -> 'profile' -> 'phone')::text || ' ' || (e -> 'profile' -> 'sign_in_methods' -> 0 ->> 'provider') from public.export_my_data() e),
  'user.two@example.pk null google', 'export: address and way to sign in');
select is(public.get_my_account_status() ->> 'status', 'active', 'status');
select tests.clear_authentication();
select is(public.check_phone_signup_block('923000000099'), '{"blocked": false}', 'check_phone_signup_block');
select throws_ok($$ insert into public.signup_invites (phone) values ('user.two@example.pk') $$, '23514', null, 'phone invites take phones only');

-- Moderation: warn, hide, ban, reinstate, and evidence.
create temp table wp as select null::uuid as r1, null::uuid as r2; grant select on wp to authenticated;
with a as (insert into public.reports (target_type, target_id, reason, reporter_id) values ('user', tests.user_id('wp_user'), 'harassment', tests.user_id('wp_reporter')) returning id)
update wp set r1 = (select id from a);
with a as (insert into public.reports (target_type, target_id, reason, reporter_id) values ('user', tests.user_id('wp_user'), 'spam', tests.user_id('wp_mod')) returning id)
update wp set r2 = (select id from a);
select tests.authenticate_as('wp_mod');
select lives_ok($$ select public.moderate_report((select r1 from wp), 'warn', null) $$, 'moderation: warn');
select tests.clear_authentication();
select is((select count(*)::int from public.notifications where user_id = tests.user_id('wp_user') and type = 'moderation_warning'), 1, 'moderation: the notice arrives without a phone');
select tests.authenticate_as('wp_mod');
select lives_ok($$ select public.set_user_status(tests.user_id('wp_user'), 'banned', 'x') $$, 'moderation: ban');
select lives_ok($$ select public.set_user_status(tests.user_id('wp_user'), 'active', 'x') $$, 'moderation: reinstate');
select tests.clear_authentication();
select ok(pg_temp.blocked('google', '7001') is null, 'moderation: reinstating frees the Google account');
select tests.authenticate_as('wp_user');
select lives_ok($$ select public.delete_my_account() $$, 'delete_my_account');
select tests.clear_authentication();
select lives_ok($$ delete from auth.users where id = tests.user_id('wp_user') $$, 'and the account itself');
select tests.authenticate_as('wp_mod');
select is((select can_ban from public.admin_view_evidence(array[(select r2 from wp)])), true, 'evidence: can be banned later');
select tests.clear_authentication();

-- ======================================== first admin ==========================================
select is_empty($$ select r from unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, 'private.make_first_admin(text)', 'execute') $$, 'first admin: no API role may run it');
select throws_ok($$ select private.make_first_admin('host.one@gmail.com') $$, 'P0001', 'admin_exists', 'first admin: refused while there is an admin (the seed''s)');
update public.profiles set role = 'user' where role = 'admin';
select throws_ok($$ select private.make_first_admin('nobody@example.pk') $$, 'P0002', 'user_not_found', 'first admin: the account must exist');
select pg_temp.email_user('wp_unconf', 'unconf@example.pk', false);
select throws_ok($$ select private.make_first_admin('unconf@example.pk') $$, 'P0002', 'user_not_found', 'first admin: with a confirmed address');
select pg_temp.email_user('wp_new', 'new@example.pk');
update public.profiles set gender = null where id = tests.user_id('wp_new');
select throws_ok($$ select private.make_first_admin('new@example.pk') $$, 'P0001', 'profile_incomplete', 'first admin: after the sign-up form');
update public.profiles set status = 'suspended' where id = tests.user_id('wp_host');
select throws_ok($$ select private.make_first_admin('host.one@gmail.com') $$, '42501', 'account_inactive', 'first admin: not a suspended account');
update public.profiles set status = 'active' where id = tests.user_id('wp_host');
select is(private.make_first_admin(' Host.One@gmail.com '), 'done: this account is now an admin', 'first admin: works once');
select is((select role::text from public.profiles where id = tests.user_id('wp_host')), 'admin', 'first admin: the role is set');
select results_eq($$ select actor_id, target_id, metadata from public.audit_log where action = 'user.first_admin' $$, $$ select null::uuid, tests.user_id('wp_host'), '{"from": "user", "to": "admin"}'::jsonb $$, 'first admin: audited without the address');
select throws_ok($$ select private.make_first_admin('new@example.pk') $$, 'P0001', 'admin_exists', 'first admin: not a second time');
select is((select count(*)::int from public.profiles where role = 'admin'), 1, 'first admin: exactly one');

select * from finish();
rollback;
