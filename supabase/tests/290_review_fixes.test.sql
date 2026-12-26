-- Phase 2.5 G5 review fixes (20261226150000 to 150300): what a reported plan or profile looked like, its
-- cover files, a kept hash from another key, the notices after a host is banned, and the ban-list check.
-- (The hook's answers are in 240, the legal drafts in 270. Concurrency is in test/integration.)
begin;
select plan(91);
update public.app_settings set rate_limits = '{}'::jsonb, public_signup = true;
delete from public.reports;
delete from private.moderation_evidence;
delete from auth.users where phone in ('923000000091', '923000000092', '923000000093');
delete from private.phone_blocks;
delete from private.storage_deletions where bucket_id = 'plan-covers';

select tests.create_user('rf_' || n, 'male') from unnest(array['host', 'member', 'friend', 'victim', 'person', 'wait']) n;
select tests.create_user('rf_mod', 'male', 'moderator');
select tests.create_user('rf_admin', 'male', 'admin');
select tests.create_plan('RF plan', 'rf_host', 'family');
select tests.create_plan('RF chat', 'rf_host', 'family');
create temp table pid as select tests.plan_id('RF plan') as plan, tests.plan_id('RF chat') as chat, tests.user_id('rf_person') as person;
grant select on pid to authenticated, anon;
update public.plans set description = 'v1 text', area_name = 'v1 area', cost_note = 'v1 cost',
       cover_path = (select plan from pid) || '/cover000001' where id = (select plan from pid);
update public.profiles set bio = 'bio v1' where id = (select person from pid);
insert into storage.objects (bucket_id, name)
select 'plan-covers', (select plan from pid) || '/' || n || '-' || w || '.webp'
  from unnest(array['cover000001', 'cover000002']) n, unnest(array['800', '1600']) w;

create temp table rep (label text primary key, id uuid);
grant select on rep to authenticated, anon;
create function pg_temp.report(p_label text, p_user text, p_type public.report_target, p_id uuid) returns uuid language plpgsql as $$
declare v uuid;
begin
  perform tests.authenticate_as(p_user);
  v := (public.report_content(p_type, p_id, 'spam')).id;
  perform tests.clear_authentication();
  insert into rep values (p_label, v);
  return v;
end $$;
create function pg_temp.rid(p text) returns uuid language sql as $$ select id from rep where label = p $$;
create function pg_temp.edit(p_set text) returns void language plpgsql as $$
begin
  perform tests.authenticate_as('rf_host');
  execute 'update public.plans set ' || p_set || ' where id = (select plan from pid)';
  perform tests.clear_authentication();
end $$;
create function pg_temp.seen(p_label text, p_cols text) returns text language plpgsql as $$
declare v text;
begin
  perform tests.authenticate_as('rf_mod');
  execute 'select concat_ws(''|'', ' || p_cols || ') from public.admin_view_evidence(array[$1])' into v using pg_temp.rid(p_label);
  perform tests.clear_authentication();
  return v;
end $$;

-- ======================================== access ===============================================
select ok((select relrowsecurity from pg_class where oid = 'private.report_snapshots'::regclass), 'RLS is on: report_snapshots');
select ok(not has_table_privilege(r, 'private.report_snapshots', 'select, insert, update, delete'), 'report_snapshots: no access for ' || r)
  from unnest(array['anon', 'authenticated']) r;
select is_empty($$ select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'private'::regnamespace
  and p.proname in ('snapshot_report', 'reports_snapshot', 'phone_key_fingerprint', 'phone_key_is_current', 'moderation_evidence_key',
    'purge_report_snapshots', 'phone_hash_blocked')
  and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute')) $$,
  'the new internals are not callable by API roles');
select is_empty($$ select p.oid::regprocedure::text from pg_proc p
  where p.proname in ('snapshot_report', 'reports_snapshot', 'phone_key_fingerprint', 'phone_key_is_current', 'moderation_evidence_key',
    'purge_report_snapshots', 'phone_hash_blocked', 'cover_is_reported', 'check_phone_signup_block', 'admin_view_evidence', 'ban_deleted_account',
    'enqueue_notification', 'publish_legal_version', 'hook_before_user_created')
    and not (p.prosecdef and 'search_path=""' = any (p.proconfig)) $$, 'all of them: definer, empty search_path');
select ok(not has_function_privilege('anon', 'public.admin_view_evidence(uuid[])', 'execute')
          and has_function_privilege('authenticated', 'public.admin_view_evidence(uuid[])', 'execute'), 'admin_view_evidence: the grants survived the re-creation');

-- ======================================== a host rewrites a reported plan ======================
select ok(pg_temp.report('first', 'rf_friend', 'plan', (select plan from pid)) is not null, 'a friend reports the harmless version');
select is(pg_temp.seen('first', 'plan_title, plan_description, changed_since_report'), 'RF plan|v1 text|f', 'the copy is there, unchanged so far');
select pg_temp.edit($$title = 'RF nasty', description = 'v2 nasty', area_name = 'v2 area', cost_note = 'v2 cost'$$);
select ok(pg_temp.report('second', 'rf_victim', 'plan', (select plan from pid)) is not null, 'someone else reports what it says now');
select pg_temp.edit(format($$title = 'RF nice', description = 'v3 nice', cover_path = %L$$, (select plan from pid) || '/cover000002'));
select is(pg_temp.seen('first', 'plan_title, plan_description, plan_area_name, plan_cost_note, plan_cover_path, changed_since_report, account_deleted, can_ban'),
  'RF plan|v1 text|v1 area|v1 cost|' || (select plan from pid) || '/cover000001|t|f|t', 'the first report shows what was there then, with its photo');
select is(pg_temp.seen('second', 'plan_title, plan_description, changed_since_report, first_name'), 'RF nasty|v2 nasty|t|Rf Host',
  'the second shows the version it was about: an earlier report can''t hide it');
select ok(pg_temp.seen('second', 'reported_at') is not null and pg_temp.seen('second', 'message_body') = '', 'with the time of the copy');
select is((select count(*)::int from private.moderation_evidence), 0, 'an edit by itself makes no deletion copy');
select ok((select bool_and(expires_at = captured_at + interval '30 days') from private.report_snapshots), 'kept for 30 days from the report');
select throws_ok($$ update private.report_snapshots set expires_at = captured_at + interval '31 days' $$, '23514', null, 'never longer');

-- Who reads it.
select tests.authenticate_as_anon();
select throws_ok($$ select * from public.admin_view_evidence(array[pg_temp.rid('first')]) $$, '42501', null, 'read: not anon');
select tests.authenticate_as('rf_host');
select throws_ok($$ select * from public.admin_view_evidence(array[pg_temp.rid('first')]) $$, '42501', 'forbidden', 'read: not the host');
select throws_ok($$ select * from private.report_snapshots $$, '42501', null, 'read: the host has no access to the table');
select tests.authenticate_as('rf_friend');
select throws_ok($$ select * from public.admin_view_evidence(array[pg_temp.rid('first')]) $$, '42501', 'forbidden', 'read: not the reporter');
select tests.authenticate_as('rf_mod');
select throws_ok($$ select * from private.report_snapshots $$, '42501', null, 'read: a moderator only through the function');
select tests.clear_authentication();
create temp table views as select count(*)::int as n from public.audit_log where action = 'evidence.view';
select tests.authenticate_as('rf_mod');
select is((select count(*)::int from public.admin_view_evidence(array(select id from rep))), 2, 'read: a moderator reads both');
select tests.clear_authentication();
select is((select count(*)::int from public.audit_log where action = 'evidence.view' and actor_id = tests.user_id('rf_mod')) - (select n from views), 2, 'read: one audit row for each');
select ok(not exists (select 1 from public.audit_log where action = 'evidence.view' and metadata::text ~ 'nasty|v1'), 'read: the content is not in the audit log');

-- ======================================== the photo's files ====================================
create function pg_temp.files(p text) returns int language sql security definer as $$
  select count(*)::int from storage.objects where bucket_id = 'plan-covers' and name like (select plan from pid) || '/' || p || '%' $$;
set local storage.allow_delete_query = 'true';
select tests.authenticate_as('rf_host');
select is(tests.rows_affected(format($$ delete from storage.objects where bucket_id = 'plan-covers' and name like %L $$, (select plan from pid) || '/cover000001%')), 0,
  'cover: the host can''t delete the reported photo');
select is(tests.rows_affected(format($$ update storage.objects set metadata = '{}' where bucket_id = 'plan-covers' and name like %L $$, (select plan from pid) || '/cover000001%')), 0,
  'cover: nor overwrite it');
select is(tests.rows_affected(format($$ update storage.objects set metadata = '{}' where bucket_id = 'plan-covers' and name like %L $$, (select plan from pid) || '/cover000002%')), 2,
  'cover: their other photo is theirs to replace');
select lives_ok(format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$, (select plan from pid) || '/cover000003-800.webp'),
  'cover: and they can still upload');
select is(tests.rows_affected(format($$ delete from storage.objects where bucket_id = 'plan-covers' and name like %L $$, (select plan from pid) || '/cover000003%')), 1,
  'cover: and delete one that was not reported');
select tests.clear_authentication();
select ok(private.cover_is_reported((select plan from pid) || '/cover000001-1600.webp') and not private.cover_is_reported((select plan from pid) || '/cover000001-800.jpg')
          and not private.cover_is_reported('nonsense'), 'cover: only the files of that photo');

-- ======================================== a person rewrites their profile ======================
select ok(pg_temp.report('user', 'rf_member', 'user', (select host_id from public.plans where id = (select plan from pid))) is not null, 'a host is reported');
insert into public.reports (reporter_id, target_type, target_id, reason) values (tests.user_id('rf_member'), 'user', (select person from pid), 'spam');
insert into rep select 'person', id from public.reports where target_id = (select person from pid);
select tests.authenticate_as('rf_person');
update public.profiles set bio = 'bio v2', first_name = 'Renamed' where id = (select person from pid);
select tests.clear_authentication();
select is(pg_temp.seen('person', 'first_name, profile_bio, changed_since_report, account_deleted'), 'Rf Person|bio v1|t|f', 'profile: name and bio as reported');
select is(pg_temp.seen('user', 'first_name, changed_since_report, coalesce(plan_title, ''-'')'), 'Rf Host|f|-', 'profile: unchanged is said too');

-- Messages can't be edited, so they need no snapshot.
insert into public.messages (id, plan_id, sender_id, body)
values ('00000000-0000-4000-8000-0000000000f1', (select chat from pid), tests.user_id('rf_host'), 'a message');
insert into public.reports (reporter_id, target_type, target_id, reason) values (tests.user_id('rf_member'), 'message', '00000000-0000-4000-8000-0000000000f1', 'spam');
select is((select count(*)::int from private.report_snapshots where target_type = 'message'), 0, 'message: no snapshot');
select throws_ok($$ update public.messages set body = 'rewritten' where id = '00000000-0000-4000-8000-0000000000f1' $$, '42501', 'protected_column',
  'message: nobody can edit one, not even the server');
select tests.authenticate_as('rf_host');
select throws_ok($$ update public.messages set body = 'rewritten' $$, '42501', null, 'message: nor its sender');
select tests.clear_authentication();

-- ======================================== edited, then the account goes ========================
select tests.authenticate_as('rf_person');
select public.delete_my_account();
select tests.clear_authentication();
select is(pg_temp.seen('person', 'first_name, profile_bio, changed_since_report, account_deleted'), 'Rf Person|bio v1|t|t', 'then the account is deleted: still the reported version');
delete from auth.users where id = (select person from pid);
select is(pg_temp.seen('person', 'first_name, profile_bio, account_deleted'), 'Rf Person|bio v1|t', 'also without the profile');
select ok((select e.first_name = 'Renamed' from private.moderation_evidence e where e.target_id = (select person from pid)), 'the deletion copy has the later name');
update auth.users set phone = '923000000091' where id = tests.user_id('rf_host');
create temp table host_id as select tests.user_id('rf_host') as id;
delete from auth.users where id = (select id from host_id);
select is(pg_temp.seen('second', 'plan_title, plan_description, first_name, changed_since_report, account_deleted, can_ban'),
  'RF nasty|v2 nasty|Rf Host|t|t|t', 'the host deletes the account and with it the plan: the reported version is still there, and they can be banned');
select ok(not exists (select 1 from private.report_snapshots s where s::text ~ '3000000091'), 'no snapshot holds a phone');

-- ======================================== a kept hash from another key =========================
create temp table old_key as select decrypted_secret as k from vault.decrypted_secrets where name = 'phone_hash_key';
select is((select count(distinct offender_phone_key)::int from private.moderation_evidence where offender_phone_hash is not null), 1, 'key: each copy remembers its key');
select ok((select bool_and(offender_phone_key = private.phone_key_fingerprint() and offender_phone_key ~ '^[0-9a-f]{16}$' and position(offender_phone_key in (select k from old_key)) = 0)
             from private.moderation_evidence where offender_phone_hash is not null), 'key: by a fingerprint, not a part of the key');
delete from vault.secrets where name = 'phone_hash_key';
select ok(private.phone_key_is_current('0123456789abcdef'), 'key: missing is not "another": it may be restored');
select private.ensure_phone_hash_key();
select is(pg_temp.seen('second', 'account_deleted, can_ban'), 't|f', 'key: after a new key the copy says there is nothing to ban');
select tests.authenticate_as('rf_mod');
select throws_ok($$ select public.moderate_report(pg_temp.rid('second'), 'ban') $$, 'P0001', 'phone_hash_outdated', 'key: and a ban is refused, not reported as done');
select tests.clear_authentication();
select is((select status::text from public.reports where id = pg_temp.rid('second')), 'open', 'key: the report stays open');
select is((select count(*)::int from private.phone_blocks), 0, 'key: no useless hash on the ban list');
select vault.update_secret((select id from vault.secrets where name = 'phone_hash_key'), (select k from old_key));
select tests.authenticate_as('rf_mod');
select is((public.moderate_report(pg_temp.rid('second'), 'ban')).status::text, 'actioned', 'key: with the right key the ban works');
select tests.clear_authentication();
select is((select count(*)::int from private.phone_blocks where phone_hash = private.phone_hash('923000000091') and reason = 'banned'), 1, 'key: and lists the number');

-- ======================================== the ban-list check ===================================
select throws_ok($$ select public.check_phone_signup_block('0300') $$, '22023', 'invalid_input', 'check: needs a full number');
select is(public.check_phone_signup_block('+923000000091'), '{"blocked": true}'::jsonb, 'check: a blocked number');
select is(public.check_phone_signup_block('923000000092'), '{"blocked": false}'::jsonb, 'check: any other number');
insert into private.phone_blocks (phone_hash, reason, expires_at) values (private.phone_hash('923000000092'), 'suspended', now() - interval '1 second');
select is(public.check_phone_signup_block('923000000092'), '{"blocked": false}'::jsonb, 'check: an expired block');
update auth.users set phone = '923000000093' where id = tests.user_id('rf_member');
update public.profiles set status = 'banned' where id = tests.user_id('rf_member');
select is(public.check_phone_signup_block('923000000093'), '{"blocked": false}'::jsonb, 'check: a banned person whose account exists may sign in');
update public.profiles set deleted_at = now() where id = tests.user_id('rf_member');
select is(public.check_phone_signup_block('923000000093'), '{"blocked": true}'::jsonb, 'check: not once it is deleted');
update public.profiles set deleted_at = null, status = 'active' where id = tests.user_id('rf_member');
select ok(not has_function_privilege('anon', 'public.check_phone_signup_block(text)', 'execute')
          and not has_function_privilege('authenticated', 'public.check_phone_signup_block(text)', 'execute')
          and has_function_privilege('service_role', 'public.check_phone_signup_block(text)', 'execute'), 'check: service role only');
select tests.authenticate_as('rf_admin');
select throws_ok($$ select public.check_phone_signup_block('923000000091') $$, '42501', null, 'check: not even an admin''s own session');
select tests.clear_authentication();
-- The hook: the whole answer of a blocked number equals another number's, in both states.
create function pg_temp.hook(p text) returns jsonb language sql as $$ select private.hook_before_user_created(jsonb_build_object('user', jsonb_build_object('phone', p))) $$;
select is(pg_temp.hook('923000000091'), '{"error": {"http_code": 403, "message": "sms_refused: no_allowance"}}'::jsonb, 'hook, sign-up open: the Send SMS hook''s refusal');
update public.app_settings set public_signup = false;
select is(pg_temp.hook('923000000091'), pg_temp.hook('923000000092'), 'hook, sign-up closed: the same answer as an unlisted number');
select is(pg_temp.hook('923000000091'), '{"error": {"http_code": 403, "message": "signup_closed"}}'::jsonb, 'hook, sign-up closed: which is signup_closed');
update public.app_settings set public_signup = true;
create temp table k2 as select decrypted_secret as k from vault.decrypted_secrets where name = 'phone_hash_key';
delete from vault.secrets where name = 'phone_hash_key';
select throws_ok($$ select public.check_phone_signup_block('923000000091') $$, 'P0001', 'phone_check_unavailable', 'check: no key is an error, not a "no"');
select vault.create_secret((select k from k2), 'phone_hash_key');

-- ======================================== purge ================================================
select is(private.purge_report_snapshots(), 1, 'purge: the copy of the closed report is deleted');
select is((select count(*)::int from private.report_snapshots where report_id = pg_temp.rid('first')), 1, 'purge: another report about the same plan keeps its own');
select is((select count(*)::int from private.storage_deletions where bucket_id = 'plan-covers'), 0, 'purge: its photo is still needed');
select is(private.purge_report_snapshots(now() + interval '29 days 22 hours'), 0, 'purge: kept until the last hours of day 30');
update public.reports set status = 'dismissed', handled_at = now(), resolution_action = 'dismiss' where id = pg_temp.rid('first');
select is(private.purge_report_snapshots(), 1, 'purge: then that one closes');
select is((select string_agg(split_part(object_name, '/', 2), ',' order by object_name) from private.storage_deletions where bucket_id = 'plan-covers' and done_at is null),
  'cover000001-1600.webp,cover000001-800.webp', 'purge: the kept photo is queued for deletion, and only that one');
select is((select count(*)::int from public.claim_storage_deletions('plan-covers', 10)), 2, 'purge: the function can claim it');
select ok((select count(*) from public.reports r join private.report_snapshots s on s.report_id = r.id where r.status = 'open') = 2, 'purge: two reports are still open');
select is(private.purge_report_snapshots(now() + interval '30 days'), 2, 'purge: at 30 days the copies go although the reports are open');
select is((select count(*)::int from private.report_snapshots), 0, 'purge: nothing is left');

-- A photo the plan still shows is not deleted with the copy.
select tests.create_plan('RF kept', 'rf_friend', 'family');
update public.plans set cover_path = id || '/cover000009.jpg' where title = 'RF kept';
insert into storage.objects (bucket_id, name) select 'plan-covers', id || '/cover000009-800.jpg' from public.plans where title = 'RF kept';
select pg_temp.report('kept', 'rf_victim', 'plan', tests.plan_id('RF kept'));
select ok(private.cover_is_reported(tests.plan_id('RF kept') || '/cover000009-800.jpg'), 'cover: JPEG names too');
update public.reports set status = 'dismissed', handled_at = now(), resolution_action = 'dismiss' where id = pg_temp.rid('kept');
select is(private.purge_report_snapshots(), 1, 'purge: the copy goes');
select is((select count(*)::int from private.storage_deletions where object_name like '%cover000009%'), 0, 'purge: the photo in use stays');

-- The same name again: a finished deletion is queued afresh, an unfinished one keeps its attempts.
update private.storage_deletions set done_at = now(), attempts = 3, last_attempt_at = now(), requested_at = now() - interval '9 days'
 where object_name like '%cover000001-800.webp';
update private.storage_deletions set done_at = null, attempts = 2, requested_at = now() - interval '9 days'
 where object_name like '%cover000001-1600.webp';
insert into private.report_snapshots select (jsonb_populate_record(null::private.report_snapshots, k.s)).* from (
  select jsonb_build_object('report_id', pg_temp.rid('kept'), 'target_type', 'plan', 'target_id', gen_random_uuid(), 'offender_id', gen_random_uuid(), 'captured_at', now(), 'expires_at', now() + interval '1 day',
    'plan_cover_path', regexp_replace(object_name, '-800.webp$', '')) as s
    from private.storage_deletions where object_name like '%cover000001-800.webp') k;
select is(private.purge_report_snapshots(), 1, 'purge again: the copy goes');
select is((select row(done_at, attempts, last_attempt_at, requested_at = now())::text from private.storage_deletions where object_name like '%cover000001-800.webp'),
  '(,0,,t)', 'purge again: a finished deletion of the same name starts over');
select is((select attempts || ':' || (requested_at < now())::text from private.storage_deletions where object_name like '%cover000001-1600.webp'),
  '2:true', 'purge again: an unfinished one is left as it was');
select ok((select count(*) = 1 from public.claim_storage_deletions('plan-covers', 10) c where c.object_name like '%cover000001-800.webp'),
  'purge again: the function can claim the file');

-- ======================================== notices after the host is banned =====================
lock table public.notifications in exclusive mode;
select tests.create_user('rf_bad', 'male');
select tests.create_plan('RF ' || n, 'rf_bad', 'family') from unnest(array['banned', 'susp', 'before']) n;
select tests.add_member('RF ' || p, u, s::public.member_status)
  from unnest(array['banned', 'susp', 'before']) p, (values ('rf_member', 'approved'), ('rf_wait', 'waitlisted'), ('rf_friend', 'approved')) m(u, s);
insert into public.messages (id, plan_id, sender_id, body)
values ('00000000-0000-4000-8000-0000000000f2', tests.plan_id('RF banned'), tests.user_id('rf_member'), 'to be hidden');
delete from public.notifications;
create function pg_temp.got(p_user text, p_type text) returns int language sql security definer as $$
  select count(*)::int from public.notifications where user_id = tests.user_id(p_user) and type = p_type $$;
create function pg_temp.hide(p_plan text) returns void language plpgsql as $$
declare v uuid;
begin
  insert into public.reports (reporter_id, target_type, target_id, reason) values (tests.user_id('rf_victim'), 'plan', tests.plan_id(p_plan), 'spam') returning id into v;
  perform tests.authenticate_as('rf_mod');
  perform public.moderate_report(v, 'hide_content', 'SECRET');
  perform tests.clear_authentication();
end $$;
create function pg_temp.set_status(p text, p_status public.account_status) returns void language plpgsql as $$
begin
  perform tests.authenticate_as('rf_mod');
  perform public.set_user_status(tests.user_id(p), p_status);
  perform tests.clear_authentication();
end $$;
-- Plan hidden, then the host banned.
select pg_temp.hide('RF before');
select pg_temp.set_status('rf_bad', 'banned');
select is(pg_temp.got('rf_member', 'plan_removed') + pg_temp.got('rf_wait', 'plan_removed'), 2, 'hidden, then banned: the members were told and still have the notice');
select is(pg_temp.got('rf_bad', 'moderation_plan_hidden'), 1, 'hidden, then banned: the host too');
-- The host banned, then the plan hidden.
delete from public.notifications;
select tests.authenticate_as('rf_mod');
select public.hide_message('00000000-0000-4000-8000-0000000000f2', true);
select tests.clear_authentication();
select is(pg_temp.got('rf_member', 'moderation_message_hidden'), 1, 'banned host: the sender of a hidden message is told');
select is((select payload from public.notifications where type = 'moderation_message_hidden' and user_id = tests.user_id('rf_member')),
  '{"plan_title": "RF banned"}'::jsonb, 'banned host: by the plan''s title, without an id that would link to a hidden chat');
select pg_temp.set_status('rf_friend', 'suspended');
select pg_temp.hide('RF banned');
select is((select payload from public.notifications where type = 'plan_removed' and user_id = tests.user_id('rf_member')),
  jsonb_build_object('plan_id', tests.plan_id('RF banned'), 'plan_title', 'RF banned'), 'banned, then hidden: a member gets plan_removed, id and title only');
select is(pg_temp.got('rf_wait', 'plan_removed'), 1, 'banned, then hidden: the waitlist too');
select is(pg_temp.got('rf_friend', 'plan_removed'), 0, 'the recipient must still be active');
select is((select count(*)::int from public.notifications where user_id = tests.user_id('rf_bad')), 0, 'the banned host gets nothing');
-- Suspended works the same, and a block with the host still counts.
select pg_temp.set_status('rf_bad', 'suspended');
insert into public.blocks (blocker_id, blocked_id) values (tests.user_id('rf_wait'), tests.user_id('rf_bad'));
select pg_temp.hide('RF susp');
select is(pg_temp.got('rf_member', 'plan_removed') * 10 + pg_temp.got('rf_wait', 'plan_removed'), 21, 'suspended, then hidden: told; not someone in a block with the host');
select is(private.enqueue_notification(tests.user_id('rf_member'), t, jsonb_build_object('plan_id', tests.plan_id('RF susp'))), null,
  'every other type is still dropped for an inactive host: ' || t)
  from unnest(array['plan_cancelled', 'plan_updated', 'chat_message', 'request_approved']) t;

select * from finish();
rollback;
