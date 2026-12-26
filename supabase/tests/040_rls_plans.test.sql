-- RLS for plans: audience visibility matrix, insert/update/delete by role, guard triggers.
-- Roles: owner (host), other male user, other female user, unknown-gender user, anon, admin.
begin;
select plan(55);
update public.cities set is_live = false where slug = 'rawalpindi';

select tests.create_user('host_f', 'female');
select tests.create_user('host_m', 'male');
select tests.create_user('male', 'male');
select tests.create_user('female', 'female');
select tests.create_user('nogender', null, 'user', false);
select tests.create_user('admin', 'male', 'admin');
select tests.create_user('suspended', 'male');
update public.profiles set status = 'suspended' where id = tests.user_id('suspended');

select tests.create_plan('WWW', 'host_f', 'women_only');
select tests.create_plan('MMM', 'host_m', 'men_only');
select tests.create_plan('FFF', 'host_m', 'family', p_capacity => 3);
select tests.create_plan('DDD', 'host_f', 'family', p_status => 'draft');
select tests.add_member('FFF', 'male', 'approved');

-- ======================================== select (audience matrix) ============================
select tests.authenticate_as('male');
select is((select array_agg(title order by title) from public.plans where title in ('WWW', 'MMM', 'FFF', 'DDD')), array['FFF', 'MMM'],
  'plans: male user sees men_only + family, never women_only or drafts');
select is((select count(*)::int from public.plans where audience = 'women_only'), 0,
  'plans: male user sees zero women_only plans');

select tests.authenticate_as('female');
select is((select array_agg(title order by title) from public.plans where title in ('WWW', 'MMM', 'FFF', 'DDD')), array['FFF', 'WWW'],
  'plans: female user sees women_only + family, never men_only or drafts');
select is((select count(*)::int from public.plans where audience = 'men_only'), 0,
  'plans: female user sees zero men_only plans');

select tests.authenticate_as('nogender');
select is((select array_agg(title order by title) from public.plans where title in ('WWW', 'MMM', 'FFF', 'DDD')), array['FFF'],
  'plans: unknown-gender user sees family plans only');

select tests.authenticate_as('host_f');
select is((select array_agg(title order by title) from public.plans where title in ('WWW', 'MMM', 'FFF', 'DDD')), array['DDD', 'FFF', 'WWW'],
  'plans: female host sees own draft, family and women_only');

select tests.authenticate_as('host_m');
select is((select array_agg(title order by title) from public.plans where title in ('WWW', 'MMM', 'FFF', 'DDD')), array['FFF', 'MMM'],
  'plans: male host sees own plans and family; not women_only');

select tests.authenticate_as('admin');
select is((select array_agg(title order by title) from public.plans where title in ('WWW', 'MMM', 'FFF', 'DDD')), array['DDD', 'FFF', 'MMM', 'WWW'],
  'plans: admin sees every plan');

select tests.authenticate_as_anon();
select throws_ok($$ select * from public.plans $$, '42501', null, 'plans: anon has no access');

-- ======================================== insert ==============================================
select tests.authenticate_as('male');
select lives_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, status)
     values (auth.uid(), (select id from public.categories where slug = 'sports'),
             (select id from public.cities where slug = 'lahore'), 'Male men_only', now() + interval '2 days', 5, 'men_only', 'published') $$,
  'plans insert: male user can host a men_only plan');
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('Male men_only') and role = 'host' and status = 'approved'), 1,
  'plans insert: the host membership row is created automatically');
select lives_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (auth.uid(), (select id from public.categories where slug = 'sports'),
             (select id from public.cities where slug = 'lahore'), 'Male family', now() + interval '2 days', 5, 'family') $$,
  'plans insert: male user can host a family plan');
select throws_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (auth.uid(), (select id from public.categories where slug = 'sports'),
             (select id from public.cities where slug = 'lahore'), 'Male women_only', now() + interval '2 days', 5, 'women_only') $$,
  '42501', null, 'plans insert: male user cannot host a women_only plan');
select throws_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (tests.user_id('female'), (select id from public.categories where slug = 'sports'),
             (select id from public.cities where slug = 'lahore'), 'Spoofed host', now() + interval '2 days', 5, 'family') $$,
  '42501', null, 'plans insert: cannot create a plan for another host');
select throws_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (auth.uid(), (select id from public.categories where slug = 'sports'),
             (select id from public.cities where slug = 'rawalpindi'), 'Inactive city', now() + interval '2 days', 5, 'family') $$,
  '42501', null, 'plans insert: cannot create in a city that is not live');
select throws_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (auth.uid(), (select id from public.categories where slug = 'sports'),
             (select id from public.cities where slug = 'lahore'), 'Mixed', now() + interval '2 days', 5, 'mixed') $$,
  '23514', null, 'plans insert: mixed audience is disabled');
select throws_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (auth.uid(), (select id from public.categories where slug = 'sports'),
             (select id from public.cities where slug = 'lahore'), 'Past', now() - interval '1 hour', 5, 'family') $$,
  '22023', 'starts_in_past', 'plans insert: start time must be in the future');
select throws_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, status)
     values (auth.uid(), (select id from public.categories where slug = 'sports'),
             (select id from public.cities where slug = 'lahore'), 'Full', now() + interval '2 days', 5, 'family', 'cancelled') $$,
  '22023', 'invalid_status', 'plans insert: only draft or published');
select is(
  (select spots_taken from public.plans where title = 'Male men_only'), 0,
  'plans insert: spots_taken starts at zero');

select tests.authenticate_as('female');
select lives_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (auth.uid(), (select id from public.categories where slug = 'womens-circles'),
             (select id from public.cities where slug = 'peshawar'), 'Female women_only', now() + interval '2 days', 5, 'women_only') $$,
  'plans insert: female user can host a women_only plan');
select throws_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (auth.uid(), (select id from public.categories where slug = 'sports'),
             (select id from public.cities where slug = 'lahore'), 'Female men_only', now() + interval '2 days', 5, 'men_only') $$,
  '42501', null, 'plans insert: female user cannot host a men_only plan');

select tests.authenticate_as('nogender');
select throws_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (auth.uid(), (select id from public.categories where slug = 'sports'),
             (select id from public.cities where slug = 'lahore'), 'No gender', now() + interval '2 days', 5, 'family') $$,
  '42501', null, 'plans insert: incomplete profile cannot host');

select tests.authenticate_as('suspended');
select throws_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (auth.uid(), (select id from public.categories where slug = 'sports'),
             (select id from public.cities where slug = 'lahore'), 'Suspended', now() + interval '2 days', 5, 'family') $$,
  '42501', null, 'plans insert: suspended user cannot host');

select tests.authenticate_as_anon();
select throws_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (gen_random_uuid(), (select id from public.categories where slug = 'sports'),
             (select id from public.cities where slug = 'lahore'), 'Anon', now() + interval '2 days', 5, 'family') $$,
  '42501', null, 'plans insert: anon cannot insert');

-- ======================================== update ==============================================
select tests.authenticate_as('host_m');
select is(tests.rows_affected($$ update public.plans set title = 'FFF renamed' where id = tests.plan_id('FFF') $$), 1,
  'plans update: host updates own plan');
select is(tests.rows_affected($$ update public.plans set title = 'W hacked' where id = tests.plan_id('WWW') $$), 0,
  'plans update: host cannot update a plan they do not own');
select throws_ok($$ update public.plans set spots_taken = 0 where id = tests.plan_id('FFF renamed') $$, '42501', 'protected_column',
  'plans update: spots_taken is read-only');
select throws_ok($$ update public.plans set host_id = tests.user_id('male') where id = tests.plan_id('FFF renamed') $$, '42501', 'protected_column',
  'plans update: host_id is read-only');
select throws_ok($$ update public.plans set audience = 'men_only' where id = tests.plan_id('FFF renamed') $$, '22023', 'audience_locked',
  'plans update: audience is locked after publishing');
select throws_ok($$ update public.plans set status = 'draft' where id = tests.plan_id('FFF renamed') $$, '22023', 'invalid_status_transition',
  'plans update: cannot unpublish');
select throws_ok($$ update public.plans set capacity = 0 where id = tests.plan_id('MMM') $$, '23514', null,
  'plans update: capacity must be at least 1');
select is(tests.rows_affected($$ update public.plans set status = 'full' where id = tests.plan_id('FFF renamed') $$), 1,
  'plans update: host may write status full ...');
select is((select status::text from public.plans where id = tests.plan_id('FFF renamed')), 'published',
  '... but published/full is derived from occupancy');

select tests.authenticate_as('male');
select is(tests.rows_affected($$ update public.plans set title = 'Hacked' where id = tests.plan_id('FFF renamed') $$), 0,
  'plans update: member (male) cannot update someone else''s plan');
select is(tests.rows_affected($$ update public.plans set title = 'Hacked' where id = tests.plan_id('WWW') $$), 0,
  'plans update: male user cannot update a women_only plan');

select tests.authenticate_as('female');
select is(tests.rows_affected($$ update public.plans set title = 'Hacked' where id = tests.plan_id('WWW') $$), 0,
  'plans update: female non-host cannot update');

select tests.authenticate_as_anon();
select throws_ok($$ update public.plans set title = 'Hacked' $$, '42501', null, 'plans update: anon cannot update');

select tests.authenticate_as('host_f');
select is(tests.rows_affected($$ update public.plans set audience = 'women_only' where id = tests.plan_id('DDD') $$), 1,
  'plans update: audience can change while draft');
select is(tests.rows_affected($$ update public.plans set status = 'published' where id = tests.plan_id('DDD') $$), 1,
  'plans update: draft -> published');
select is(tests.rows_affected($$ update public.plans set status = 'cancelled' where id = tests.plan_id('DDD') $$), 1,
  'plans update: published -> cancelled');
select throws_ok($$ update public.plans set status = 'published' where id = tests.plan_id('DDD') $$, '22023', 'invalid_status_transition',
  'plans update: cancelled is terminal for hosts');

select tests.authenticate_as('admin');
select is(tests.rows_affected($$ update public.plans set title = 'WWW (moderated)' where id = tests.plan_id('WWW') $$), 1,
  'plans update: admin can update any plan');

select tests.clear_authentication();
select is((select title from public.plans where id = tests.plan_id('MMM')), 'MMM', 'plans update: denied updates left rows unchanged');

-- capacity can't drop below the spots already taken
select tests.add_member('FFF renamed', 'host_f', 'approved');
select tests.authenticate_as('host_m');
select throws_ok($$ update public.plans set capacity = 1 where id = tests.plan_id('FFF renamed') $$, '22023', 'capacity_below_taken',
  'plans update: capacity cannot go below spots taken');

-- ======================================== delete ==============================================
select tests.clear_authentication();
select tests.create_plan('DD2', 'host_f', 'women_only', p_status => 'draft');

select tests.authenticate_as('male');
select is(tests.rows_affected($$ delete from public.plans where id = tests.plan_id('MMM') $$), 0,
  'plans delete: non-host male cannot delete');
select tests.authenticate_as('female');
select is(tests.rows_affected($$ delete from public.plans where id = tests.plan_id('DD2') $$), 0,
  'plans delete: non-host female cannot delete');
select tests.authenticate_as('host_m');
select is(tests.rows_affected($$ delete from public.plans where id = tests.plan_id('FFF renamed') $$), 0,
  'plans delete: host cannot delete a published plan (cancel instead)');
select tests.authenticate_as('host_f');
select is(tests.rows_affected($$ delete from public.plans where id = tests.plan_id('DD2') $$), 1,
  'plans delete: host can delete own draft');
select tests.authenticate_as_anon();
select throws_ok($$ delete from public.plans $$, '42501', null, 'plans delete: anon cannot delete');
select tests.authenticate_as('admin');
select is(tests.rows_affected($$ delete from public.plans where id = tests.plan_id('MMM') $$), 1,
  'plans delete: admin can delete any plan');

-- ======================================== counters =============================================
select tests.clear_authentication();
select is((select spots_taken from public.plans where id = tests.plan_id('FFF renamed')), 2,
  'plans: spots_taken counts approved/requested members (host excluded)');
select tests.add_member('FFF renamed', 'female', 'requested');
select is((select status::text from public.plans where id = tests.plan_id('FFF renamed')), 'full',
  'plans: status flips to full at capacity');
update public.plan_members set status = 'cancelled' where id = tests.member_id('FFF renamed', 'female');
select is((select status::text from public.plans where id = tests.plan_id('FFF renamed')), 'published',
  'plans: status flips back to published when a spot frees up');
select throws_ok(
  $$ update public.plans set spots_taken = 99 where id = tests.plan_id('FFF renamed') $$,
  '22023', 'capacity_below_taken', 'plans: spots_taken can never exceed capacity (even for the owner role)');
select ok(exists (select 1 from pg_constraint where conname = 'plans_spots_within_capacity' and contype = 'c'),
  'plans: spots_taken <= capacity is also a CHECK constraint');

select * from finish();
rollback;
