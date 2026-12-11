-- Acceptance (§3.5): a women_only plan is invisible to a male user through every table, view and
-- RPC; men_only likewise for a female user. Also checked across the demo seed data.
begin;
select plan(25);

select tests.create_user('host_f', 'female');
select tests.create_user('host_m', 'male');
select tests.create_user('member_f', 'female');
select tests.create_user('member_m', 'male');
select tests.create_user('male', 'male');
select tests.create_user('female', 'female');

select tests.create_plan('Women only', 'host_f', 'women_only');
select tests.create_plan('Men only', 'host_m', 'men_only');
select tests.add_member('Women only', 'member_f', 'requested');
select tests.add_member('Men only', 'member_m', 'requested');

-- ======================================== male user vs women_only =============================
select tests.authenticate_as('male');
select is((select count(*)::int from public.plans where id = tests.plan_id('Women only')), 0,
  'male: women_only plan not in plans');
select is((select count(*)::int from public.plans where audience = 'women_only'), 0,
  'male: no women_only plan at all in plans (fixtures + seed)');
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('Women only')), 0,
  'male: women_only plan not reachable through plan_members');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Women only')), 0,
  'male: women_only plan not reachable through plan_private');
select is(
  (select count(*)::int from public.public_profiles pp
    where pp.id in (select m.user_id from public.plan_members m where m.plan_id = tests.plan_id('Women only'))),
  0, 'male: women_only roster not reachable through public_profiles');
select throws_ok($$ select public.join_plan(tests.plan_id('Women only')) $$, 'P0002', 'plan_not_found',
  'male: join_plan reports plan_not_found');
select throws_ok($$ select public.promote_waitlist(tests.plan_id('Women only')) $$, 'P0002', 'plan_not_found',
  'male: promote_waitlist reports plan_not_found');
select throws_ok($$ select public.cancel_membership(tests.plan_id('Women only'), null) $$, 'P0002', 'membership_not_found',
  'male: cancel_membership reveals nothing');
select throws_ok($$ select public.decide_request(tests.member_id('Women only', 'member_f'), true) $$, 'P0002', 'member_not_found',
  'male: decide_request reveals nothing');

-- ======================================== female user vs men_only =============================
select tests.authenticate_as('female');
select is((select count(*)::int from public.plans where id = tests.plan_id('Men only')), 0,
  'female: men_only plan not in plans');
select is((select count(*)::int from public.plans where audience = 'men_only'), 0,
  'female: no men_only plan at all in plans (fixtures + seed)');
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('Men only')), 0,
  'female: men_only plan not reachable through plan_members');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Men only')), 0,
  'female: men_only plan not reachable through plan_private');
select throws_ok($$ select public.join_plan(tests.plan_id('Men only')) $$, 'P0002', 'plan_not_found',
  'female: join_plan reports plan_not_found');
select throws_ok($$ select public.promote_waitlist(tests.plan_id('Men only')) $$, 'P0002', 'plan_not_found',
  'female: promote_waitlist reports plan_not_found');
select throws_ok($$ select public.decide_request(tests.member_id('Men only', 'member_m'), true) $$, 'P0002', 'member_not_found',
  'female: decide_request reveals nothing');

-- ======================================== same-gender users do see them =======================
select tests.authenticate_as('female');
select is((select count(*)::int from public.plans where id = tests.plan_id('Women only')), 1,
  'female: sees the women_only plan');
select tests.authenticate_as('male');
select is((select count(*)::int from public.plans where id = tests.plan_id('Men only')), 1,
  'male: sees the men_only plan');

-- ======================================== the RPC error is indistinguishable =================
select tests.authenticate_as('male');
select throws_ok($$ select public.join_plan(gen_random_uuid()) $$, 'P0002', 'plan_not_found',
  'male: a random id gives the same error as a hidden women_only plan');

-- ======================================== audience can't be dodged ============================
-- A host cannot flip a published plan to another audience to smuggle members in.
select tests.authenticate_as('host_f');
select throws_ok($$ update public.plans set audience = 'family' where id = tests.plan_id('Women only') $$, '22023', 'audience_locked',
  'audience is locked once published');
-- A user cannot change their gender to see the other side's plans.
select tests.authenticate_as('male');
select throws_ok($$ update public.profiles set gender = 'female' where id = auth.uid() $$, '42501', 'gender_locked',
  'gender cannot be self-changed');
-- Approving a member whose gender doesn't match the audience is refused even if a row exists.
select tests.clear_authentication();
select tests.add_member('Women only', 'male', 'requested');
select tests.authenticate_as('host_f');
select throws_ok($$ select public.decide_request(tests.member_id('Women only', 'male'), true) $$, 'P0001', 'member_not_eligible',
  'decide_request: audience re-checked on approval');
-- ... and even with a stray APPROVED row (e.g. gender corrected by an admin after approval),
-- the male user still cannot see the plan, the meeting point or the roster.
select tests.clear_authentication();
select tests.add_member('Women only', 'member_m', 'approved');
select tests.authenticate_as('member_m');
select is((select count(*)::int from public.plans where id = tests.plan_id('Women only')), 0,
  'male with a stray approved row still cannot see the women_only plan');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Women only')), 0,
  'male with a stray approved row still cannot see the meeting point');
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('Women only') and user_id <> auth.uid()), 0,
  'male with a stray approved row still cannot see the roster');

select tests.clear_authentication();
select * from finish();
rollback;
