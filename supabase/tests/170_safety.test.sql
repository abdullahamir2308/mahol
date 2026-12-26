-- Safety (20261219100300_p2_safety, 20261219100500_p2_visibility): blocks hide plans, profiles,
-- rosters and join attempts both ways; reports; moderation actions and the audit log; audited
-- direct admin writes; moderation terms RLS; host verification and its private bucket.
begin;
select plan(94);
-- The seed raises the abuse limits for e2e; tests use the production defaults.
update public.app_settings set rate_limits = '{}'::jsonb;

select tests.create_user('sf_host', 'female');
select tests.create_user('sf_blocked', 'female');
select tests.create_user('sf_member', 'female');
select tests.create_user('sf_out', 'female');
select tests.create_user('sf_male', 'male');
select tests.create_user('sf_mod', 'male', 'moderator');
select tests.create_user('sf_mod2', 'female', 'moderator');
select tests.create_user('sf_admin', 'male', 'admin');
select tests.create_user('sf_wait', 'female');

select tests.create_plan('SF host plan', 'sf_host', 'family', p_capacity => 1);
select tests.create_plan('SF blocked plan', 'sf_blocked', 'family');
select tests.create_plan('SF shared', 'sf_out', 'family');
select tests.create_plan('SF women', 'sf_host', 'women_only');
select tests.add_member('SF host plan', 'sf_blocked', 'approved');
select tests.add_member('SF host plan', 'sf_wait', 'waitlisted');
select tests.add_member('SF blocked plan', 'sf_host', 'approved');
select tests.add_member('SF shared', 'sf_host', 'approved');
select tests.add_member('SF shared', 'sf_blocked', 'approved');
select tests.add_member('SF shared', 'sf_member', 'approved');

create function tests.pp_ids(p_keys text[])
returns text[] language sql set search_path = '' as $$
  select coalesce(array_agg(p.first_name order by p.first_name), '{}')
  from public.get_public_profiles(array(select tests.user_id(k) from unnest(p_keys) as k)) p;
$$;
grant execute on function tests.pp_ids(text[]) to authenticated;

-- Controls before the block.
select tests.authenticate_as('sf_host');
select is(tests.pp_ids(array['sf_blocked']), array['Sf Blocked'], 'control: profile visible before the block');
select is((select count(*)::int from public.plans where id = tests.plan_id('SF blocked plan')), 1, 'control: plan visible before the block');

-- ======================================== block_user ===========================================
select is(public.block_user(tests.user_id('sf_blocked')), true, 'block_user: blocks');
select is(tests.member_status('SF host plan', 'sf_blocked'), 'removed'::public.member_status,
  'block_user: the blocked person is removed from the blocker''s upcoming plans');
select is(tests.member_status('SF blocked plan', 'sf_host'), 'cancelled'::public.member_status,
  'block_user: the blocker leaves the blocked person''s upcoming plans (as their own cancellation)');
select is(tests.member_status('SF host plan', 'sf_wait'), 'requested'::public.member_status,
  'block_user: the freed spot goes to the waitlist');
select is(tests.member_status('SF shared', 'sf_blocked'), 'approved'::public.member_status,
  'block_user: a third person''s plan is untouched');

-- Blocker's view.
select is((select count(*)::int from public.plans where id = tests.plan_id('SF blocked plan')), 0, 'blocks: the blocker no longer sees their plans');
select is((select count(*)::int from public.get_public_plan(tests.plan_id('SF blocked plan'))), 0, 'blocks: nor via get_public_plan');
select is(tests.pp_ids(array['sf_blocked']), '{}'::text[], 'blocks: nor their profile (get_public_profiles)');
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('SF shared') and user_id = tests.user_id('sf_blocked')), 0,
  'blocks: nor their row in a shared roster');
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('SF shared')), 3,
  'blocks: the rest of the roster is still there');
-- Blocked person's view (symmetric).
select tests.authenticate_as('sf_blocked');
select is((select count(*)::int from public.plans where id in (tests.plan_id('SF host plan'), tests.plan_id('SF women'))), 0,
  'blocks: the blocked person no longer sees the blocker''s plans');
select is((select count(*)::int from public.get_public_plan(tests.plan_id('SF host plan'))), 0, 'blocks: nor via get_public_plan');
select is(tests.pp_ids(array['sf_host']), '{}'::text[], 'blocks: nor the blocker''s profile');
select throws_ok(format($$ select public.join_plan(%L) $$, tests.plan_id('SF host plan')), 'P0002', 'plan_not_found',
  'blocks: join attempts read as plan_not_found');
select is(tests.pp_ids(array['sf_member']), array['Sf Member'], 'blocks: other people are unaffected');
select tests.authenticate_as_anon();
select is((select count(*)::int from public.get_public_plan(tests.plan_id('SF host plan'))), 1, 'blocks: anon previews unaffected');
select tests.authenticate_as('sf_admin');
select is(tests.pp_ids(array['sf_host', 'sf_blocked']), array['Sf Blocked', 'Sf Host'], 'blocks: admins see everyone');
-- Unblock restores visibility (memberships are not restored).
select tests.authenticate_as('sf_host');
select is(public.unblock_user(tests.user_id('sf_blocked')), true, 'unblock_user');
select is((select count(*)::int from public.plans where id = tests.plan_id('SF blocked plan')), 1, 'unblock: plans visible again');
select is(tests.member_status('SF host plan', 'sf_blocked'), 'removed'::public.member_status, 'unblock: memberships stay removed');
select public.block_user(tests.user_id('sf_blocked'));

-- ======================================== reports ==============================================
select tests.authenticate_as('sf_member');
select is((public.report_content('user', tests.user_id('sf_host'), 'harassment', '  rude  ')).status::text, 'open',
  'report_content: report someone you share a plan with');
select is((select details from public.reports), 'rude', 'reports: the reporter reads their own report');
select is((public.report_content('user', tests.user_id('sf_host'), 'spam')).reason, 'harassment',
  'report_content: one open report per target (returns the existing one)');
select is((public.report_content('plan', tests.plan_id('SF shared'), 'spam')).target_type::text, 'plan', 'report_content: report a plan');
select throws_ok(format($$ select public.report_content('user', %L, 'spam') $$, tests.user_id('sf_male')), 'P0002', 'target_not_found',
  'report_content: not someone you have no connection with');
select tests.authenticate_as('sf_male');
select throws_ok(format($$ select public.report_content('plan', %L, 'spam') $$, tests.plan_id('SF women')), 'P0002', 'target_not_found',
  'report_content audience: a man cannot report (or probe) a women_only plan');
select throws_ok($$ select public.report_content('message', gen_random_uuid(), 'spam') $$, 'P0002', 'target_not_found',
  'report_content: unknown message');
select throws_ok(format($$ select public.report_content('user', %L, 'spam') $$, tests.user_id('sf_male')), '22023', 'invalid_input',
  'report_content: not yourself');
select throws_ok(format($$ select public.report_content('user', %L, 'keyword_filter') $$, tests.user_id('sf_host')), '22023', 'invalid_input',
  'report_content: keyword_filter is system-only');
select throws_ok($$ insert into public.reports (target_type, target_id, reason) values ('user', gen_random_uuid(), 'spam') $$,
  '42501', null, 'reports: no direct inserts');
select is((select count(*)::int from public.reports), 0, 'reports: others'' reports are not readable');
select tests.authenticate_as('sf_host');
select is((public.report_content('user', tests.user_id('sf_blocked'), 'harassment')).status::text, 'open',
  'report_content: you can report someone you blocked');
-- 10 reports per day.
select tests.clear_authentication();
select tests.create_plan('RP ' || n, 'sf_out', 'family') from generate_series(1, 11) n;
select tests.authenticate_as('sf_male');
select lives_ok($$ select public.report_content('plan', p.id, 'spam') from public.plans p where p.title in
  ('RP 1','RP 2','RP 3','RP 4','RP 5','RP 6','RP 7','RP 8','RP 9','RP 10') $$, 'report limit: 10 reports a day');
select throws_ok(format($$ select public.report_content('plan', %L, 'spam') $$, tests.plan_id('RP 11')), 'PT429', 'rate_limited',
  'report limit: the 11th is refused');

-- ======================================== moderation ===========================================
select tests.authenticate_as('sf_member');
select throws_ok($$ select public.moderate_report(gen_random_uuid(), 'dismiss') $$, '42501', 'forbidden',
  'moderate_report: users cannot moderate');
select throws_ok(format($$ select public.set_user_status(%L, 'banned') $$, tests.user_id('sf_host')), '42501', 'forbidden',
  'set_user_status: users cannot');
select tests.authenticate_as('sf_mod');
select is((select count(*)::int from public.reports where reporter_id = tests.user_id('sf_member')), 2, 'reports: moderators read the queue');
select is((public.moderate_report(
  (select id from public.reports where reporter_id = tests.user_id('sf_member') and target_type = 'plan'), 'dismiss', 'not spam')).status::text,
  'dismissed', 'moderate_report: dismiss');
select is((public.moderate_report(
  (select id from public.reports where reporter_id = tests.user_id('sf_member') and target_type = 'user'), 'suspend', 'repeat')).status::text,
  'actioned', 'moderate_report: suspend');
select is((select status::text from public.profiles where id = tests.user_id('sf_host')), null,
  'profiles stay owner/admin-only for moderators');
select throws_ok(format($$ select public.moderate_report(%L, 'warn') $$,
  (select id from public.reports where reporter_id = tests.user_id('sf_member') and target_type = 'user')), 'P0001', 'invalid_state',
  'moderate_report: a handled report cannot be handled again');
select throws_ok(format($$ select public.set_user_status(%L, 'banned') $$, tests.user_id('sf_mod2')), '42501', 'forbidden',
  'set_user_status: moderators cannot act on staff');
select throws_ok(format($$ select public.set_user_role(%L, 'ambassador') $$, tests.user_id('sf_out')), '42501', 'forbidden',
  'set_user_role: admins only');
select tests.clear_authentication();
select is((select status::text from public.profiles where id = tests.user_id('sf_host')), 'suspended', 'moderate_report: the offender is suspended');
select is((select count(*)::int from public.notifications where user_id = tests.user_id('sf_member') and type = 'report_actioned'), 1,
  'moderate_report: the reporter hears it was actioned');
select is((select count(*)::int from public.audit_log where actor_id = tests.user_id('sf_mod') and action in ('report.dismiss', 'report.suspend')), 2,
  'moderation: every action is audited');
select tests.authenticate_as('sf_admin');
select lives_ok(format($$ select public.set_user_status(%L, 'active', 'appeal accepted') $$, tests.user_id('sf_host')),
  'set_user_status: an admin reinstates');
select lives_ok(format($$ select public.set_user_role(%L, 'ambassador') $$, tests.user_id('sf_out')), 'set_user_role: admin assigns ambassador');
select throws_ok(format($$ select public.set_user_role(%L, 'user') $$, tests.user_id('sf_admin')), '42501', 'forbidden',
  'set_user_role: not your own role');
-- Direct admin writes through the Data API are audited.
select lives_ok(format($$ update public.profiles set is_verified_host = true where id = %L $$, tests.user_id('sf_wait')),
  'admin: direct profile update');
select lives_ok($$ update public.cities set is_live = false where slug = 'rawalpindi' $$, 'admin: city toggle');
select lives_ok($$ update public.app_settings set public_signup = false $$, 'admin: settings change');
select lives_ok(format($$ update public.plans set status = 'cancelled' where id = %L $$, tests.plan_id('RP 11')), 'admin: cancel a plan');
select lives_ok(format($$ update public.profiles set bio = 'me' where id = %L $$, tests.user_id('sf_admin')), 'admin: edit own profile');
select tests.clear_authentication();
select is((select array_agg(action order by action) from public.audit_log where actor_id = tests.user_id('sf_admin')),
  array['app_settings.update', 'cities.update', 'plans.update', 'profiles.update', 'user.set_role', 'user.set_status'],
  'audit: direct admin writes are audited (own profile edits are not)');
select is((select metadata -> 'new' ->> 'is_verified_host' from public.audit_log
            where actor_id = tests.user_id('sf_admin') and action = 'profiles.update'), 'true',
  'audit: the row records what changed');
select tests.authenticate_as('sf_host');
select lives_ok(format($$ update public.plans set title = 'SF host plan!' where id = %L $$, tests.plan_id('SF host plan')),
  'host edits own plan');
select tests.clear_authentication();
select is((select count(*)::int from public.audit_log where actor_id = tests.user_id('sf_host')), 0, 'audit: ordinary users are never audited');

-- ======================================== moderation_terms =====================================
select tests.authenticate_as('sf_member');
select is((select count(*)::int from public.moderation_terms), 0, 'moderation_terms: users cannot read the list');
select throws_ok($$ insert into public.moderation_terms (term) values ('xyz') $$, '42501', null, 'moderation_terms: users cannot add');
select tests.authenticate_as('sf_mod');
select lives_ok($$ insert into public.moderation_terms (term) values ('scam link') $$, 'moderation_terms: moderators add terms');
select throws_ok($$ insert into public.moderation_terms (term) values ('UPPER') $$, '23514', null, 'moderation_terms: stored lower-case');
select is(tests.rows_affected($$ update public.moderation_terms set is_active = false where term = 'scam link' $$), 1,
  'moderation_terms: moderators switch terms off');
select is(tests.rows_affected($$ delete from public.moderation_terms where term = 'scam link' $$), 1, 'moderation_terms: moderators delete');
select tests.clear_authentication();
select is((select count(*)::int from public.audit_log where actor_id = tests.user_id('sf_mod') and target_type = 'moderation_terms'), 3,
  'moderation_terms: changes are audited');

-- ======================================== host verification ====================================
select results_eq(
  $$ select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'host-verifications' $$,
  $$ values (false, 5242880::bigint, array['image/jpeg', 'image/webp']) $$,
  'host-verifications: private bucket, 5 MB, JPEG/WebP');
select ok(not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
    and policyname like 'host_verifications%' and ('anon' = any(roles) or 'public' = any(roles))),
  'host-verifications: no policy for anon/public');
select ok(not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
    and policyname like 'host_verifications%' and cmd in ('UPDATE', 'DELETE')),
  'host-verifications: no update or delete policies');

select tests.authenticate_as('sf_member');
select lives_ok(format($$ insert into storage.objects (bucket_id, name) values ('host-verifications', %L), ('host-verifications', %L), ('host-verifications', %L) $$,
  auth.uid() || '/abcdefgh01-front.jpg', auth.uid() || '/abcdefgh01-back.jpg', auth.uid() || '/abcdefgh01-selfie.webp'),
  'storage: the owner uploads to their own folder');
select throws_ok(format($$ insert into storage.objects (bucket_id, name) values ('host-verifications', %L) $$,
  tests.user_id('sf_out') || '/abcdefgh01-front.jpg'), '42501', null, 'storage: not into someone else''s folder');
select throws_ok(format($$ insert into storage.objects (bucket_id, name) values ('host-verifications', %L) $$,
  auth.uid() || '/evil.svg'), '42501', null, 'storage: only <random>-front|back|selfie.jpg|webp names');
select is((select count(*)::int from storage.objects where bucket_id = 'host-verifications'), 3, 'storage: the owner can read their own files');
select throws_ok(format($$ select public.submit_host_verification(%L, %L, %L) $$,
  auth.uid() || '/abcdefgh01-front.jpg', auth.uid() || '/abcdefgh01-back.jpg', auth.uid() || '/missing0001-selfie.jpg'),
  'P0002', 'file_not_found', 'submit_host_verification: every file must exist');
select throws_ok(format($$ select public.submit_host_verification(%L, %L, %L) $$,
  auth.uid() || '/abcdefgh01-back.jpg', auth.uid() || '/abcdefgh01-front.jpg', auth.uid() || '/abcdefgh01-selfie.webp'),
  '22023', 'invalid_input', 'submit_host_verification: front/back/selfie must be in the right slots');
select is((public.submit_host_verification(auth.uid() || '/abcdefgh01-front.jpg', auth.uid() || '/abcdefgh01-back.jpg',
  auth.uid() || '/abcdefgh01-selfie.webp')).status::text, 'pending', 'submit_host_verification: submitted');
select throws_ok(format($$ select public.submit_host_verification(%L, %L, %L) $$,
  auth.uid() || '/abcdefgh01-front.jpg', auth.uid() || '/abcdefgh01-back.jpg', auth.uid() || '/abcdefgh01-selfie.webp'),
  'P0001', 'verification_pending', 'submit_host_verification: one pending at a time');
select is((select count(*)::int from public.host_verifications), 1, 'host_verifications: the owner reads their own');
select throws_ok($$ update public.host_verifications set status = 'approved' $$, '42501', null, 'host_verifications: no self-approval');
select tests.authenticate_as('sf_out');
select is((select count(*)::int from public.host_verifications), 0, 'host_verifications: others read nothing');
select is((select count(*)::int from storage.objects where bucket_id = 'host-verifications'), 0, 'storage: others cannot read the files');
select throws_ok($$ select public.decide_host_verification((select id from public.host_verifications limit 1), true) $$,
  '42501', 'forbidden', 'decide_host_verification: users cannot decide');
select tests.authenticate_as_anon();
select throws_ok($$ select count(*) from public.host_verifications $$, '42501', null, 'host_verifications: anon has no access');
select is((select count(*)::int from storage.objects where bucket_id = 'host-verifications'), 0, 'storage: anon reads nothing');
select tests.authenticate_as('sf_mod');
select is((select count(*)::int from storage.objects where bucket_id = 'host-verifications'), 0,
  'storage: moderators cannot read the files directly (W2.8: admin_view_verification + server-side signing)');
select throws_ok(format($$ select public.decide_host_verification(%L, false) $$, (select id from public.host_verifications)),
  '22023', 'invalid_input', 'decide_host_verification: a rejection needs a reason');
select is((public.decide_host_verification((select id from public.host_verifications), true)).status::text, 'approved',
  'decide_host_verification: a moderator approves');
select throws_ok(format($$ select public.decide_host_verification(%L, true) $$, (select id from public.host_verifications)),
  'P0001', 'invalid_state', 'decide_host_verification: only pending ones');
select tests.clear_authentication();
select is((select is_verified_host from public.profiles where id = tests.user_id('sf_member')), true,
  'decide_host_verification: approval sets is_verified_host');
select is((select count(*)::int from public.notifications where user_id = tests.user_id('sf_member') and type = 'verification_decided'), 1,
  'decide_host_verification: the user is notified');
select is((select count(*)::int from public.audit_log where action = 'verification.approve' and actor_id = tests.user_id('sf_mod')), 1,
  'decide_host_verification: audited');
-- A moderator cannot decide their own verification.
insert into storage.objects (bucket_id, name) values
  ('host-verifications', tests.user_id('sf_mod2') || '/modfiles01-front.jpg'),
  ('host-verifications', tests.user_id('sf_mod2') || '/modfiles01-back.jpg'),
  ('host-verifications', tests.user_id('sf_mod2') || '/modfiles01-selfie.jpg');
select tests.authenticate_as('sf_mod2');
select lives_ok(format($$ select public.submit_host_verification(%L, %L, %L) $$,
  auth.uid() || '/modfiles01-front.jpg', auth.uid() || '/modfiles01-back.jpg', auth.uid() || '/modfiles01-selfie.jpg'),
  'a moderator can apply too');
select throws_ok($$ select public.decide_host_verification((select id from public.host_verifications where user_id = auth.uid()), true) $$,
  '42501', 'forbidden', 'decide_host_verification: not your own');

select * from finish();
rollback;
