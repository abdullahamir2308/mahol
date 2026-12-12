-- RLS for plan_private (exact meeting point) and plan_members.
-- Roles: host (owner), approved member, requested member, waitlisted member, other male user,
-- other female user, anon, admin.
begin;
select plan(41);

select tests.create_user('host', 'female');
select tests.create_user('approved', 'female');
select tests.create_user('requested', 'female');
select tests.create_user('waiting', 'female');
select tests.create_user('male', 'male');
select tests.create_user('female', 'female');
select tests.create_user('admin', 'male', 'admin');

select tests.create_plan('Women plan', 'host', 'women_only', p_capacity => 2);
select tests.add_member('Women plan', 'approved', 'approved');
select tests.add_member('Women plan', 'requested', 'requested');
select tests.add_member('Women plan', 'waiting', 'waitlisted');

-- A second plan by the same host without a plan_private row yet.
select tests.create_plan('Second plan', 'host', 'family');
delete from public.plan_private where plan_id = tests.plan_id('Second plan');

-- ======================================== plan_private: select ================================
select tests.authenticate_as('host');
select is((select meeting_point_text from public.plan_private where plan_id = tests.plan_id('Women plan')),
  'Exact spot for Women plan', 'plan_private: host reads the exact meeting point');
select tests.authenticate_as('approved');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Women plan')), 1,
  'plan_private: approved member reads the exact meeting point');
select tests.authenticate_as('requested');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Women plan')), 0,
  'plan_private: requested (not yet approved) member cannot read it');
select tests.authenticate_as('waiting');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Women plan')), 0,
  'plan_private: waitlisted member cannot read it');
select tests.authenticate_as('female');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Women plan')), 0,
  'plan_private: other female user cannot read it');
select tests.authenticate_as('male');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Women plan')), 0,
  'plan_private: other male user cannot read it');
select tests.authenticate_as('admin');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Women plan')), 1,
  'plan_private: admin can read it');
select tests.authenticate_as_anon();
select throws_ok($$ select * from public.plan_private $$, '42501', null, 'plan_private: anon has no access');

-- ======================================== plan_private: insert ================================
select tests.authenticate_as('female');
select throws_ok(
  $$ insert into public.plan_private (plan_id, meeting_point_text) values (tests.plan_id('Second plan'), 'Fake') $$,
  '42501', null, 'plan_private: non-host cannot insert');
select tests.authenticate_as('male');
select throws_ok(
  $$ insert into public.plan_private (plan_id, meeting_point_text) values (tests.plan_id('Second plan'), 'Fake') $$,
  '42501', null, 'plan_private: other male user cannot insert');
select tests.authenticate_as('host');
select lives_ok(
  $$ insert into public.plan_private (plan_id, meeting_point_text, maps_url)
     values (tests.plan_id('Second plan'), 'Gate 2', 'https://maps.google.com/?q=1,2') $$,
  'plan_private: host inserts for own plan');
select throws_ok(
  $$ update public.plan_private set maps_url = 'javascript:alert(1)' where plan_id = tests.plan_id('Second plan') $$,
  '23514', null, 'plan_private: maps_url must be https');

-- ======================================== plan_private: update ================================
select tests.authenticate_as('approved');
select is(tests.rows_affected($$ update public.plan_private set meeting_point_text = 'Hacked' where plan_id = tests.plan_id('Women plan') $$), 0,
  'plan_private: approved member cannot update');
select tests.authenticate_as('male');
select is(tests.rows_affected($$ update public.plan_private set meeting_point_text = 'Hacked' $$), 0,
  'plan_private: other male user cannot update');
select tests.authenticate_as('host');
select is(tests.rows_affected($$ update public.plan_private set meeting_point_text = 'Gate 3' where plan_id = tests.plan_id('Women plan') $$), 1,
  'plan_private: host updates');
select throws_ok(
  $$ update public.plan_private set plan_id = tests.plan_id('Second plan') where plan_id = tests.plan_id('Women plan') $$,
  '42501', 'protected_column', 'plan_private: plan_id is immutable');
select tests.authenticate_as('admin');
select is(tests.rows_affected($$ update public.plan_private set meeting_point_text = 'Gate 4' where plan_id = tests.plan_id('Women plan') $$), 1,
  'plan_private: admin updates');
select tests.authenticate_as_anon();
select throws_ok($$ update public.plan_private set meeting_point_text = 'x' $$, '42501', null, 'plan_private: anon cannot update');

-- ======================================== plan_private: delete ================================
select tests.authenticate_as('approved');
select is(tests.rows_affected($$ delete from public.plan_private where plan_id = tests.plan_id('Women plan') $$), 0,
  'plan_private: approved member cannot delete');
select tests.authenticate_as('female');
select is(tests.rows_affected($$ delete from public.plan_private $$), 0, 'plan_private: other female user cannot delete');
select tests.authenticate_as('host');
select is(tests.rows_affected($$ delete from public.plan_private where plan_id = tests.plan_id('Second plan') $$), 1,
  'plan_private: host deletes');
select tests.authenticate_as('admin');
select is(tests.rows_affected($$ delete from public.plan_private where plan_id = tests.plan_id('Women plan') $$), 1,
  'plan_private: admin deletes');

-- ======================================== plan_members: select ================================
select tests.authenticate_as('host');
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('Women plan')), 4,
  'plan_members: host sees every membership of their plan');
select tests.authenticate_as('approved');
select is((select array_agg(status::text order by status::text) from public.plan_members where plan_id = tests.plan_id('Women plan')),
  array['approved', 'approved'], 'plan_members: approved member sees the approved roster (incl. host) only');
select tests.authenticate_as('requested');
select is((select array_agg(status::text) from public.plan_members where plan_id = tests.plan_id('Women plan')),
  array['requested'], 'plan_members: requested member sees only their own row');
select tests.authenticate_as('waiting');
select is((select array_agg(status::text) from public.plan_members where plan_id = tests.plan_id('Women plan')),
  array['waitlisted'], 'plan_members: waitlisted member sees only their own row');
select tests.authenticate_as('female');
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('Women plan')), 0,
  'plan_members: other female user sees nothing');
select tests.authenticate_as('male');
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('Women plan')), 0,
  'plan_members: other male user sees nothing');
select tests.authenticate_as('admin');
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('Women plan')), 4,
  'plan_members: admin sees all');
select tests.authenticate_as_anon();
select throws_ok($$ select * from public.plan_members $$, '42501', null, 'plan_members: anon has no access');

-- ======================================== plan_members: writes only via RPC ===================
select tests.authenticate_as('female');
select throws_ok(
  $$ insert into public.plan_members (plan_id, user_id, status) values (tests.plan_id('Women plan'), auth.uid(), 'approved') $$,
  '42501', null, 'plan_members: users cannot insert directly');
select tests.authenticate_as('requested');
select throws_ok($$ update public.plan_members set status = 'approved' where user_id = auth.uid() $$,
  '42501', null, 'plan_members: member cannot self-approve');
select throws_ok($$ delete from public.plan_members where user_id = auth.uid() $$,
  '42501', null, 'plan_members: member cannot delete directly');
select tests.authenticate_as('host');
select throws_ok($$ update public.plan_members set status = 'approved' where plan_id = tests.plan_id('Women plan') $$,
  '42501', null, 'plan_members: host cannot update directly (use decide_request)');
select throws_ok($$ delete from public.plan_members where plan_id = tests.plan_id('Women plan') $$,
  '42501', null, 'plan_members: host cannot delete directly');
select tests.authenticate_as('male');
select throws_ok(
  $$ insert into public.plan_members (plan_id, user_id, status) values (tests.plan_id('Women plan'), auth.uid(), 'approved') $$,
  '42501', null, 'plan_members: male user cannot insert into a women_only plan');
select tests.authenticate_as('admin');
select throws_ok($$ update public.plan_members set status = 'removed' where user_id = tests.user_id('approved') $$,
  '42501', null, 'plan_members: even admins write through functions (no table grant)');
select tests.authenticate_as_anon();
select throws_ok($$ delete from public.plan_members $$, '42501', null, 'plan_members: anon cannot delete');

select tests.clear_authentication();
select is((select status::text from public.plan_members where id = tests.member_id('Women plan', 'requested')), 'requested',
  'plan_members: denied writes left rows unchanged');
select is((select spots_taken from public.plans where id = tests.plan_id('Women plan')), 2,
  'plan_members: approved + requested occupy spots, waitlisted does not');
select is((select waitlist_count from public.plans where id = tests.plan_id('Women plan')), 1,
  'plan_members: waitlist_count is maintained');

select * from finish();
rollback;
