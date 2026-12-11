-- decide_request, cancel_membership, promote_waitlist (and automatic waitlist promotion).
begin;
select plan(39);

select tests.create_user('host', 'male');
select tests.create_user('admin', 'male', 'admin');
select tests.create_user('male', 'male');
select tests.create_user('female', 'female');
select tests.create_user('u1', 'female');
select tests.create_user('u2', 'male');
select tests.create_user('u3', 'female');
select tests.create_user('u4', 'male');
select tests.create_user('u5', 'male');
select tests.create_user('u6', 'female');
select tests.create_user('u7', 'male');
select tests.create_user('u8', 'male');

-- Approval plan with 2 spots: u1, u2 requested; u3, u4 waitlisted (in that order).
select tests.create_plan('Approval', 'host', 'family', p_capacity => 2);
do $$
declare k text;
begin
  foreach k in array array['u1', 'u2', 'u3', 'u4'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', tests.user_id(k))::text, true);
    perform public.join_plan(tests.plan_id('Approval'));
  end loop;
  perform set_config('request.jwt.claims', '', true);
end;
$$;

select results_eq(
  $$ select status::text from public.plan_members where plan_id = tests.plan_id('Approval') and role = 'member'
     order by requested_at $$,
  $$ values ('requested'), ('requested'), ('waitlisted'), ('waitlisted') $$,
  'fixture: two requested, two waitlisted');

-- ======================================== decide_request ======================================
select tests.authenticate_as_anon();
select throws_ok($$ select public.decide_request(tests.member_id('Approval', 'u1'), true) $$, '42501', null,
  'decide_request: anon cannot execute');

select tests.authenticate_as('host');
select throws_ok($$ select public.decide_request(null, true) $$, '22023', 'invalid_input', 'decide_request: null member id');
select throws_ok($$ select public.decide_request(tests.member_id('Approval', 'u1'), null) $$, '22023', 'invalid_input',
  'decide_request: null decision');
select throws_ok($$ select public.decide_request(gen_random_uuid(), true) $$, 'P0002', 'member_not_found',
  'decide_request: unknown membership');

select tests.authenticate_as('male');
select throws_ok($$ select public.decide_request(tests.member_id('Approval', 'u1'), true) $$, 'P0002', 'member_not_found',
  'decide_request: other male user cannot decide (and learns nothing)');
select tests.authenticate_as('female');
select throws_ok($$ select public.decide_request(tests.member_id('Approval', 'u1'), true) $$, 'P0002', 'member_not_found',
  'decide_request: other female user cannot decide');
select tests.authenticate_as('u1');
select throws_ok($$ select public.decide_request(tests.member_id('Approval', 'u1'), true) $$, 'P0002', 'member_not_found',
  'decide_request: a member cannot approve themself');

select tests.authenticate_as('host');
select is((public.decide_request(tests.member_id('Approval', 'u1'), true)).status::text, 'approved',
  'decide_request: host approves a request');
select ok((select decided_at is not null from public.plan_members where id = tests.member_id('Approval', 'u1')),
  'decide_request: decided_at is recorded');
select throws_ok($$ select public.decide_request(tests.member_id('Approval', 'u1'), false) $$, 'P0001', 'invalid_state',
  'decide_request: only requested memberships can be decided');
select throws_ok($$ select public.decide_request(tests.member_id('Approval', 'u3'), true) $$, 'P0001', 'invalid_state',
  'decide_request: waitlisted members cannot be approved past capacity');
select throws_ok(
  $$ select public.decide_request((select id from public.plan_members where plan_id = tests.plan_id('Approval') and role = 'host'), false) $$,
  'P0001', 'invalid_state', 'decide_request: the host row cannot be decided');

select is((public.decide_request(tests.member_id('Approval', 'u2'), false)).status::text, 'declined',
  'decide_request: host declines a request');
select tests.clear_authentication();
select is(tests.member_status('Approval', 'u3'), 'requested',
  'decline frees the spot: oldest waitlisted (u3) is promoted to requested');
select is(tests.member_status('Approval', 'u4'), 'waitlisted', 'decline: u4 keeps waiting');
select results_eq(
  $$ select spots_taken, waitlist_count, status::text from public.plans where id = tests.plan_id('Approval') $$,
  $$ values (2, 1, 'full') $$, 'decline: counters stay consistent');

select tests.authenticate_as('admin');
select is((public.decide_request(tests.member_id('Approval', 'u3'), true)).status::text, 'approved',
  'decide_request: admin can decide');

-- ======================================== cancel_membership ===================================
select tests.authenticate_as_anon();
select throws_ok($$ select public.cancel_membership(tests.plan_id('Approval'), null) $$, '42501', null,
  'cancel_membership: anon cannot execute');

select tests.authenticate_as('u1');
select throws_ok($$ select public.cancel_membership(null, null) $$, '22023', 'invalid_input', 'cancel_membership: null plan id');
select throws_ok($$ select public.cancel_membership(tests.plan_id('Approval'), repeat('x', 501)) $$, '22023', 'invalid_input',
  'cancel_membership: reason longer than 500 chars rejected');
select is((public.cancel_membership(tests.plan_id('Approval'), '  Exam came up  ')).status::text, 'cancelled',
  'cancel_membership: approved member cancels');
select is((select cancel_reason from public.plan_members where id = tests.member_id('Approval', 'u1')), 'Exam came up',
  'cancel_membership: reason is trimmed and stored');
select throws_ok($$ select public.cancel_membership(tests.plan_id('Approval'), null) $$, 'P0001', 'invalid_state',
  'cancel_membership: cannot cancel twice');

select tests.clear_authentication();
select is(tests.member_status('Approval', 'u4'), 'requested', 'cancel frees the spot: u4 is promoted');

select tests.authenticate_as('male');
select throws_ok($$ select public.cancel_membership(tests.plan_id('Approval'), null) $$, 'P0002', 'membership_not_found',
  'cancel_membership: non-member');
select tests.authenticate_as('female');
select throws_ok($$ select public.cancel_membership(gen_random_uuid(), null) $$, 'P0002', 'membership_not_found',
  'cancel_membership: unknown plan');
select tests.authenticate_as('host');
select throws_ok($$ select public.cancel_membership(tests.plan_id('Approval'), null) $$, 'P0001', 'host_cannot_leave',
  'cancel_membership: host cannot leave (cancel the plan instead)');

-- A waitlisted member cancelling does not promote anyone.
select tests.clear_authentication();
select tests.create_plan('Tiny', 'host', 'family', p_capacity => 1, p_join_mode => 'open');
do $$
declare k text;
begin
  foreach k in array array['u5', 'u6', 'u7', 'u8'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', tests.user_id(k))::text, true);
    perform public.join_plan(tests.plan_id('Tiny'));
  end loop;
  perform set_config('request.jwt.claims', '', true);
end;
$$;
select tests.authenticate_as('u7');
select is((public.cancel_membership(tests.plan_id('Tiny'), null)).status::text, 'cancelled', 'cancel_membership: waitlisted member leaves');
select tests.clear_authentication();
select results_eq(
  $$ select spots_taken, waitlist_count from public.plans where id = tests.plan_id('Tiny') $$,
  $$ values (1, 2) $$, 'cancel_membership: leaving the waitlist promotes nobody');

-- ======================================== promote_waitlist ====================================
-- Suspended waitlisted users are skipped.
update public.profiles set status = 'suspended' where id = tests.user_id('u6');

select tests.authenticate_as('host');
update public.plans set capacity = 3 where id = tests.plan_id('Tiny');
select is((select waitlist_count from public.plans where id = tests.plan_id('Tiny')), 2,
  'promote_waitlist: raising capacity alone does not promote');

select tests.authenticate_as('male');
select throws_ok($$ select public.promote_waitlist(tests.plan_id('Tiny')) $$, '42501', 'forbidden',
  'promote_waitlist: a non-host who can see the plan is forbidden');
select tests.authenticate_as('female');
select throws_ok($$ select public.promote_waitlist(tests.plan_id('Tiny')) $$, '42501', 'forbidden',
  'promote_waitlist: other female user is forbidden');
select tests.authenticate_as_anon();
select throws_ok($$ select public.promote_waitlist(tests.plan_id('Tiny')) $$, '42501', null,
  'promote_waitlist: anon cannot execute');
select tests.authenticate_as('host');
select throws_ok($$ select public.promote_waitlist(null) $$, '22023', 'invalid_input', 'promote_waitlist: null plan id');
select throws_ok($$ select public.promote_waitlist(gen_random_uuid()) $$, 'P0002', 'plan_not_found', 'promote_waitlist: unknown plan');

select is(public.promote_waitlist(tests.plan_id('Tiny')), 1, 'promote_waitlist: host promotes the eligible waitlisted member');
select tests.clear_authentication();
select is(tests.member_status('Tiny', 'u8'), 'approved', 'promote_waitlist: open plan -> promoted member is approved');
select is(tests.member_status('Tiny', 'u6'), 'waitlisted', 'promote_waitlist: suspended user is skipped');

select * from finish();
rollback;
