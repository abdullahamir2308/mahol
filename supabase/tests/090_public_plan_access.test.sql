-- Logged-out plan access (get_public_plan, list_public_plan_previews) and the Women's circles rule.
begin;
select plan(52);

insert into public.cities (slug, name_en, name_ur, is_live) values ('test-town', 'Test Town', 'ٹیسٹ ٹاؤن', true);
-- Twelve open family plans in a city of their own, for the preview limit cap (not the demo seed's counts).
insert into public.cities (slug, name_en, name_ur, is_live) values ('cap-town', 'Cap Town', 'کیپ ٹاؤن', true);
update public.cities set is_live = false where slug = 'rawalpindi';
select set_config('tests.rawalpindi_id', (select id::text from public.cities where slug = 'rawalpindi'), true);

select tests.create_user('host_m', 'male');
select tests.create_user('host_f', 'female');
select tests.create_user('host_hidden', 'female');
select tests.create_user('male', 'male');
select tests.create_user('female', 'female');
select tests.create_user('nogender', null, 'user', false);
select tests.create_user('admin', 'male', 'admin');
select tests.create_user('joiner', 'male');
update public.profiles set hide_from_men = true where id = tests.user_id('host_hidden');

select tests.create_plan('Family open', 'host_m', 'family', p_capacity => 4, p_city_slug => 'test-town', p_starts_at => now() + interval '1 day');
select tests.create_plan('Family hidden host', 'host_hidden', 'family', p_city_slug => 'test-town', p_starts_at => now() + interval '2 days');
select tests.create_plan('Women secret', 'host_f', 'women_only', p_city_slug => 'test-town', p_starts_at => now() + interval '3 days');
select tests.create_plan('Men secret', 'host_m', 'men_only', p_city_slug => 'test-town', p_starts_at => now() + interval '4 days');
select tests.create_plan('Family draft', 'host_m', 'family', p_status => 'draft', p_city_slug => 'test-town');
select tests.create_plan('Family cancelled', 'host_m', 'family', p_status => 'cancelled', p_city_slug => 'test-town');
select tests.create_plan('Family completed', 'host_m', 'family', p_status => 'completed', p_city_slug => 'test-town',
  p_starts_at => now() - interval '2 days');
select tests.create_plan('Family past', 'host_m', 'family', p_city_slug => 'test-town', p_starts_at => now() - interval '1 hour');
select tests.create_plan('Family full', 'host_m', 'family', p_capacity => 1, p_city_slug => 'test-town', p_starts_at => now() + interval '5 days');
select tests.add_member('Family full', 'joiner', 'approved');
select tests.add_member('Family open', 'joiner', 'approved');
select tests.create_plan('Family 2', 'host_m', 'family', p_city_slug => 'test-town', p_starts_at => now() + interval '6 days');
select tests.create_plan('Family 3', 'host_m', 'family', p_city_slug => 'test-town', p_starts_at => now() + interval '7 days');
select tests.create_plan('Family Lahore', 'host_m', 'family', p_city_slug => 'lahore', p_starts_at => now() + interval '1 day');
select tests.create_plan('Cap ' || n, 'host_m', 'family', p_city_slug => 'cap-town', p_starts_at => now() + make_interval(days => n))
from generate_series(1, 12) as n;

-- ======================================== shape =================================================
select ok(pg_get_function_result('public.get_public_plan(uuid)'::regprocedure) !~* '(meeting_point|maps_url|description|host_id)',
  'get_public_plan never returns private or internal fields');
select ok(pg_get_function_result('public.list_public_plan_previews(uuid, integer)'::regprocedure) !~* '(meeting_point|maps_url|description|host_id)',
  'list_public_plan_previews never returns private or internal fields');
select ok(has_function_privilege('anon', 'public.get_public_plan(uuid)', 'execute')
  and has_function_privilege('anon', 'public.list_public_plan_previews(uuid, integer)', 'execute'),
  'anon can execute the public plan functions');
select ok(not has_table_privilege('anon', 'private.public_plan_cards', 'select')
  and not has_table_privilege('authenticated', 'private.public_plan_cards', 'select'),
  'the internal projection is not readable by API roles');

-- ======================================== anon: get_public_plan ================================
select tests.authenticate_as_anon();
select throws_ok($$ select * from public.plans $$, '42501', null, 'anon: base plans table stays closed');
select results_eq(
  $$ select restricted, title, category_slug, city_slug, capacity, spots_left, audience::text, host_first_name, host_last_initial
     from public.get_public_plan(tests.plan_id('Family open')) $$,
  $$ values (false, 'Family open', 'sports', 'test-town', 4, 3, 'family', 'Host M', null::text) $$,
  'anon: family plan returns the public fields incl. host name and spots_left');
select is((select area_name is null and ends_at is null from public.get_public_plan(tests.plan_id('Family open'))), true,
  'anon: family plan area/ends are passed through (null in this fixture)');
select is((select host_first_name from public.get_public_plan(tests.plan_id('Family hidden host'))), null,
  'anon: host with hide_from_men -> no host first name');
select is((select host_last_initial from public.get_public_plan(tests.plan_id('Family hidden host'))), null,
  'anon: host with hide_from_men -> no host last initial');
select is((select title from public.get_public_plan(tests.plan_id('Family hidden host'))), 'Family hidden host',
  'anon: the plan itself is still shown');

select results_eq(
  $$ select id, restricted, audience::text from public.get_public_plan(tests.plan_id('Women secret')) $$,
  $$ select tests.plan_id('Women secret'), true, 'women_only' $$,
  'anon: women_only plan -> {id, audience, restricted}');
select is(
  (select jsonb_strip_nulls(to_jsonb(r)) from public.get_public_plan(tests.plan_id('Women secret')) r),
  jsonb_build_object('id', tests.plan_id('Women secret'), 'restricted', true, 'audience', 'women_only'),
  'anon: women_only restricted row has NO other field (no city, category, time, title, area, host)');
select is(
  (select jsonb_strip_nulls(to_jsonb(r)) from public.get_public_plan(tests.plan_id('Men secret')) r),
  jsonb_build_object('id', tests.plan_id('Men secret'), 'restricted', true, 'audience', 'men_only'),
  'anon: men_only plan -> {id, audience, restricted} only');

select is_empty($$ select * from public.get_public_plan(tests.plan_id('Family draft')) $$, 'anon: draft hidden');
select is_empty($$ select * from public.get_public_plan(tests.plan_id('Family cancelled')) $$, 'anon: cancelled hidden');
select is_empty($$ select * from public.get_public_plan(tests.plan_id('Family completed')) $$, 'anon: completed hidden');
select is_empty($$ select * from public.get_public_plan(gen_random_uuid()) $$, 'anon: unknown id -> nothing');
select is((select spots_left from public.get_public_plan(tests.plan_id('Family full'))), 0, 'anon: full plan shows 0 spots left');
select throws_ok($$ select * from public.get_public_plan(null) $$, '22023', 'invalid_input', 'anon: null id rejected');

-- ======================================== anon: list_public_plan_previews ======================
select results_eq(
  $$ select title from public.list_public_plan_previews((select id from public.cities where slug = 'test-town')) $$,
  $$ values ('Family open'), ('Family hidden host'), ('Family 2') $$,
  'anon previews: upcoming published family plans, soonest first, default limit 3');
select results_eq(
  $$ select title from public.list_public_plan_previews((select id from public.cities where slug = 'test-town'), 10) $$,
  $$ values ('Family open'), ('Family hidden host'), ('Family 2'), ('Family 3') $$,
  'anon previews: excludes gendered, draft, cancelled, completed, past and full plans, and other cities');
select is((select count(*)::int from public.list_public_plan_previews((select id from public.cities where slug = 'cap-town'), 500)), 10,
  'anon previews: limit is capped at 10');
select is((select count(*)::int from public.list_public_plan_previews((select id from public.cities where slug = 'test-town'), 0)), 1,
  'anon previews: limit below 1 is raised to 1');
select is((select count(*)::int from public.list_public_plan_previews((select id from public.cities where slug = 'islamabad'), 50)
             where audience <> 'family' or restricted), 0,
  'anon previews: never a gendered or restricted row (seed data too)');
select is((select host_first_name from public.list_public_plan_previews((select id from public.cities where slug = 'test-town'))
           where title = 'Family hidden host'), null,
  'anon previews: hide_from_men host name withheld');
select is_empty($$ select * from public.list_public_plan_previews(current_setting('tests.rawalpindi_id')::uuid) $$,
  'anon previews: city that is not live -> nothing');
select is_empty($$ select * from public.list_public_plan_previews(gen_random_uuid()) $$, 'anon previews: unknown city -> nothing');
select throws_ok($$ select * from public.list_public_plan_previews(null) $$, '22023', 'invalid_input', 'anon previews: null city rejected');

-- ======================================== signed-in: audience rules ============================
select tests.authenticate_as('male');
select is_empty($$ select * from public.get_public_plan(tests.plan_id('Women secret')) $$,
  'male: women_only plan returns nothing (same as not found)');
select results_eq(
  $$ select restricted, title from public.get_public_plan(tests.plan_id('Men secret')) $$,
  $$ values (false, 'Men secret') $$, 'male: men_only plan returns full public fields');
select is((select host_first_name from public.get_public_plan(tests.plan_id('Family hidden host'))), null,
  'male: hide_from_men host name withheld');
select is((select host_first_name from public.get_public_plan(tests.plan_id('Family open'))), 'Host M',
  'male: normal host name shown');
select is((select host_last_initial from public.get_public_plan(tests.plan_id('Family open'))), 'T',
  'signed in: host last initial shown (anon gets first name only)');
select is((select count(*)::int from public.list_public_plan_previews((select id from public.cities where slug = 'test-town'), 10)), 4,
  'male: previews work when signed in');

select tests.authenticate_as('female');
select results_eq(
  $$ select restricted, title, host_first_name from public.get_public_plan(tests.plan_id('Women secret')) $$,
  $$ values (false, 'Women secret', 'Host F') $$, 'female: women_only plan returns full public fields');
select is_empty($$ select * from public.get_public_plan(tests.plan_id('Men secret')) $$,
  'female: men_only plan returns nothing');
select is((select host_first_name from public.get_public_plan(tests.plan_id('Family hidden host'))), 'Host Hidden',
  'female: hide_from_men host name visible to women');

select tests.authenticate_as('nogender');
select is(
  (select jsonb_strip_nulls(to_jsonb(r)) from public.get_public_plan(tests.plan_id('Women secret')) r),
  jsonb_build_object('id', tests.plan_id('Women secret'), 'restricted', true, 'audience', 'women_only'),
  'unknown gender (signed in): women_only plan -> same restricted shape as anon');
select is(
  (select jsonb_strip_nulls(to_jsonb(r)) from public.get_public_plan(tests.plan_id('Men secret')) r),
  jsonb_build_object('id', tests.plan_id('Men secret'), 'restricted', true, 'audience', 'men_only'),
  'unknown gender (signed in): men_only plan -> restricted shape');
select is((select title from public.get_public_plan(tests.plan_id('Family open'))), 'Family open',
  'unknown gender: family plan visible in full');
select is((select restricted from public.get_public_plan(tests.plan_id('Family open'))), false,
  'unknown gender: family plan is not restricted');

select tests.authenticate_as('host_f');
select is_empty($$ select * from public.get_public_plan(tests.plan_id('Family draft')) $$,
  'signed-in: drafts are never public (hosts use plan detail)');
select is((select restricted from public.get_public_plan(tests.plan_id('Women secret'))), false,
  'host: own women_only plan is never restricted');

select tests.authenticate_as('admin');
select is((select title from public.get_public_plan(tests.plan_id('Women secret'))), 'Women secret',
  'admin: sees any published plan');
select tests.clear_authentication();
update public.profiles set gender = null where id = tests.user_id('admin');
select tests.authenticate_as('admin');
select is((select restricted from public.get_public_plan(tests.plan_id('Men secret'))), false,
  'admin without a gender is still not restricted');

-- ======================================== Women's circles => women_only ========================
select tests.authenticate_as('female');
select throws_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (auth.uid(), (select id from public.categories where slug = 'womens-circles'),
             (select id from public.cities where slug = 'lahore'), 'Circle family', now() + interval '2 days', 5, 'family') $$,
  '22023', 'category_requires_women_only', 'womens-circles: family audience rejected');
select lives_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (auth.uid(), (select id from public.categories where slug = 'womens-circles'),
             (select id from public.cities where slug = 'lahore'), 'Circle ok', now() + interval '2 days', 5, 'women_only') $$,
  'womens-circles: women_only audience accepted');
select throws_ok(
  $$ update public.plans set audience = 'family' where title = 'Circle ok' $$,
  '22023', 'category_requires_women_only', 'womens-circles: draft cannot switch to family');

select tests.authenticate_as('host_m');
select throws_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
     values (auth.uid(), (select id from public.categories where slug = 'womens-circles'),
             (select id from public.cities where slug = 'lahore'), 'Circle men', now() + interval '2 days', 5, 'men_only') $$,
  '22023', 'category_requires_women_only', 'womens-circles: men_only audience rejected');
select tests.create_plan('Draft family to move', 'host_m', 'family', p_status => 'draft');
select throws_ok(
  $$ update public.plans set category_id = (select id from public.categories where slug = 'womens-circles')
     where id = tests.plan_id('Draft family to move') $$,
  '22023', 'category_requires_women_only', 'womens-circles: cannot move a family plan into the category');

select tests.clear_authentication();
select throws_ok(
  $$ select tests.create_plan('Circle via owner', 'host_f', 'family', p_category_slug => 'womens-circles') $$,
  '22023', 'category_requires_women_only', 'womens-circles: enforced for privileged writers too');
select is_empty(
  $$ select p.id from public.plans p join public.categories c on c.id = p.category_id
     where c.slug = 'womens-circles' and p.audience <> 'women_only' $$,
  'womens-circles: no existing plan (incl. seed) violates the rule');

select * from finish();
rollback;
