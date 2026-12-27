-- Phase 2.6 (20261231100000): accounts that never finished sign-up go after 30 days, and nobody else does.
begin;
select plan(60);

-- Only this file's accounts count, whatever the seed and earlier runs left behind.
delete from auth.audit_log_entries; delete from private.signup_email_invites; delete from private.unfinished_account_failures;
update public.profiles set gender = 'male' where gender is null;

-- An account as Auth makes it, p_age old, that never got to the form unless a test says so.
create function pg_temp.account(p_key text, p_age interval default '31 days', p_phone text default null, p_confirmed boolean default true)
returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, phone, phone_confirmed_at, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated',
          case when p_phone is null then p_key || '@x.pk' end, p_phone, case when p_phone is not null then now() - p_age end,
          jsonb_build_object('test_key', p_key), '{}', now() - p_age, now());
  if p_phone is null and p_confirmed then
    update auth.users set email_confirmed_at = now() - p_age, last_sign_in_at = now() - p_age where id = v;
  end if;
  return v;
end $$;
create function pg_temp.left_over() returns text language sql as $$
  select coalesce(string_agg(u.raw_user_meta_data ->> 'test_key', ' ' order by u.raw_user_meta_data ->> 'test_key'), '')
    from auth.users u where u.raw_user_meta_data ->> 'test_key' like 'uf\_%' $$;
create function pg_temp.due(p_key text) returns boolean language sql as $$ select private.account_is_unfinished(tests.user_id(p_key)) $$;
create function pg_temp.auth_row(p_actor uuid, p_about uuid, p_text text) returns void language sql as $$
  insert into auth.audit_log_entries (instance_id, id, payload, created_at)
  values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),
          json_build_object('actor_id', p_actor, 'actor_username', p_text, 'traits', json_build_object('user_id', p_about)), now()) $$;

-- ======================================== access ===============================================
select is_empty($$ select r || ' ' || p.oid::regprocedure from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
  where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')
    and p.proname in ('account_is_unfinished', 'cleanup_unfinished_accounts', 'forget_account_traces', 'health_problems') $$, 'no API role can run the functions');
select ok((select relrowsecurity from pg_class where oid = 'private.unfinished_account_failures'::regclass), 'RLS is on for the list of failures');
select is_empty($$ select r from unnest(array['anon', 'authenticated', 'service_role']) r
  where has_table_privilege(r, 'private.unfinished_account_failures', 'select, insert, update, delete') $$, 'and no API role reads or writes it');
select tests.create_user('ufx_user', 'female');
select tests.authenticate_as('ufx_user');
select throws_ok($$ select private.cleanup_unfinished_accounts() $$, '42501', null, 'a signed-in person can''t start it');
select tests.clear_authentication();
set local role anon;
select throws_ok($$ select private.cleanup_unfinished_accounts() $$, '42501', null, 'nor anybody signed out');
reset role;
select is((select schedule from cron.job where jobname = 'mahol-unfinished-accounts' and active), '37 1 * * *', 'it runs once a day');
select throws_ok($$ select private.cleanup_unfinished_accounts(now(), $$ || x || ')', '22023', 'invalid_input', 'limit refused: ' || x) -- x3
  from unnest(array['0', '501', 'null']) x;

-- ======================================== age and sign-in ======================================
select pg_temp.account('uf_29', '29 days'), pg_temp.account('uf_31'), pg_temp.account('uf_31_phone', '31 days', '923990000011');
select pg_temp.account('uf_signed_in'), pg_temp.account('uf_code'), pg_temp.account('uf_session'), pg_temp.account('uf_session_old');
update auth.users set last_sign_in_at = now() - interval '29 days' where id = tests.user_id('uf_signed_in');
update auth.users set recovery_sent_at = now() - interval '1 hour' where id = tests.user_id('uf_code');
insert into auth.sessions (id, user_id, created_at, updated_at, refreshed_at) values
  (gen_random_uuid(), tests.user_id('uf_session'), now() - interval '31 days', now() - interval '31 days', (now() - interval '2 days') at time zone 'utc'),
  (gen_random_uuid(), tests.user_id('uf_session_old'), now() - interval '31 days', now() - interval '31 days', null);
select is(private.cleanup_unfinished_accounts(), 3, 'three of them are due');
select is(pg_temp.left_over(), 'uf_29 uf_code uf_session uf_signed_in', '31 days: goes. 29 days, a recent sign-in, code or open session: stays');
select is(private.cleanup_unfinished_accounts(now() + interval '2 days'), 2, 'two days later the next are due');
select is(private.cleanup_unfinished_accounts(now() + interval '31 days'), 2, 'and a month later the rest');

-- ======================================== who finished =========================================
select pg_temp.account('uf_finished', '1 day');
select tests.authenticate_as('uf_finished');
select lives_ok($$ select public.complete_onboarding('Sana', 'K', 'female', true, (select id from public.cities where slug = 'lahore'),
  array(select i.id from public.interests i join public.categories c on c.id = i.category_id and c.is_live order by i.id limit 3), 'en',
  (select version from public.get_legal_version())) $$, 'somebody finishes the form');
select lives_ok($$ update public.profiles set first_name = null, last_initial = null, is_18_confirmed = false, city_id = null where id = auth.uid() $$,
  'and empties what can be emptied: the app shows the form again');
select throws_ok($$ update public.profiles set gender = null where id = auth.uid() $$, '42501', 'gender_locked', 'the gender can''t be');
select tests.clear_authentication();
update auth.users set created_at = now() - interval '400 days', last_sign_in_at = now() - interval '400 days' where id = tests.user_id('uf_finished');
select ok(not pg_temp.due('uf_finished'), 'finished once: stays');
update public.profiles set gender = null where id = tests.user_id('uf_finished');
select ok(not pg_temp.due('uf_finished'), 'also if an admin removed the gender');

-- ======================================== who is never deleted =================================
select pg_temp.account('uf_' || k) from unnest(array['moderator', 'ambassador', 'admin', 'suspended', 'banned', 'auth_ban', 'seed', 'host', 'member', 'writer', 'reporter', 'reported', 'evidence', 'id_check', 'plain']) k;
select pg_temp.account('uf_test_no', '31 days', '923000000091'), pg_temp.account('uf_seed_no', '31 days', '923000000041');
update public.profiles set role = 'moderator' where id = tests.user_id('uf_moderator');
update public.profiles set role = 'ambassador' where id = tests.user_id('uf_ambassador');
update public.profiles set role = 'admin' where id = tests.user_id('uf_admin');
update public.profiles set status = 'suspended' where id = tests.user_id('uf_suspended');
update public.profiles set status = 'banned' where id = tests.user_id('uf_banned');
update auth.users set banned_until = now() + interval '1 year' where id = tests.user_id('uf_auth_ban');
update auth.users set raw_user_meta_data = raw_user_meta_data || '{"seed": true}' where id = tests.user_id('uf_seed');
select tests.create_plan('UF plan', 'ufx_user', 'family');
select tests.create_plan('UF own plan', 'uf_host', 'family', 10, 'approval', 'draft');
select tests.add_member('UF plan', 'uf_member', 'requested');
insert into public.messages (plan_id, sender_id, body) values (tests.plan_id('UF plan'), tests.user_id('uf_writer'), 'hello');
insert into public.reports (reporter_id, target_type, target_id, reason) values
  (tests.user_id('uf_reporter'), 'user', tests.user_id('ufx_user'), 'spam'),
  (tests.user_id('ufx_user'), 'user', tests.user_id('uf_reported'), 'spam');
insert into private.moderation_evidence (target_type, target_id, offender_id) values ('message', gen_random_uuid(), tests.user_id('uf_evidence'));
insert into public.host_verifications (user_id, cnic_front_path, cnic_back_path, selfie_path) select id, id || '/abcdefgh-front.jpg', id || '/abcdefgh-back.jpg', id || '/abcdefgh-selfie.jpg' from (select tests.user_id('uf_id_check') as id) x;
select ok(not pg_temp.due('uf_' || k), 'stays: ' || k) -- x16
  from unnest(array['moderator', 'ambassador', 'admin', 'suspended', 'banned', 'auth_ban', 'seed', 'test_no', 'seed_no', 'host', 'member', 'writer', 'reporter', 'reported', 'evidence', 'id_check']) k;
select is(private.cleanup_unfinished_accounts(), 1, 'of all these the job takes one');
select is(tests.user_id('uf_plain'), null, 'the one with nothing to keep it');

-- ======================================== traces ===============================================
select private.add_email_invite(x) from unnest(array['uf_trace@x.pk', 'uf_never@x.pk', 'other@x.pk']) x;
insert into public.signup_invites (phone) values ('+923990000012');
create temp table ids on commit drop as
  select 'trace' as k, pg_temp.account('uf_trace') as id union all select 'phone', pg_temp.account('uf_phone', '31 days', '923990000012')
  union all select 'never', pg_temp.account('uf_never', '31 days', null, false);
select pg_temp.auth_row(id, null, k), pg_temp.auth_row('00000000-0000-0000-0000-000000000000', id, k) from ids;
select pg_temp.auth_row(tests.user_id('ufx_user'), null, 'other');
select is(private.cleanup_unfinished_accounts(), 3, 'an e-mail, a phone and a never confirmed account go');
select results_eq($$ select email from private.signup_email_invites union all select phone from public.signup_invites where phone = '+923990000012' order by 1 $$,
  $$ values ('other@x.pk'), ('uf_never@x.pk') $$, 'with their invites; not the invite of an address nobody proved');
select is((select string_agg(payload ->> 'actor_username', ' ') from auth.audit_log_entries), 'other', 'and their rows in Auth''s log, nobody else''s');
select is((select count(*)::int from private.deleted_accounts d join ids on ids.id = d.user_id), 3, 'all are in the list a restore needs');
select is(coalesce(current_setting('mahol.auth_log_at_the_end', true), ''), '', 'the setting ends with the function');

-- Deleted one at a time: a confirmed account's rows go at once, a never confirmed one's with the daily job.
create temp table ids2 on commit drop as select 'one' as k, pg_temp.account('uf_one') as id union all select 'two', pg_temp.account('uf_two', '31 days', null, false);
select pg_temp.auth_row(id, null, k) from ids2;
delete from auth.users where id in (select id from ids2);
select is((select string_agg(payload ->> 'actor_username', ' ' order by payload ->> 'actor_username') from auth.audit_log_entries), 'other two', 'one deletion: a confirmed account''s rows go at once');
select is(private.cleanup_auth_log(), 1, 'the rest with the daily job');

-- ======================================== limit, failures, health ==============================
select pg_temp.account('uf_b1', '50 days'), pg_temp.account('uf_b2', '40 days'), pg_temp.account('uf_b3', '35 days');
create function pg_temp.refuse() returns trigger language plpgsql as $$ begin raise exception 'no' using errcode = 'P0001'; end $$;
create trigger zz_refuse before delete on auth.users for each row when (old.raw_user_meta_data ->> 'test_key' = 'uf_b1') execute function pg_temp.refuse();
select is(private.cleanup_unfinished_accounts(now(), 1), 0, 'the oldest can''t be deleted');
select results_eq($$ select user_id, tries, error_code from private.unfinished_account_failures $$, $$ values (tests.user_id('uf_b1'), 1, 'P0001') $$, 'it is written down');
select ok(not 'unfinished_accounts' = any (private.health_problems()), 'once: no alert');
select is(private.cleanup_unfinished_accounts(now(), 1), 1, 'the next run takes another one, and only as many as the limit');
select ok(tests.user_id('uf_b2') is null and tests.user_id('uf_b3') is not null, 'the oldest first');
select is(private.cleanup_unfinished_accounts(), 1, 'one that fails doesn''t stop the others');
select ok('unfinished_accounts' = any (private.health_problems()), 'failed twice: the health job says so');

-- Somebody else deletes the account while the job writes the failure down: the foreign key refuses the row.
select pg_temp.account('uf_b4');
create function pg_temp.gone() returns trigger language plpgsql as $$ begin raise exception 'gone' using errcode = '23503'; end $$;
create trigger zz_gone before insert on private.unfinished_account_failures for each row execute function pg_temp.gone();
select is(private.cleanup_unfinished_accounts(), 1, 'a failure that can''t be written down doesn''t undo the run');
select is(tests.user_id('uf_b4'), null, 'the other account is deleted');
drop trigger zz_gone on private.unfinished_account_failures;

-- After a restore.
select pg_temp.account('uf_b5');
update public.app_settings set unfinished_accounts_paused_until = now() + interval '30 days';
select is(private.cleanup_unfinished_accounts(), 0, 'paused: nothing is deleted');
select ok(tests.user_id('uf_b5') is not null, 'paused: the account stays');
select tests.authenticate_as('ufx_user');
select throws_ok($$ update public.app_settings set unfinished_accounts_paused_until = null $$, '42501', null, 'paused: an ordinary user can''t change it');
select tests.clear_authentication();
update auth.users set last_sign_in_at = now() where id = tests.user_id('uf_b1');
select is(private.cleanup_unfinished_accounts(now() + interval '29 days'), 0, 'paused: 29 days');
select is(private.cleanup_unfinished_accounts(now() + interval '30 days'), 1, 'and it goes on by itself after 30');
update public.app_settings set unfinished_accounts_paused_until = null;

update auth.users set last_sign_in_at = now() where id = tests.user_id('uf_b1');
select is(private.cleanup_unfinished_accounts(), 0, 'they sign in again: nothing to do');
select ok(not 'unfinished_accounts' = any (private.health_problems()), 'and the alert ends');
select ok('cron_late:mahol-unfinished-accounts' = any (private.health_problems(now() + interval '3 days')), 'a job that doesn''t run is reported');

select * from finish();
rollback;
