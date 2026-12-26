-- W2.8 security fixes (20261221100200): host-verifications storage reads, messages from restricted
-- senders, crews and hide_from_men, chat notification dedupe, rating comments across blocks, and
-- the data-rights RPCs delete_my_account / export_my_data.
begin;
select plan(66);
update public.app_settings set rate_limits = '{}'::jsonb;
-- Only rows this file creates (see 145_notifications); pg_cron jobs wait for the rollback.
lock table public.notifications in exclusive mode;
delete from public.notifications;

select tests.create_user('w8_h', 'female');
select tests.create_user('w8_f', 'female');
select tests.create_user('w8_f2', 'female');
select tests.create_user('w8_m', 'male');
select tests.create_user('w8_m2', 'male');
select tests.create_user('w8_m3', 'male');
select tests.create_user('w8_mod', 'male', 'moderator');
update public.profiles set hide_from_men = true where id = tests.user_id('w8_f');

-- ======================================== M2 storage ===========================================
insert into public.host_verifications (user_id, cnic_front_path, cnic_back_path, selfie_path)
values (tests.user_id('w8_m'), tests.user_id('w8_m') || '/w8files01-front.jpg',
        tests.user_id('w8_m') || '/w8files01-back.jpg', tests.user_id('w8_m') || '/w8files01-selfie.jpg');
insert into storage.objects (bucket_id, name)
select 'host-verifications', tests.user_id('w8_m') || '/w8files01-' || s || '.jpg'
from unnest(array['front', 'back', 'selfie']) s;

-- 20261221100300 (contract): the bucket is owner-only; the web app signs a moderator's links with the
-- service role after admin_view_verification, so no API role reads someone else's files.
select ok(not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                        and policyname in ('host_verifications_select_own_or_moderator',
                                           'host_verifications_select_own_or_viewed'))
          and exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                        and policyname = 'host_verifications_select_own'),
  'M2: host-verifications reads are owner-only (no moderator branch)');
select hasnt_function('private', 'can_read_verification_object', array['text'],
  'M2: the grant-based storage helper is dropped');
select tests.authenticate_as('w8_mod');
select is((select count(*)::int from storage.objects where bucket_id = 'host-verifications'), 0,
  'M2: a moderator cannot list or sign verification objects without the audited view');
select is((select count(*)::int from public.admin_view_verification(
             (select id from public.host_verifications where user_id = tests.user_id('w8_m')))), 1,
  'M2: admin_view_verification hands the paths to a moderator');
select is((select count(*)::int from storage.objects where bucket_id = 'host-verifications'), 0,
  'M2: even after the audited view a moderator reads no files (signing is server-side)');
select tests.authenticate_as('w8_m');
select is((select count(*)::int from storage.objects where bucket_id = 'host-verifications'), 3,
  'M2: the owner still reads their own files');
select tests.authenticate_as('w8_f2');
select is((select count(*)::int from storage.objects where bucket_id = 'host-verifications'), 0,
  'M2: another user reads nothing');
select tests.clear_authentication();
select tests.create_user('w8_mod2', 'female', 'moderator');
select tests.authenticate_as('w8_mod2');
select is((select count(*)::int from storage.objects where bucket_id = 'host-verifications'), 0,
  'M2: the grant is per moderator (another moderator who did not open it reads nothing)');
select tests.clear_authentication();
select is((select count(*)::int from public.audit_log where action = 'verification.view'
             and actor_id = tests.user_id('w8_mod')), 1, 'M2: the moderator view was audited');
select is((select count(*)::int from private.verification_view_grants
            where moderator_id = tests.user_id('w8_mod') and expires_at <= now() + interval '5 minutes'), 1,
  'M2: the grant lasts five minutes');
update private.verification_view_grants set expires_at = now() - interval '1 second'
 where moderator_id = tests.user_id('w8_mod');
select tests.authenticate_as('w8_mod');
select is((select count(*)::int from storage.objects where bucket_id = 'host-verifications'), 0,
  'M2: an expired grant reads nothing');
select tests.clear_authentication();
update private.verification_view_grants set expires_at = now() + interval '5 minutes'
 where moderator_id = tests.user_id('w8_mod');
update public.host_verifications set status = 'approved', reviewed_by = tests.user_id('w8_mod'), reviewed_at = now()
 where user_id = tests.user_id('w8_m');
select tests.authenticate_as('w8_mod');
select is((select count(*)::int from storage.objects where bucket_id = 'host-verifications'), 0,
  'M2: a decided request''s files are not readable through the grant');
select throws_ok($$ select count(*) from private.verification_view_grants $$, '42501', null,
  'M2: the grants table has no API access');
select tests.clear_authentication();

-- ======================================== L1 restricted senders ================================
-- Two member_joined system messages come from add_member, plus the one inserted here.
select tests.create_plan('W8 chat', 'w8_h', 'family');
select tests.add_member('W8 chat', 'w8_m', 'approved');
select tests.add_member('W8 chat', 'w8_m2', 'approved');
insert into public.messages (plan_id, sender_id, body) values
  (tests.plan_id('W8 chat'), tests.user_id('w8_m'), 'w8 from m'),
  (tests.plan_id('W8 chat'), tests.user_id('w8_m2'), 'w8 from m2'),
  (tests.plan_id('W8 chat'), tests.user_id('w8_m2'), 'w8 hookup tonight');
insert into public.messages (plan_id, sender_id, kind, body)
values (tests.plan_id('W8 chat'), null, 'system', 'member_joined');

select tests.authenticate_as('w8_h');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('W8 chat')), 6,
  'L1: an active sender''s messages and system messages are visible');
select tests.clear_authentication();
update public.profiles set status = 'suspended' where id = tests.user_id('w8_m2');
select tests.authenticate_as('w8_h');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('W8 chat')), 4,
  'L1: a suspended sender''s messages are hidden from members');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('W8 chat') and sender_id is null), 3,
  'L1: system messages (no sender) stay visible');
select tests.clear_authentication();
update public.profiles set status = 'banned' where id = tests.user_id('w8_m2');
select tests.authenticate_as('w8_m');
select is((select count(*)::int from public.messages where sender_id = tests.user_id('w8_m2')), 0,
  'L1: a banned sender''s messages are hidden from members');
select tests.authenticate_as('w8_mod');
select is((select count(*)::int from public.messages where sender_id = tests.user_id('w8_m2')), 1,
  'L1: moderators still see a restricted sender''s message under review');
select tests.clear_authentication();
update public.profiles set status = 'active' where id = tests.user_id('w8_m2');
select tests.authenticate_as('w8_m');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('W8 chat')), 6,
  'L1: reinstated sender''s messages are visible again');
select tests.clear_authentication();

-- ======================================== L3 crews and hide_from_men ===========================
select tests.create_plan('W8 crew m', 'w8_m', 'family', p_status => 'completed', p_starts_at => now() - interval '2 days');
select tests.add_member('W8 crew m', 'w8_f', 'approved');
select tests.add_member('W8 crew m', 'w8_f2', 'approved');
select tests.add_member('W8 crew m', 'w8_m3', 'approved');
select tests.create_plan('W8 crew h', 'w8_h', 'family', p_status => 'completed', p_starts_at => now() - interval '2 days');
select tests.add_member('W8 crew h', 'w8_f', 'approved');
select tests.add_member('W8 crew h', 'w8_m3', 'approved');

select tests.authenticate_as('w8_m');
create temp table w8_crews (k text primary key, id uuid) on commit drop;
grant all on w8_crews to public;
insert into w8_crews select 'm', (public.create_crew_from_plan(tests.plan_id('W8 crew m'))).id;
select tests.authenticate_as('w8_h');
insert into w8_crews select 'h', (public.create_crew_from_plan(tests.plan_id('W8 crew h'))).id;
select tests.clear_authentication();

select is((select array_agg(u.raw_user_meta_data ->> 'test_key' order by u.raw_user_meta_data ->> 'test_key')
             from public.crew_members cm join auth.users u on u.id = cm.user_id
            where cm.crew_id = (select id from w8_crews where k = 'm')),
  array['w8_f2', 'w8_m', 'w8_m3'],
  'L3: a male creator does not enrol a hide_from_men member');
select is((select count(*)::int from public.notifications
            where user_id = tests.user_id('w8_f') and type = 'crew_invite'
              and payload ->> 'crew_id' = (select id from w8_crews where k = 'm')::text), 0,
  'L3: the hidden member gets no crew_invite from him');
select ok(exists (select 1 from public.crew_members where crew_id = (select id from w8_crews where k = 'h')
                    and user_id = tests.user_id('w8_f')),
  'L3: a female creator still enrols her');
select ok(exists (select 1 from public.notifications where user_id = tests.user_id('w8_f') and type = 'crew_invite'
                    and payload ->> 'crew_id' = (select id from w8_crews where k = 'h')::text),
  'L3: and she gets the crew_invite');

-- ======================================== L4 chat notification dedupe ==========================
select tests.create_plan('W8 notify', 'w8_h', 'family');
select tests.add_member('W8 notify', 'w8_f2', 'approved');
select tests.add_member('W8 notify', 'w8_m3', 'approved');
create function tests.w8_chat_count(p_key text) returns integer language sql stable set search_path = '' as $$
  select count(*)::int from public.notifications
  where user_id = tests.user_id(p_key) and type = 'chat_message'
    and payload ->> 'plan_id' = tests.plan_id('W8 notify')::text;
$$;
insert into public.messages (plan_id, sender_id, body) values (tests.plan_id('W8 notify'), tests.user_id('w8_f2'), 'w8 one');
select is(array[tests.w8_chat_count('w8_h'), tests.w8_chat_count('w8_m3'), tests.w8_chat_count('w8_f2')], array[1, 1, 0],
  'L4: the first message notifies the host and the other member, not the sender');
insert into public.messages (plan_id, sender_id, body) values (tests.plan_id('W8 notify'), tests.user_id('w8_f2'), 'w8 two');
select is(array[tests.w8_chat_count('w8_h'), tests.w8_chat_count('w8_m3')], array[1, 1],
  'L4: a second message within 10 minutes is deduped');
insert into public.messages (plan_id, sender_id, body) values (tests.plan_id('W8 notify'), tests.user_id('w8_m3'), 'w8 three');
select is(array[tests.w8_chat_count('w8_h'), tests.w8_chat_count('w8_m3'), tests.w8_chat_count('w8_f2')], array[1, 1, 1],
  'L4: a reply notifies only the recipient not notified yet');
update public.notifications set created_at = now() - interval '11 minutes'
 where user_id = tests.user_id('w8_h') and type = 'chat_message';
insert into public.messages (plan_id, sender_id, body) values (tests.plan_id('W8 notify'), tests.user_id('w8_m3'), 'w8 four');
select is(array[tests.w8_chat_count('w8_h'), tests.w8_chat_count('w8_f2')], array[2, 1],
  'L4: after 10 minutes the recipient is notified again; the others stay deduped');
select ok(pg_get_functiondef('private.messages_notify()'::regprocedure) ~ 'not exists',
  'L4: the dedupe is a set-based pre-filter in messages_notify');

-- ======================================== rating summary across blocks =========================
select tests.create_user('w8_r1', 'female');
select tests.create_user('w8_r2', 'female');
select tests.create_user('w8_r3', 'female');
select tests.create_plan('W8 rated', 'w8_h', 'family', p_status => 'completed', p_starts_at => now() - interval '2 days');
select tests.add_member('W8 rated', 'w8_r1', 'approved');
select tests.add_member('W8 rated', 'w8_r2', 'approved');
select tests.add_member('W8 rated', 'w8_r3', 'approved');
insert into public.ratings (plan_id, rater_id, score, comment) values
  (tests.plan_id('W8 rated'), tests.user_id('w8_r1'), 5, 'w8 great'),
  (tests.plan_id('W8 rated'), tests.user_id('w8_r2'), 3, 'w8 blocked host'),
  (tests.plan_id('W8 rated'), tests.user_id('w8_r3'), 4, 'w8 blocked by host');
insert into public.blocks (blocker_id, blocked_id) values
  (tests.user_id('w8_r2'), tests.user_id('w8_h')),
  (tests.user_id('w8_h'), tests.user_id('w8_r3')),
  (tests.user_id('w8_mod'), tests.user_id('w8_r1'));

select tests.authenticate_as('w8_h');
select results_eq($$ select ratings_count, average_score, comments from public.get_plan_rating_summary(tests.plan_id('W8 rated')) $$,
  $$ values (3, 4.00::numeric, array['w8 great']) $$,
  'ratings: the host sees no comment across a block (either way); count and average unchanged');
select tests.authenticate_as('w8_mod');
select is((select comments from public.get_plan_rating_summary(tests.plan_id('W8 rated'))), '{}'::text[],
  'ratings: a moderator sees neither the host-side blocked comments nor one across their own block');
select tests.authenticate_as('w8_r1');
select throws_ok($$ select * from public.get_plan_rating_summary(tests.plan_id('W8 rated')) $$, 'P0002', 'plan_not_found',
  'ratings: a rater (not host) cannot read the summary');
select tests.authenticate_as_anon();
select throws_ok($$ select * from public.get_plan_rating_summary(tests.plan_id('W8 rated')) $$, '42501', null,
  'ratings: anon cannot call the summary');
select tests.clear_authentication();

-- ======================================== M5 delete_my_account =================================
select tests.create_user('w8_del', 'male');
select tests.create_plan('W8 future', 'w8_h', 'family');
select tests.add_member('W8 future', 'w8_del', 'approved');
select tests.create_plan('W8 soon', 'w8_h', 'family', p_starts_at => now() + interval '1 hour');
select tests.add_member('W8 soon', 'w8_del', 'approved');
select tests.create_plan('W8 waiting', 'w8_h', 'family');
select tests.add_member('W8 waiting', 'w8_del', 'waitlisted');
select tests.create_plan('W8 past', 'w8_h', 'family', p_status => 'completed', p_starts_at => now() - interval '2 days');
select tests.add_member('W8 past', 'w8_del', 'approved');
select tests.create_plan('W8 del hosts', 'w8_del', 'family');
select tests.add_member('W8 del hosts', 'w8_m3', 'approved');
insert into public.messages (plan_id, sender_id, body) values
  (tests.plan_id('W8 past'), tests.user_id('w8_del'), 'w8 my secret'),
  (tests.plan_id('W8 future'), tests.user_id('w8_del'), 'w8 see you'),
  (tests.plan_id('W8 past'), tests.user_id('w8_h'), 'w8 host stays');
insert into public.family_share_links (token_hash, plan_id, created_by, expires_at) values
  (decode(repeat('c8', 32), 'hex'), tests.plan_id('W8 future'), tests.user_id('w8_del'), now() + interval '1 day'),
  (decode(repeat('c9', 32), 'hex'), tests.plan_id('W8 del hosts'), tests.user_id('w8_m3'), now() + interval '1 day');
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
values (tests.user_id('w8_del'), 'https://fcm.googleapis.com/fcm/send/w8del', 'p', 'a');
update public.profiles set bio = 'w8 bio', avatar_path = tests.user_id('w8_del') || '/a.jpg'
 where id = tests.user_id('w8_del');

select tests.authenticate_as_anon();
select throws_ok($$ select public.delete_my_account() $$, '42501', null, 'delete_my_account: anon cannot call it');
select tests.authenticate_as('w8_del');
create temp table w8_res (k text primary key, v jsonb) on commit drop;
grant all on w8_res to public;
insert into w8_res select 'first', public.delete_my_account();
select is((select v - 'deleted_at' from w8_res where k = 'first'),
  '{"already_deleted": false, "memberships_cancelled": 3, "plans_cancelled": 1, "family_links_revoked": 2,
    "push_subscriptions_removed": 1, "messages_anonymised": 2}'::jsonb,
  'delete_my_account: returns what it did');
select lives_ok($$ insert into w8_res select 'second', public.delete_my_account() $$,
  'delete_my_account: a second call does not fail');
select is((select v ->> 'already_deleted' from w8_res where k = 'second'), 'true', 'delete_my_account: and is a no-op');
select throws_ok($$ select public.export_my_data() $$, '42501', 'account_inactive',
  'export_my_data: not after deletion');
select tests.clear_authentication();

select ok((select deleted_at is not null and status = 'active' and bio is null and avatar_path is null
             from public.profiles where id = tests.user_id('w8_del')),
  'delete_my_account: profile soft-deleted (status kept, bio and photo path cleared)');
select is((select array_agg(tests.member_status(t, 'w8_del')::text order by t)
             from unnest(array['W8 future', 'W8 past', 'W8 soon', 'W8 waiting']) t),
  array['cancelled', 'approved', 'cancelled', 'cancelled'],
  'delete_my_account: memberships in plans that have not ended are cancelled; past ones stay');
select is((select count(*)::int from public.plan_members where user_id = tests.user_id('w8_del') and late_cancel), 0,
  'delete_my_account: no late-cancel (reliability) penalty, even 1 hour before start');
select is((select cancel_reason from public.plan_members where id = tests.member_id('W8 future', 'w8_del')), 'account_deleted',
  'delete_my_account: through the normal cancel path');
select is((select status::text from public.plans where id = tests.plan_id('W8 del hosts')), 'cancelled',
  'delete_my_account: hosted plans that have not started are cancelled');
select ok(exists (select 1 from public.notifications where user_id = tests.user_id('w8_m3') and type = 'plan_cancelled'
                    and payload ->> 'plan_id' = tests.plan_id('W8 del hosts')::text),
  'delete_my_account: their members are told');
select is((select count(*)::int from public.family_share_links
            where token_hash in (decode(repeat('c8', 32), 'hex'), decode(repeat('c9', 32), 'hex')) and revoked_at is null), 0,
  'delete_my_account: own family links and links on own plans are revoked');
select is((select count(*)::int from public.push_subscriptions where user_id = tests.user_id('w8_del')), 0,
  'delete_my_account: push subscriptions removed');
select is((select array_agg(distinct body) from public.messages where sender_id = tests.user_id('w8_del') and kind = 'user'),
  array['[deleted]'], 'delete_my_account: message bodies anonymised (rows and sender kept)');
select is((select body from public.messages where sender_id = tests.user_id('w8_h') and plan_id = tests.plan_id('W8 past')),
  'w8 host stays', 'delete_my_account: other people''s messages untouched');
select is((select count(*)::int from public.profiles where deleted_at is not null and id <> tests.user_id('w8_del')
             and id in (select id from auth.users where raw_user_meta_data ->> 'test_key' like 'w8_%')), 0,
  'delete_my_account: only the caller is deleted');
select tests.authenticate_as('w8_h');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('W8 past') and body = '[deleted]'), 1,
  'delete_my_account: the anonymised message stays in the thread for members');
select tests.clear_authentication();

-- The anonymise transition is the only extra update messages_before_update allows.
select throws_ok(format($$ update public.messages set body = 'edited' where sender_id = %L $$, tests.user_id('w8_h')),
  '42501', 'protected_column', 'messages: bodies still cannot be edited');
select throws_ok(format($$ update public.messages set body = '[deleted]', metadata = '{"anonymised": true, "x": 1}' where sender_id = %L $$,
  tests.user_id('w8_h')), '42501', 'protected_column', 'messages: only the exact anonymised shape is allowed');
select throws_ok($$ update public.messages set body = '[deleted]', metadata = '{"anonymised": true}' where kind = 'system' $$,
  '42501', 'protected_column', 'messages: system messages cannot be anonymised');
select tests.authenticate_as('w8_h');
select throws_ok(format($$ update public.messages set body = '[deleted]', metadata = '{"anonymised": true}' where sender_id = %L $$,
  tests.user_id('w8_h')), '42501', null, 'messages: clients still have no UPDATE');
select tests.clear_authentication();

-- The auth.users cascade (auth.admin.deleteUser) still works after the RPC.
select lives_ok(format($$ delete from auth.users where id = %L $$, tests.user_id('w8_del')),
  'delete_my_account: the auth user can then be deleted (cascade)');
select is((select count(*)::int from public.messages where sender_id is null and body = '[deleted]'
             and plan_id = tests.plan_id('W8 past')), 1,
  'delete_my_account: after the cascade the anonymised row stays without a sender');

-- ======================================== M5 export_my_data ====================================
select tests.create_user('w8_exp', 'female');
select tests.add_member('W8 rated', 'w8_exp', 'approved');
insert into public.messages (plan_id, sender_id, body) values (tests.plan_id('W8 rated'), tests.user_id('w8_exp'), 'w8 exported');
insert into public.ratings (plan_id, rater_id, score, comment) values (tests.plan_id('W8 rated'), tests.user_id('w8_exp'), 4, 'w8 mine');
insert into public.follows (follower_id, followee_id) values
  (tests.user_id('w8_exp'), tests.user_id('w8_h')), (tests.user_id('w8_r1'), tests.user_id('w8_exp'));
insert into public.blocks (blocker_id, blocked_id) values
  (tests.user_id('w8_exp'), tests.user_id('w8_m2')), (tests.user_id('w8_m3'), tests.user_id('w8_exp'));
insert into public.reports (reporter_id, target_type, target_id, reason) values
  (tests.user_id('w8_exp'), 'user', tests.user_id('w8_m2'), 'spam'),
  (tests.user_id('w8_m3'), 'user', tests.user_id('w8_exp'), 'spam');

select tests.authenticate_as_anon();
select throws_ok($$ select public.export_my_data() $$, '42501', null, 'export_my_data: anon cannot call it');
select tests.authenticate_as('w8_exp');
insert into w8_res select 'export', public.export_my_data();
select is((select v -> 'profile' ->> 'id' from w8_res where k = 'export'), tests.user_id('w8_exp')::text,
  'export_my_data: the caller''s own profile');
select is((select array[jsonb_array_length(v -> 'memberships'), jsonb_array_length(v -> 'messages'),
                        jsonb_array_length(v -> 'ratings')] from w8_res where k = 'export'), array[1, 1, 1],
  'export_my_data: own memberships, messages and ratings');
select is((select v -> 'messages' -> 0 ->> 'body' from w8_res where k = 'export'), 'w8 exported',
  'export_my_data: message bodies included');
select is((select v -> 'follows' from w8_res where k = 'export') - 'following' || jsonb_build_object(
             'following', (select v -> 'follows' -> 'following' -> 0 ->> 'user_id' from w8_res where k = 'export')),
  jsonb_build_object('followers_count', 1, 'following', tests.user_id('w8_h')::text),
  'export_my_data: who they follow; followers only as a count');
select is((select jsonb_path_query_array(v, '$.blocks[*].user_id') from w8_res where k = 'export'),
  jsonb_build_array(tests.user_id('w8_m2')), 'export_my_data: blocks they made, never who blocked them');
select is((select jsonb_path_query_array(v, '$.reports[*].target_id') from w8_res where k = 'export'),
  jsonb_build_array(tests.user_id('w8_m2')), 'export_my_data: reports they filed, never reports about them');
select tests.authenticate_as('w8_f2');
select is((public.export_my_data() -> 'profile' ->> 'id'), tests.user_id('w8_f2')::text,
  'export_my_data: another user only ever gets their own data');
select is((select jsonb_array_length(public.export_my_data() -> 'blocks')), 0,
  'export_my_data: nothing of other users leaks in');
select tests.clear_authentication();
select ok(not has_function_privilege('anon', 'public.delete_my_account()', 'execute')
          and not has_function_privilege('anon', 'public.export_my_data()', 'execute')
          and has_function_privilege('authenticated', 'public.delete_my_account()', 'execute'),
  'data rights: EXECUTE for authenticated only');
select ok((select bool_and(p.prosecdef and p.proconfig @> array['search_path=""'])
             from pg_proc p where p.oid in ('public.delete_my_account()'::regprocedure, 'public.export_my_data()'::regprocedure,
                                            'private.is_restricted_user(uuid)'::regprocedure)),
  'data rights: definer functions pin search_path');

select * from finish();
rollback;
