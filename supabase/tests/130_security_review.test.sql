-- Phase 1 security review (W1.8), migration 20261212200000_security_review_fixes:
--  1. banned / suspended / deleted hosts: plans hidden from others and anon, join refused,
--     meeting point and roster hidden from members; admins still see them.
--  2. get_public_profiles: nothing for unrelated users, hide_from_men respected, co-members of a
--     hidden plan are not related.
--  3. name rules on direct profile updates.
--  4. can_host_plan re-checked on publish and on city/category moves.
begin;
select plan(57);

insert into public.cities (slug, name_en, name_ur, is_live) values ('review-town', 'Review Town', 'ریویو ٹاؤن', true);
insert into public.cities (slug, name_en, name_ur, is_live) values ('closed-town', 'Closed Town', 'بند ٹاؤن', false);
insert into public.categories (slug, name_en, name_ur, is_live) values ('closed-cat', 'Closed', 'بند', false);

select tests.create_user('host_ok', 'male');
select tests.create_user('host_banned', 'male');
select tests.create_user('host_susp', 'female');
select tests.create_user('host_deleted', 'male');
select tests.create_user('member_m', 'male');
select tests.create_user('member_m_two', 'male');
select tests.create_user('member_f', 'female');
select tests.create_user('viewer', 'male');
select tests.create_user('viewer_f', 'female');
select tests.create_user('hidden_f', 'female');
select tests.create_user('admin', 'female', 'admin');
select tests.create_user('drafter', 'female');
select tests.create_user('member_ok', 'male');
select tests.create_user('member_d', 'male');
select tests.create_user('co_a', 'male');
select tests.create_user('co_b', 'male');

select tests.create_plan('Active host plan', 'host_ok', 'family', p_city_slug => 'review-town');
select tests.create_plan('Banned host plan', 'host_banned', 'family', p_city_slug => 'review-town');
select tests.create_plan('Suspended host plan', 'host_susp', 'family', p_city_slug => 'review-town');
select tests.create_plan('Deleted host plan', 'host_deleted', 'family', p_city_slug => 'review-town');
select tests.add_member('Banned host plan', 'member_m', 'approved');
select tests.add_member('Banned host plan', 'member_m_two', 'approved');
select tests.add_member('Suspended host plan', 'member_f', 'approved');
select tests.add_member('Active host plan', 'hidden_f', 'requested');
select tests.add_member('Active host plan', 'member_ok', 'approved');
select tests.add_member('Deleted host plan', 'member_d', 'approved');
select tests.create_plan('Co plan', 'host_ok', 'family', p_city_slug => 'review-town');
select tests.add_member('Co plan', 'co_a', 'approved');
select tests.add_member('Co plan', 'co_b', 'approved');

update public.profiles set status = 'banned' where id = tests.user_id('host_banned');
update public.profiles set status = 'suspended' where id = tests.user_id('host_susp');
update public.profiles set deleted_at = now() where id = tests.user_id('host_deleted');
update public.profiles set hide_from_men = true where id = tests.user_id('hidden_f');

-- ======================================== 1. inactive hosts ====================================
select tests.authenticate_as('viewer');
select is((select count(*)::int from public.plans where id = tests.plan_id('Active host plan')), 1,
  'control: an active host''s plan is listed');
select is((select count(*)::int from public.plans where id = tests.plan_id('Banned host plan')), 0,
  'banned host: plan hidden from other users');
select is((select count(*)::int from public.plans where id = tests.plan_id('Suspended host plan')), 0,
  'suspended host: plan hidden from other users');
select is((select count(*)::int from public.plans where id = tests.plan_id('Deleted host plan')), 0,
  'deleted host: plan hidden from other users');
select is((select count(*)::int from public.get_public_plan(tests.plan_id('Banned host plan'))), 0,
  'banned host: get_public_plan returns nothing to a signed-in user');
select throws_ok($$ select public.join_plan(tests.plan_id('Banned host plan')) $$, 'P0002', 'plan_not_found',
  'banned host: join_plan reports plan_not_found');
select throws_ok($$ select public.join_plan(tests.plan_id('Suspended host plan')) $$, 'P0002', 'plan_not_found',
  'suspended host: join_plan reports plan_not_found');
select throws_ok($$ select public.join_plan(tests.plan_id('Deleted host plan')) $$, 'P0002', 'plan_not_found',
  'deleted host: join_plan reports plan_not_found');
select is((public.join_plan(tests.plan_id('Active host plan'))).status::text, 'requested',
  'control: join_plan works for an active host''s plan');

select tests.authenticate_as_anon();
select is((select count(*)::int from public.get_public_plan(tests.plan_id('Deleted host plan'))), 0,
  'deleted host: get_public_plan returns nothing to anon');
select is((select count(*)::int from public.get_public_plan(tests.plan_id('Banned host plan'))), 0,
  'banned host: get_public_plan returns nothing to anon (S5, OG image)');
select is((select count(*)::int from public.get_public_plan(tests.plan_id('Suspended host plan'))), 0,
  'suspended host: get_public_plan returns nothing to anon');
select is((select count(*)::int from public.get_public_plan(tests.plan_id('Active host plan'))), 1,
  'control: anon still gets an active host''s family plan');
select is(
  (select array_agg(title order by title) from public.list_public_plan_previews(
     (select id from public.cities where slug = 'review-town'), 10)),
  array['Active host plan', 'Co plan'],
  'inactive hosts: landing previews list only the active host''s plans');

select tests.authenticate_as('member_m');
select is((select count(*)::int from public.plans where id = tests.plan_id('Banned host plan')), 0,
  'banned host: plan hidden from its approved members');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Banned host plan')), 0,
  'banned host: meeting point hidden from approved members');
select ok(not private.is_approved_member(tests.plan_id('Banned host plan')),
  'banned host: is_approved_member is false');
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('Banned host plan')), 1,
  'banned host: a member sees only their own row (not the roster)');
select is((public.cancel_membership(tests.plan_id('Banned host plan'), null)).status::text, 'cancelled',
  'banned host: a member can still leave the plan');

select tests.authenticate_as('member_f');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Suspended host plan')), 0,
  'suspended host: meeting point hidden from approved members');
select tests.authenticate_as('member_d');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Deleted host plan')), 0,
  'deleted host: meeting point hidden from approved members');

select tests.authenticate_as('admin');
select is((select count(*)::int from public.plans where id in (tests.plan_id('Banned host plan'), tests.plan_id('Suspended host plan'))), 2,
  'admin: still sees inactive hosts'' plans');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Banned host plan')), 1,
  'admin: still sees the meeting point');
select is((select count(*)::int from public.get_public_plan(tests.plan_id('Banned host plan'))), 1,
  'admin: get_public_plan still returns it');

select tests.clear_authentication();
update public.profiles set status = 'active' where id = tests.user_id('host_susp');
select tests.authenticate_as('viewer');
select is((select count(*)::int from public.plans where id = tests.plan_id('Suspended host plan')), 1,
  'reinstated host: plan is listed again');
select tests.authenticate_as('member_f');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Suspended host plan')), 1,
  'reinstated host: members see the meeting point again');
select tests.authenticate_as('host_susp');
select is((select count(*)::int from public.plans where id = tests.plan_id('Suspended host plan')), 1,
  'reinstated host: sees their own plan');

-- ======================================== 2. get_public_profiles ===============================
select tests.authenticate_as('viewer');
select is((select count(*)::int from public.get_public_profiles(
    array[tests.user_id('member_f'), tests.user_id('viewer_f'), tests.user_id('drafter')])), 0,
  'get_public_profiles: nothing for unrelated users');
select is((select count(*)::int from public.get_public_profiles(array[tests.user_id('host_ok')])), 1,
  'get_public_profiles: the host of a visible plan');
select is((select count(*)::int from public.get_public_profiles(array[tests.user_id('host_banned')])), 0,
  'get_public_profiles: not a banned host');

-- viewer has a pending request on 'Active host plan' (joined above); member_ok is approved there.
select is((select count(*)::int from public.get_public_profiles(array[tests.user_id('member_ok')])), 0,
  'get_public_profiles: a requester does not get the plan''s approved members');

select tests.authenticate_as('co_a');
select is((select count(*)::int from public.get_public_profiles(array[tests.user_id('co_b')])), 1,
  'control: approved co-members see each other');
select is((public.cancel_membership(tests.plan_id('Co plan'), null)).status::text, 'cancelled',
  'co_a leaves the plan');
select is((select count(*)::int from public.get_public_profiles(array[tests.user_id('co_b')])), 0,
  'get_public_profiles: a member who cancelled loses the co-member relationship');

select tests.authenticate_as('member_m_two');
select is((select count(*)::int from public.get_public_profiles(array[tests.user_id('member_m')])), 0,
  'get_public_profiles: co-members of a banned host''s plan are no longer related');

select tests.authenticate_as('host_ok');
select is((select count(*)::int from public.get_public_profiles(array[tests.user_id('viewer')])), 1,
  'get_public_profiles: host sees a requester');
select is((select count(*)::int from public.get_public_profiles(array[tests.user_id('hidden_f')])), 0,
  'get_public_profiles: hide_from_men requester hidden from a male host');
select tests.clear_authentication();
update public.profiles set hide_from_men = false where id = tests.user_id('hidden_f');
select tests.authenticate_as('host_ok');
select is((select count(*)::int from public.get_public_profiles(array[tests.user_id('hidden_f')])), 1,
  'get_public_profiles: ... and visible once she turns hide_from_men off');

-- ======================================== 3. name rules ========================================
select tests.authenticate_as('viewer_f');
select throws_ok($$ update public.profiles set first_name = 'Ayesha2' where id = auth.uid() $$, '23514', null,
  'first_name: digits refused on direct UPDATE');
select throws_ok($$ update public.profiles set first_name = '+92 300 1234567' where id = auth.uid() $$, '23514', null,
  'first_name: a phone number refused on direct UPDATE');
select throws_ok($$ update public.profiles set first_name = 'me@example.com' where id = auth.uid() $$, '23514', null,
  'first_name: an email address refused on direct UPDATE');
select throws_ok($$ update public.profiles set first_name = '<b>Ayesha</b>' where id = auth.uid() $$, '23514', null,
  'first_name: markup refused on direct UPDATE');
select throws_ok($$ update public.profiles set first_name = repeat('a', 51) where id = auth.uid() $$, '23514', null,
  'first_name: more than 50 characters refused');
select throws_ok($$ update public.profiles set last_initial = '7' where id = auth.uid() $$, '23514', null,
  'last_initial: a digit refused on direct UPDATE');
select throws_ok($$ update public.profiles set last_initial = '.' where id = auth.uid() $$, '23514', null,
  'last_initial: punctuation refused on direct UPDATE');
select is(tests.rows_affected($$ update public.profiles set first_name = 'Mary-Jane O''Neil', last_initial = 'K' where id = auth.uid() $$), 1,
  'first_name: letters, spaces, hyphens and apostrophes accepted');
select is(tests.rows_affected($$ update public.profiles set first_name = 'عائشہ', last_initial = 'ع' where id = auth.uid() $$), 1,
  'first_name: Urdu names accepted');
select tests.clear_authentication();
select is(
  (select count(*)::int from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname in ('profiles_first_name_format', 'profiles_last_initial_format')
      and convalidated),
  2, 'name checks are validated');

-- ======================================== 4. can_host_plan on publish and moves ================
select tests.create_plan('Draft to publish', 'drafter', 'family', p_status => 'draft');
select tests.create_plan('Draft control', 'drafter', 'family', p_status => 'draft');
select tests.create_plan('Draft to cancel', 'drafter', 'family', p_status => 'draft');
select tests.create_plan('Live plan', 'drafter', 'family');

select tests.authenticate_as('drafter');
select is(tests.rows_affected($$ update public.plans set status = 'published' where id = tests.plan_id('Draft control') $$), 1,
  'publish: an eligible host can publish a draft');
select throws_ok(
  $$ update public.plans set city_id = (select id from public.cities where slug = 'closed-town') where id = tests.plan_id('Live plan') $$,
  '42501', 'host_not_allowed', 'move: a plan cannot move to a city that is not live');
select throws_ok(
  $$ update public.plans set category_id = (select id from public.categories where slug = 'closed-cat') where id = tests.plan_id('Draft to publish') $$,
  '42501', 'host_not_allowed', 'move: a draft cannot move to a category that is not live');
select is(tests.rows_affected($$ update public.plans set city_id = (select id from public.cities where slug = 'review-town') where id = tests.plan_id('Live plan') $$), 1,
  'move: a plan can move to another live city');
select is(tests.rows_affected($$ update public.profiles set is_18_confirmed = false where id = auth.uid() $$), 1,
  'the host clears their 18+ confirmation');
select throws_ok($$ update public.plans set status = 'published' where id = tests.plan_id('Draft to publish') $$,
  '42501', 'host_not_allowed', 'publish: refused once is_18_confirmed is cleared');
select is(tests.rows_affected($$ update public.plans set status = 'cancelled' where id = tests.plan_id('Draft to cancel') $$), 1,
  'cancel: a draft can still be cancelled');

select tests.clear_authentication();
select is((select status::text from public.plans where id = tests.plan_id('Draft to publish')), 'draft',
  'the refused draft is still a draft');
select is((select c.slug from public.plans p join public.cities c on c.id = p.city_id where p.id = tests.plan_id('Live plan')), 'review-town',
  'the refused move left the city unchanged');

select * from finish();
rollback;
