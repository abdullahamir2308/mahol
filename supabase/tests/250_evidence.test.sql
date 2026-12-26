-- Phase 2.5 G1 part B (20261226110000, 20261226110100): evidence kept when reported content is
-- anonymised or deleted, admin_view_evidence, "ban" on a deleted account, and the purge job.
-- The real auth.admin.deleteUser is covered by packages/db/test/integration/evidence.test.ts.
begin;
select plan(55);
update public.app_settings set rate_limits = '{}'::jsonb;
delete from public.reports;
delete from private.moderation_evidence;

select tests.create_user('ev_host', 'male');
select tests.create_user('ev_sender', 'male');
select tests.create_user('ev_other', 'male');
select tests.create_user('ev_mod', 'male', 'moderator');
select tests.create_user('ev_mod2', 'male', 'moderator');
select tests.create_user('ev_admin', 'male', 'admin');
delete from auth.users where phone in ('923000000091', '923000000092', '923000000093');
update auth.users set phone = '923000000091' where id = tests.user_id('ev_sender');
update auth.users set phone = '923000000092' where id = tests.user_id('ev_host');
update auth.users set phone = '923000000093' where id = tests.user_id('ev_mod2');
select tests.create_plan('EV plan', 'ev_host', 'family');
select tests.create_plan('EV quiet', 'ev_other', 'family');
update public.plans set description = 'EV description' where title = 'EV plan';
select tests.add_member('EV plan', 'ev_sender', 'approved');
select tests.add_member('EV plan', 'ev_other', 'approved');
select tests.add_member('EV plan', 'ev_mod2', 'approved');
select tests.add_member('EV quiet', 'ev_sender', 'approved');
create temp table ids (label text primary key, id uuid not null default gen_random_uuid());
insert into ids (label) values ('m_reported'), ('m_plain'), ('m_closed'), ('m_other'), ('m_quiet'), ('m_staff');
grant select on ids to authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select id from ids where label = p $$;
insert into public.messages (id, plan_id, sender_id, body) values
  (pg_temp.id('m_reported'), tests.plan_id('EV plan'), tests.user_id('ev_sender'), 'ev reported text'),
  (pg_temp.id('m_plain'), tests.plan_id('EV plan'), tests.user_id('ev_sender'), 'ev not reported'),
  (pg_temp.id('m_closed'), tests.plan_id('EV plan'), tests.user_id('ev_sender'), 'ev closed report'),
  (pg_temp.id('m_other'), tests.plan_id('EV plan'), tests.user_id('ev_other'), 'ev other text'),
  (pg_temp.id('m_quiet'), tests.plan_id('EV quiet'), tests.user_id('ev_sender'), 'ev quiet text'),
  (pg_temp.id('m_staff'), tests.plan_id('EV plan'), tests.user_id('ev_mod2'), 'ev staff text');
insert into public.reports (reporter_id, target_type, target_id, reason) values
  (tests.user_id('ev_other'), 'message', pg_temp.id('m_reported'), 'harassment'),
  (tests.user_id('ev_sender'), 'message', pg_temp.id('m_other'), 'harassment'),
  (null, 'message', pg_temp.id('m_quiet'), 'keyword_filter'),
  (tests.user_id('ev_other'), 'message', pg_temp.id('m_staff'), 'harassment'),
  (tests.user_id('ev_other'), 'user', tests.user_id('ev_sender'), 'harassment'),
  (tests.user_id('ev_other'), 'plan', tests.plan_id('EV plan'), 'spam');
insert into public.reports (reporter_id, target_type, target_id, reason, status, handled_at, resolution_action)
values (tests.user_id('ev_other'), 'message', pg_temp.id('m_closed'), 'spam', 'dismissed', now(), 'dismiss');
insert into ids select 'u_sender', tests.user_id('ev_sender');
insert into ids select 'u_host', tests.user_id('ev_host');
insert into ids select 'p_plan', tests.plan_id('EV plan');
create temp table rep as select id, target_id from public.reports;
grant select on rep to authenticated;
create function pg_temp.report(p text) returns uuid language sql as $$ select r.id from rep r where r.target_id = pg_temp.id(p) $$;

-- ======================================== access ===============================================
select ok((select relrowsecurity from pg_class where oid = 'private.moderation_evidence'::regclass), 'RLS is on: moderation_evidence');
select ok(not has_table_privilege('anon', 'private.moderation_evidence', 'select')
          and not has_table_privilege('authenticated', 'private.moderation_evidence', 'select, insert, update, delete'),
  'moderation_evidence: no API access to the table');
select is_empty($$ select p.oid::regprocedure::text from pg_proc p
  where p.proname in ('keep_evidence', 'keep_user_evidence', 'keep_evidence_trigger', 'reports_lock_target', 'purge_evidence')
    and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')) $$,
  'evidence internals are not callable by API roles');
select is_empty($$ select p.oid::regprocedure::text from pg_proc p
  where p.proname in ('keep_evidence', 'keep_user_evidence', 'keep_evidence_trigger', 'reports_lock_target', 'purge_evidence', 'admin_view_evidence')
    and not (p.prosecdef and 'search_path=""' = any (p.proconfig)) $$, 'evidence functions: definer, empty search_path');
select ok(not has_function_privilege('anon', 'public.admin_view_evidence(uuid[])', 'execute'), 'admin_view_evidence: not for anon');

-- ======================================== sender deletes =======================================
select is((select count(*)::int from private.moderation_evidence), 0, 'nothing is copied while the content exists');
select tests.authenticate_as('ev_sender');
select lives_ok($$ select public.delete_my_account() $$, 'the reported sender deletes their account');
select tests.clear_authentication();
select is((select body from public.messages where id = pg_temp.id('m_reported')), '[deleted]', 'the message itself is anonymised');
select is((select message_body from private.moderation_evidence where target_id = pg_temp.id('m_reported')), 'ev reported text',
  'the reported text is kept');
select is((select first_name from private.moderation_evidence where target_id = pg_temp.id('m_reported')), 'Ev Sender', 'with the first name');
select is((select offender_phone_hash from private.moderation_evidence where target_id = pg_temp.id('m_reported')),
  private.phone_hash('923000000091'), 'and the hashed phone');
select is((select message_body from private.moderation_evidence where target_id = pg_temp.id('m_quiet')), 'ev quiet text',
  'a keyword-filter report counts as open');
select is((select count(*)::int from private.moderation_evidence where target_id in (pg_temp.id('m_plain'), pg_temp.id('m_closed'))), 0,
  'messages without an open report are not kept');
select is((select first_name from private.moderation_evidence where target_type = 'user' and target_id = pg_temp.id('u_sender')), 'Ev Sender',
  'a reported profile is kept on soft delete');
delete from auth.users where id = pg_temp.id('u_sender');
select is((select count(*)::int from public.profiles where id = pg_temp.id('u_sender')), 0, 'the auth user and profile are gone');
select is((select message_body from private.moderation_evidence where target_id = pg_temp.id('m_reported')), 'ev reported text',
  'the first copy stays when the auth user is deleted');
select ok(not exists (select 1 from private.moderation_evidence e where e::text ~ '3000000091'), 'the evidence holds no plain phone');

-- ======================================== host deletes (hard delete only) ======================
delete from auth.users where id = pg_temp.id('u_host');
select is((select count(*)::int from public.messages where plan_id = pg_temp.id('p_plan')), 0,
  'the host''s deletion removes the plan and everyone''s messages');
select is((select message_body from private.moderation_evidence where target_id = pg_temp.id('m_other')), 'ev other text',
  'another member''s reported message survives the host cascade');
select is((select offender_id from private.moderation_evidence where target_id = pg_temp.id('m_other')), tests.user_id('ev_other'),
  'the offender is the sender, not the host');
select is((select plan_title || '|' || plan_description || '|' || first_name from private.moderation_evidence where target_type = 'plan'),
  'EV plan|EV description|Ev Host', 'the reported plan is kept with title, description and host name');
select is((select offender_phone_hash from private.moderation_evidence where target_type = 'plan'), private.phone_hash('923000000092'),
  'with the host''s hashed phone');
delete from auth.users where phone = '923000000093';

-- ======================================== reading ==============================================
create temp table all_reports as select array_agg(id) as ids from rep;
grant select on all_reports to authenticated, anon;
select tests.authenticate_as_anon();
select throws_ok($$ select * from public.admin_view_evidence((select ids from all_reports)) $$, '42501', null, 'read: not anon');
select tests.authenticate_as('ev_other');
select throws_ok($$ select * from public.admin_view_evidence((select ids from all_reports)) $$, '42501', 'forbidden', 'read: not ordinary users');
select throws_ok($$ select * from private.moderation_evidence $$, '42501', null, 'read: not the table');
select tests.authenticate_as('ev_mod');
select throws_ok($$ select * from private.moderation_evidence $$, '42501', null, 'read: moderators have no table access either');
select throws_ok($$ select * from public.admin_view_evidence('{}') $$, '22023', 'invalid_input', 'read: ids are required');
select throws_ok($$ select * from public.admin_view_evidence(null) $$, '22023', 'invalid_input', 'read: null');
select is((select count(*)::int from public.admin_view_evidence((select ids from all_reports))), 6, 'read: a moderator sees every kept copy');
select is((select message_body || '|' || account_deleted || '|' || can_ban from public.admin_view_evidence(array[pg_temp.report('m_reported')])),
  'ev reported text|true|true', 'read: the text, that the account is deleted, and that it can be banned');
select is((select account_deleted from public.admin_view_evidence(array[pg_temp.report('m_other')])), false,
  'read: the sender''s account still exists after the host left');
select tests.clear_authentication();
select is((select count(*)::int from public.audit_log where action = 'evidence.view' and actor_id = tests.user_id('ev_mod')), 8,
  'read: one audit row per copy shown');
select ok(not exists (select 1 from public.audit_log where action = 'evidence.view' and metadata::text like '%ev reported%'),
  'read: the audit row does not repeat the content');

-- ======================================== acting on a deleted account ==========================
select tests.authenticate_as('ev_mod');
select throws_ok($$ select public.moderate_report(pg_temp.report('m_reported'), 'suspend') $$, 'P0002', 'user_not_found',
  'suspend: there is no account left to suspend');
select throws_ok($$ select public.moderate_report(pg_temp.report('m_staff'), 'ban') $$, '42501', 'forbidden',
  'ban: a moderator can''t ban a deleted staff account');
select is((public.moderate_report(pg_temp.report('m_reported'), 'ban', 'evidence')).status::text, 'actioned', 'ban: works on a deleted account');
select is((public.moderate_report(pg_temp.report('m_other'), 'ban')).status::text, 'actioned',
  'ban: works on a sender whose message went with the host''s plan');
select tests.authenticate_as('ev_admin');
select is((public.moderate_report(pg_temp.report('m_staff'), 'ban')).status::text, 'actioned', 'ban: an admin can ban a deleted staff account');
select tests.clear_authentication();
select is(private.hook_before_user_created('{"user":{"phone":"923000000091"}}') -> 'error' ->> 'message', 'sms_refused: no_allowance',
  'ban: the deleted person can''t sign up again');
select is((select reason from private.phone_blocks where phone_hash = private.phone_hash('923000000093')), 'banned', 'ban: the staff number is listed');
select is((select status::text from public.profiles where id = tests.user_id('ev_other')), 'banned', 'ban: the living account is banned');
select is((select metadata ->> 'offender_id' from public.audit_log where action = 'report.ban' and target_id = pg_temp.report('m_reported')),
  pg_temp.id('u_sender')::text, 'ban: audited with the old account id');

-- ======================================== purge ================================================
select is(private.purge_evidence(), 3, 'purge: copies whose reports are closed are deleted');
select is((select count(*)::int from private.moderation_evidence), 3, 'purge: copies with an open report stay');
select is(private.purge_evidence(now() + interval '29 days'), 0, 'purge: still kept on day 29');
select ok((select bool_and(expires_at = captured_at + interval '30 days') from private.moderation_evidence), 'evidence expires after 30 days');
select throws_ok($$ update private.moderation_evidence set expires_at = captured_at + interval '31 days' $$, '23514', null,
  'evidence can''t be extended past 30 days');
update private.moderation_evidence set captured_at = captured_at - interval '31 days', expires_at = expires_at - interval '31 days'
 where target_type = 'plan';
-- The snapshot made when the report was filed (290_review_fixes) is older still.
update private.report_snapshots set captured_at = captured_at - interval '31 days', expires_at = expires_at - interval '31 days';
select tests.authenticate_as('ev_mod');
select is((select count(*)::int from public.admin_view_evidence(array[pg_temp.report('p_plan')])), 0,
  'an expired copy is not readable, even before the job runs');
select throws_ok($$ select public.moderate_report(pg_temp.report('p_plan'), 'ban') $$, 'P0002', 'user_not_found', 'nor usable for a ban');
select tests.clear_authentication();
select is(private.purge_evidence(now() + interval '30 days'), 3, 'purge: gone at 30 days although the reports are open');
select is((select count(*)::int from private.moderation_evidence), 0, 'purge: nothing is left');
select ok((select count(*) from public.reports where status = 'open') >= 3, 'the reports themselves stay open');

-- A direct plan delete (no account involved) keeps evidence too.
insert into public.reports (reporter_id, target_type, target_id, reason) values (tests.user_id('ev_mod'), 'plan', tests.plan_id('EV quiet'), 'spam');
delete from public.plans where title = 'EV quiet';
select is((select plan_title from private.moderation_evidence), 'EV quiet', 'deleting a reported plan by itself keeps the copy');
-- System messages and unknown targets.
select lives_ok($$ select private.keep_evidence('message', gen_random_uuid()) $$, 'an unknown target is ignored');
select lives_ok($$ insert into public.reports (target_type, target_id, reason) values ('message', gen_random_uuid(), 'spam') $$,
  'a report on something already gone is still accepted from the server');

select * from finish();
rollback;
