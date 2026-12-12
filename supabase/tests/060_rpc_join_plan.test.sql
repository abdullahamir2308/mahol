-- join_plan: auth and input validation, eligibility, audience, idempotency, capacity, waitlist.
-- Real multi-connection concurrency is proven separately by
-- packages/db/test/integration/join-plan-concurrency.test.ts (see packages/db/README.md).
begin;
select plan(28);

select tests.create_user('host', 'male');
select tests.create_user('host_f', 'female');
select tests.create_user('male', 'male');
select tests.create_user('female', 'female');
select tests.create_user('nogender', null, 'user', false);
select tests.create_user('suspended', 'male');
update public.profiles set status = 'suspended' where id = tests.user_id('suspended');

select tests.create_plan('Open family', 'host', 'family', p_capacity => 2, p_join_mode => 'open');
select tests.create_plan('Approval family', 'host', 'family', p_capacity => 5);
select tests.create_plan('Men plan', 'host', 'men_only');
select tests.create_plan('Women plan', 'host_f', 'women_only');
select tests.create_plan('Draft plan', 'host', 'family', p_status => 'draft');
select tests.create_plan('Cancelled plan', 'host', 'family', p_status => 'cancelled');
select tests.create_plan('Past plan', 'host', 'family', p_starts_at => now() - interval '1 hour');

-- ======================================== auth + input ========================================
select tests.authenticate_as_anon();
select throws_ok($$ select public.join_plan(tests.plan_id('Open family')) $$, '42501', null,
  'join_plan: anon cannot execute');

select set_config('role', 'authenticated', true);
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select set_config('request.jwt.claim.sub', '', true);
select throws_ok($$ select public.join_plan(tests.plan_id('Open family')) $$, '42501', 'not_authenticated',
  'join_plan: a token without a subject is rejected');

select tests.authenticate_as('male');
select throws_ok($$ select public.join_plan(null) $$, '22023', 'invalid_input', 'join_plan: null plan id rejected');
select throws_ok($$ select public.join_plan(gen_random_uuid()) $$, 'P0002', 'plan_not_found', 'join_plan: unknown plan');

select tests.authenticate_as('nogender');
select throws_ok($$ select public.join_plan(tests.plan_id('Open family')) $$, 'P0001', 'profile_incomplete',
  'join_plan: profile must have gender and 18+ confirmation');
select tests.authenticate_as('suspended');
select throws_ok($$ select public.join_plan(tests.plan_id('Open family')) $$, '42501', 'account_inactive',
  'join_plan: suspended accounts cannot join');

-- ======================================== audience + status ===================================
select tests.authenticate_as('male');
select throws_ok($$ select public.join_plan(tests.plan_id('Women plan')) $$, 'P0002', 'plan_not_found',
  'join_plan: male user gets plan_not_found for a women_only plan (existence not revealed)');
select throws_ok($$ select public.join_plan(tests.plan_id('Draft plan')) $$, 'P0002', 'plan_not_found',
  'join_plan: drafts are invisible');
select throws_ok($$ select public.join_plan(tests.plan_id('Cancelled plan')) $$, 'P0001', 'plan_not_joinable',
  'join_plan: cancelled plans cannot be joined');
select throws_ok($$ select public.join_plan(tests.plan_id('Past plan')) $$, 'P0001', 'plan_started',
  'join_plan: plans that already started cannot be joined');
select tests.authenticate_as('female');
select throws_ok($$ select public.join_plan(tests.plan_id('Men plan')) $$, 'P0002', 'plan_not_found',
  'join_plan: female user gets plan_not_found for a men_only plan');
select tests.authenticate_as('host');
select throws_ok($$ select public.join_plan(tests.plan_id('Open family')) $$, 'P0001', 'already_host',
  'join_plan: host cannot join own plan');

select tests.clear_authentication();
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('Women plan') and user_id = tests.user_id('male')), 0,
  'join_plan: no membership row was written for the male user on the women_only plan');

-- ======================================== join modes + idempotency ============================
select tests.authenticate_as('male');
select is((public.join_plan(tests.plan_id('Open family'))).status::text, 'approved', 'join_plan: open plan -> approved');
select is((public.join_plan(tests.plan_id('Approval family'))).status::text, 'requested', 'join_plan: approval plan -> requested');
select is((public.join_plan(tests.plan_id('Men plan'))).status::text, 'requested', 'join_plan: male user joins men_only');
select is((public.join_plan(tests.plan_id('Approval family'))).id, tests.member_id('Approval family', 'male'),
  'join_plan: calling again returns the same membership (idempotent)');
select tests.authenticate_as('female');
select is((public.join_plan(tests.plan_id('Women plan'))).status::text, 'requested', 'join_plan: female user joins women_only');
select is((public.join_plan(tests.plan_id('Open family'))).status::text, 'approved', 'join_plan: second open spot -> approved');

select tests.clear_authentication();
select is((select status::text from public.plans where id = tests.plan_id('Open family')), 'full',
  'join_plan: plan flips to full at capacity');

select tests.create_user('late', 'female');
select tests.authenticate_as('late');
select is((public.join_plan(tests.plan_id('Open family'))).status::text, 'waitlisted', 'join_plan: no spot left -> waitlisted');

-- declined/removed users cannot rejoin; cancelled users can (back of the queue)
select tests.clear_authentication();
update public.plan_members set status = 'declined' where id = tests.member_id('Approval family', 'male');
select tests.authenticate_as('male');
select throws_ok($$ select public.join_plan(tests.plan_id('Approval family')) $$, '42501', 'join_not_allowed',
  'join_plan: a declined user cannot request again');
select tests.clear_authentication();
update public.plan_members set status = 'cancelled' where id = tests.member_id('Men plan', 'male');
select tests.authenticate_as('male');
select is((public.join_plan(tests.plan_id('Men plan'))).status::text, 'requested', 'join_plan: a cancelled member can rejoin');
select is((select cancel_reason from public.plan_members where id = tests.member_id('Men plan', 'male')), null,
  'join_plan: rejoining clears the old cancel reason');

-- ======================================== capacity: 50 joins on a 10-spot plan ================
-- Single-session simulation (pgTAP cannot open parallel sessions); the Vitest integration test
-- repeats this with 50 parallel connections.
select tests.clear_authentication();
select tests.create_plan('Ten spots', 'host', 'family', p_capacity => 10);
select tests.create_plan('Ten open spots', 'host', 'family', p_capacity => 10, p_join_mode => 'open');
do $$
declare
  i int;
  v_uid uuid;
begin
  for i in 1..50 loop
    v_uid := tests.create_user('joiner_' || i, case when i % 2 = 0 then 'male' else 'female' end::public.gender);
    perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', v_uid::text, true);
    perform public.join_plan(tests.plan_id('Ten spots'));
    perform public.join_plan(tests.plan_id('Ten open spots'));
  end loop;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

select results_eq(
  $$ select status::text, count(*)::int from public.plan_members
     where plan_id = tests.plan_id('Ten spots') and role = 'member' group by status order by status::text $$,
  $$ values ('requested', 10), ('waitlisted', 40) $$,
  'capacity: 50 joins on a 10-spot approval plan -> 10 requested, 40 waitlisted');
select results_eq(
  $$ select status::text, count(*)::int from public.plan_members
     where plan_id = tests.plan_id('Ten open spots') and role = 'member' group by status order by status::text $$,
  $$ values ('approved', 10), ('waitlisted', 40) $$,
  'capacity: 50 joins on a 10-spot open plan -> 10 approved, 40 waitlisted');
select results_eq(
  $$ select spots_taken, waitlist_count, status::text from public.plans where id = tests.plan_id('Ten spots') $$,
  $$ values (10, 40, 'full') $$,
  'capacity: counters and status are consistent');
select is(
  (select array_agg(u.raw_user_meta_data ->> 'test_key' order by m.requested_at)
     from public.plan_members m join auth.users u on u.id = m.user_id
    where m.plan_id = tests.plan_id('Ten spots') and m.status = 'requested'),
  (select array_agg('joiner_' || i order by i) from generate_series(1, 10) i),
  'capacity: the first 10 joiners got the spots (first come, first served)');

select * from finish();
rollback;
