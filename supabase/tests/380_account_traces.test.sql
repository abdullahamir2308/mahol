-- Phase 2.6, review of the whole phase (20261230100000): what stays behind after an account is deleted, the period
-- of an invite, Auth's own log, the invite in the export and the new limits in the admin log.
begin;
select plan(37);
delete from private.signup_email_invites; delete from auth.audit_log_entries; delete from private.phone_blocks;
update public.app_settings set public_signup = false, signups_per_hour = 100, email_signups_per_hour = 50, signups_per_connection_per_hour = 100;
delete from private.signup_attempts;

create function pg_temp.join_by(p_key text, p_email text, p_provider text default 'email', p_confirmed boolean default true, p_phone text default null)
returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, phone, phone_confirmed_at, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated', p_email, p_phone, case when p_phone is not null then now() end,
          jsonb_build_object('test_key', p_key), jsonb_build_object('provider', p_provider), now(), now());
  insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at)
  values (v, p_provider, v::text, jsonb_build_object('sub', v, 'email', p_email, 'email_verified', p_confirmed), now(), now());
  if p_confirmed then
    update auth.users set email_confirmed_at = now() where id = v;
    update public.profiles set first_name = 'Test', last_initial = 'T', gender = 'male', is_18_confirmed = true, birth_year = 1995 where id = v;
  end if;
  return v;
end $$;
-- A row as Auth writes it: the person acting, or somebody acting on the person.
create function pg_temp.auth_row(p_actor uuid, p_about uuid, p_text text, p_age interval default '0') returns void language sql as $$
  insert into auth.audit_log_entries (instance_id, id, payload, created_at)
  values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),
          json_build_object('action', 'x', 'actor_id', p_actor, 'actor_username', p_text, 'traits', json_build_object('user_id', p_about, 'user_email', p_text)), now() - p_age) $$;
create function pg_temp.invites() returns text language sql as $$
  select coalesce(string_agg(email, ' ' order by email), '') from private.signup_email_invites $$;
select tests.create_user('tr_admin', 'male', 'admin');
select tests.create_user('tr_user', 'female');

-- ======================================== access ===============================================
select is_empty($$ select r || ' ' || p.oid::regprocedure from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
  where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')
    and p.proname in ('account_mailboxes', 'cleanup_invites', 'cleanup_auth_log', 'forget_account_traces') $$, 'no API role can run the helpers');
select ok(not has_function_privilege('anon', 'public.admin_list_email_invites(text, integer, timestamptz, uuid)', 'execute'), 'list: not for anon');
select tests.authenticate_as('tr_user');
select throws_ok($$ select * from public.admin_list_email_invites() $$, '42501', 'forbidden', 'list: not for ordinary users');
select tests.clear_authentication();
select is((select count(*)::int from cron.job where active and jobname in ('mahol-invite-cleanup', 'mahol-auth-log-cleanup')), 2, 'both jobs run daily');

-- ======================================== an invite goes with the account =======================
select private.add_email_invite(x) from unnest(array['mail@x.pk', 'goo.gle@gmail.com', 'owner@x.pk', 'other@x.pk']) x;
select pg_temp.join_by('tr_mail', 'mail@x.pk');
select pg_temp.join_by('tr_google', 'google+1@googlemail.com', 'google');
select pg_temp.join_by('tr_squat', 'owner@x.pk', 'email', false);
delete from auth.users where id = tests.user_id('tr_squat');
select is(pg_temp.invites(), 'goo.gle@gmail.com mail@x.pk other@x.pk owner@x.pk', 'an unconfirmed account takes nobody''s invite along');
delete from auth.users where id = tests.user_id('tr_mail');
select is(pg_temp.invites(), 'goo.gle@gmail.com other@x.pk owner@x.pk', 'e-mail account: its invite goes, others stay');
delete from auth.users where id = tests.user_id('tr_google');
select is(pg_temp.invites(), 'other@x.pk owner@x.pk', 'Google account: its invite goes, in another spelling too');
select is(public.reserve_email_signup('mail@x.pk', '203.0.113.9') ->> 'reason', 'signup_closed', 'coming back: needs a new invite');
select is(private.add_email_invite('mail@x.pk'), 'added', 'coming back: can be invited again');
select is(public.reserve_email_signup('mail@x.pk', '203.0.113.9') ->> 'reason', 'ok', 'coming back: and joins');

insert into public.signup_invites (phone) values ('+923990000001'), ('+923990000002');
select pg_temp.join_by('tr_phone', null, 'phone', false, '923990000001');
delete from auth.users where id = tests.user_id('tr_phone');
select results_eq($$ select phone from public.signup_invites where phone like '+92399000000_' $$, $$ values ('+923990000002') $$, 'phone account: its invite goes');

-- A ban doesn't need the invite or the address.
select private.add_email_invite('banned@x.pk');
select pg_temp.join_by('tr_banned', 'banned@x.pk');
update public.profiles set status = 'banned' where id = tests.user_id('tr_banned');
delete from auth.users where id = tests.user_id('tr_banned');
select is(pg_temp.invites(), 'mail@x.pk other@x.pk owner@x.pk', 'banned: the invite goes');
select ok(private.email_blocked('banned@x.pk'), 'banned: still on the list');
select private.add_email_invite('banned@x.pk');
select is(public.reserve_email_signup('banned@x.pk', '203.0.113.9') ->> 'reason', 'blocked', 'banned: a new invite doesn''t help');

-- As scripts/backup/replay.sh does it, on a restored database that holds the account and the invite again.
select private.add_email_invite('again@x.pk');
select pg_temp.join_by('tr_again', 'again@x.pk');
select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true), public.delete_my_account() from auth.users where id = tests.user_id('tr_again');
delete from auth.users where id = tests.user_id('tr_again');
select set_config('request.jwt.claims', '', true);
select is((select count(*)::int from private.signup_email_invites where email = 'again@x.pk'), 0, 'replay after a restore: the invite goes again');

-- ======================================== the period of an invite ==============================
delete from private.signup_email_invites;
select private.add_email_invite(x) from unnest(array['unused@x.pk', 'us.ed@gmail.com', 'half@x.pk']) x;
select pg_temp.join_by('tr_used', 'used+a@gmail.com');
select pg_temp.join_by('tr_half', 'half@x.pk', 'email', false);
select is((select count(*)::int from private.signup_email_invites where expires_at = now() + interval '90 days'), 3, 'period: 90 days');
select tests.authenticate_as('tr_admin');
select results_eq($$ select x, joined, expires_at is null from unnest(array['unused@x.pk', 'used@gmail.com', 'half@x.pk']) with ordinality u(x, n), public.admin_list_email_invites(x) order by n $$,
  $$ values ('unused@x.pk', false, false), ('used@gmail.com', true, true), ('half@x.pk', false, false) $$, 'period: the admin sees it while nobody joined');
select tests.clear_authentication();
select is(private.cleanup_invites(now() + interval '89 days'), 0, 'period: nothing before');
update private.signup_email_invites set expires_at = now() + interval '1 day' where email = 'unused@x.pk';
select is(private.add_email_invite('unused@x.pk'), 'already_invited', 'period: inviting again answers as before');
select is((select expires_at from private.signup_email_invites where email = 'unused@x.pk'), now() + interval '90 days', 'period: and starts anew');
select is(private.cleanup_invites(now() + interval '90 days'), 2, 'period: unused invites go, also when a code was asked for and never typed');
select is(pg_temp.invites(), 'us.ed@gmail.com', 'period: a used one stays with its account');

-- ======================================== Auth's own log =======================================
select pg_temp.join_by('tr_log', 'log@x.pk');
select pg_temp.auth_row(tests.user_id('tr_log'), null, 'log@x.pk'), pg_temp.auth_row('00000000-0000-0000-0000-000000000000', tests.user_id('tr_log'), 'log@x.pk'),
       pg_temp.auth_row(tests.user_id('tr_used'), null, 'used+a@gmail.com');
insert into auth.audit_log_entries (instance_id, id, payload, created_at) values
  ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), '{"action": "odd", "actor_id": "not-an-id", "traits": "text"}', now()),
  ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), null, now());
delete from auth.users where id = tests.user_id('tr_log');
select is((select count(*)::int from auth.audit_log_entries where payload::text like '%log@x.pk%'), 0, 'Auth''s log: the person''s rows go, by them and about them');
select is((select count(*)::int from auth.audit_log_entries), 3, 'Auth''s log: others stay, odd rows are no problem');
select pg_temp.auth_row(gen_random_uuid(), null, 'gone@x.pk'), pg_temp.auth_row('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'gone@x.pk'),
       pg_temp.auth_row('00000000-0000-0000-0000-000000000000', null, 'server'), pg_temp.auth_row(tests.user_id('tr_used'), null, 'old', '31 days'),
       pg_temp.auth_row(tests.user_id('tr_used'), null, 'young', '29 days');
select is(private.cleanup_auth_log(), 3, 'Auth''s log, daily: accounts that are gone, and rows older than 30 days');
select is((select string_agg(payload ->> 'actor_username', ' ' order by payload ->> 'actor_username') from auth.audit_log_entries), 'server used+a@gmail.com young', 'Auth''s log, daily: the rest stays');

-- Should Auth's table ever be closed to us: accounts can still be deleted, and the job fails, so it is reported.
select pg_temp.join_by('tr_closed', 'closed@x.pk');
grant usage, create on schema private to service_role;
alter function private.forget_account_traces() owner to service_role;
alter function private.cleanup_auth_log(timestamptz) owner to service_role;
grant select, delete on private.signup_email_invites, public.signup_invites to service_role;
grant execute on function private.account_mailboxes(uuid) to service_role;
select lives_ok($$ delete from auth.users where id = tests.user_id('tr_closed') $$, 'log closed to us: deleting still works');
select throws_ok($$ select private.cleanup_auth_log() $$, '42501', null, 'log closed to us: the job fails');

-- ======================================== the export ===========================================
insert into public.signup_invites (phone) values ('+923990000003');
select private.add_email_invite('someone.else@x.pk');
select pg_temp.join_by('tr_both', 'both@x.pk', 'email', true, '923990000003');
select private.add_email_invite('both@x.pk');
select tests.authenticate_as('tr_both');
select results_eq($$ select x ->> 'kind', x ->> 'value' from jsonb_array_elements(public.export_my_data() -> 'invites') x order by 1 $$,
  $$ values ('email', 'both@x.pk'), ('phone', '+923990000003') $$, 'export: your own invites');
select ok(public.export_my_data()::text not like '%someone.else%' and not (public.export_my_data() -> 'invites' -> 0) ? 'invited_by', 'export: nobody else''s, and not who invited you');
select tests.clear_authentication();
select tests.authenticate_as('tr_user');
select is(public.export_my_data() -> 'invites', '[]'::jsonb, 'export: empty without one');
select tests.clear_authentication();

-- ======================================== the admin log ========================================
select tests.authenticate_as('tr_admin');
update public.app_settings set email_sends_per_day = 77, email_sends_kept_for_members = 22, email_sends_per_month = 2222, sms_sends_per_hour = 11;
select tests.clear_authentication();
select is((select metadata -> 'new' ->> x from public.audit_log where actor_id = tests.user_id('tr_admin') and action = 'app_settings.update' order by created_at desc limit 1), y, 'admin log: ' || x) -- x4
  from (values ('email_sends_per_day', '77'), ('email_sends_kept_for_members', '22'), ('email_sends_per_month', '2222'), ('sms_sends_per_hour', '11')) v(x, y);
select is((select metadata -> 'changed' from public.audit_log where actor_id = tests.user_id('tr_admin') and action = 'app_settings.update' order by created_at desc limit 1),
  '["email_sends_kept_for_members", "email_sends_per_day", "email_sends_per_month", "sms_sends_per_hour"]'::jsonb, 'admin log: which ones changed');
select ok(not exists (select 1 from public.audit_log where metadata::text like '%@x.pk%'), 'admin log: no address');

select * from finish();
rollback;
