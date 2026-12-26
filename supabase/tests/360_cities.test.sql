-- Phase 2.6 R7 (20261228100000, 100100, 100200): the city list, closed cities, plans elsewhere, the landing list
-- and city requests.
begin;
select plan(72);
update public.app_settings set rate_limits = '{}'::jsonb, hosts_need_checked_id = false;
-- Only this file's plans count: anything seeded moves into the past (rolled back at the end).
delete from public.plans where starts_at > now();

insert into public.cities (slug, name_en, name_ur, region, is_live) values
  ('t-empty', 'Empty Town', 'خالی شہر', 'balochistan', true),
  ('t-near', 'Near Town', 'قریب شہر', 'balochistan', true),
  ('t-closing', 'Closing Town', 'بند شہر', 'balochistan', true),
  ('t-far', 'Far Town', 'دور شہر', 'gilgit-baltistan', true);

select tests.create_user('ci_man', 'male');
select tests.create_user('ci_woman', 'female');
select tests.create_user('ci_host_m', 'male');
select tests.create_user('ci_host_f', 'female');
select tests.create_user('ci_new', null, 'user', false);
select tests.create_user('ci_admin', 'male', 'admin');
select tests.create_user('ci_mod', 'male', 'moderator');
update public.profiles set city_id = (select id from public.cities where slug = 't-closing') where id = tests.user_id('ci_host_f');

-- ======================================== the list =============================================
select is((select count(*)::int from public.cities where slug not like 't-%' and region is null), 0, 'every city has a region');
select is((select count(distinct region)::int from public.cities), 7, 'all seven groups are there');
select is((select count(*)::int from public.cities where region is not null and timezone <> 'Asia/Karachi'), 0, 'one time zone');
select is((select count(*)::int from public.cities where name_ur !~ '[؀-ۿ]' and region is not null), 0, 'every name is also in Urdu');
select is((select region from public.cities where slug = 'muzaffarabad'), 'azad-kashmir', 'Muzaffarabad is grouped under Azad Kashmir');
select is((select region from public.cities where slug = 'skardu'), 'gilgit-baltistan', 'Skardu is grouped under Gilgit-Baltistan');
select ok((select 'Pindi' = any (aliases) and is_live from public.cities where slug = 'rawalpindi'), 'Rawalpindi is open and found as Pindi');
select ok((select 'D.I. Khan' = any (aliases) from public.cities where slug = 'dera-ismail-khan'), 'D.I. Khan is another name');
select throws_ok($$ insert into public.cities (slug, name_en, name_ur, region) values ('t-x', 'X', 'ایکس', 'elsewhere') $$,
  '23514', null, 'a region outside the list is refused');

-- ======================================== plans elsewhere =======================================
select tests.create_plan('Far soon', 'ci_host_m', 'family', p_city_slug => 't-far', p_starts_at => now() + interval '1 day');
select tests.create_plan('Focus later', 'ci_host_m', 'family', p_city_slug => 'peshawar', p_starts_at => now() + interval '3 days');
select tests.create_plan('Near late', 'ci_host_m', 'family', p_city_slug => 't-near', p_starts_at => now() + interval '6 days');
select tests.create_plan('Near soon', 'ci_host_m', 'family', p_city_slug => 't-near', p_starts_at => now() + interval '5 days');
select tests.create_plan('Near women', 'ci_host_f', 'women_only', p_city_slug => 't-near', p_starts_at => now() + interval '2 days');
select tests.create_plan('Near men', 'ci_host_m', 'men_only', p_city_slug => 't-near', p_starts_at => now() + interval '2 days');
select tests.create_plan('Near draft', 'ci_host_m', 'family', p_status => 'draft', p_city_slug => 't-near', p_starts_at => now() + interval '2 days');
select tests.create_plan('Closing plan', 'ci_host_f', 'family', p_city_slug => 't-closing', p_starts_at => now() + interval '4 days');
update public.cities set is_live = false where slug = 't-closing';
select set_config('tests.empty', (select id::text from public.cities where slug = 't-empty'), true);
select set_config('tests.closing', (select id::text from public.cities where slug = 't-closing'), true);
select set_config('tests.lahore', (select id::text from public.cities where slug = 'lahore'), true);

create function pg_temp.elsewhere(p_limit integer default 12) returns text[] language sql as $$
  select array_agg(title) from public.list_plans_elsewhere(current_setting('tests.empty')::uuid, p_limit)
$$;
grant execute on function pg_temp.elsewhere(integer) to authenticated, anon;

select is((select prosecdef from pg_proc where proname = 'list_plans_elsewhere'), false,
  'elsewhere: runs with the caller''s own rights');
select tests.authenticate_as('ci_man');
select is(pg_temp.elsewhere(), array['Near men', 'Closing plan', 'Near soon', 'Near late', 'Focus later', 'Far soon'],
  'elsewhere, man: same region first, then focus cities, then the rest; soonest first; no women-only plan, no draft');
select is(pg_temp.elsewhere(2), array['Near men', 'Closing plan'], 'elsewhere: the limit holds');
select is(cardinality(pg_temp.elsewhere(-5)), 1, 'elsewhere: a silly limit gives one');
select is((select city_name_ur from public.list_plans_elsewhere(current_setting('tests.empty')::uuid) where title = 'Near soon'),
  'قریب شہر', 'elsewhere: each plan has its city name');
select is((select count(*)::int from public.list_plans_elsewhere((select id from public.cities where slug = 't-near')) where city_slug = 't-near'),
  0, 'elsewhere: never the city itself');
select is_empty($$ select * from public.list_plans_elsewhere(gen_random_uuid()) $$, 'elsewhere: an unknown city gives nothing');
select tests.authenticate_as('ci_woman');
select is(pg_temp.elsewhere(), array['Near women', 'Closing plan', 'Near soon', 'Near late', 'Focus later', 'Far soon'],
  'elsewhere, woman: the women-only plan, not the men-only one');
select tests.clear_authentication();
insert into public.blocks (blocker_id, blocked_id) values (tests.user_id('ci_woman'), tests.user_id('ci_host_m'));
select tests.authenticate_as('ci_woman');
select is(pg_temp.elsewhere(), array['Near women', 'Closing plan'], 'elsewhere: a blocked host''s plans are gone');
select tests.authenticate_as('ci_host_m');
select is((select count(*)::int from public.list_plans_elsewhere(current_setting('tests.empty')::uuid) where host_id = tests.user_id('ci_woman')),
  0, 'elsewhere: and the other way round');
select tests.authenticate_as('ci_new');
select is(pg_temp.elsewhere(), array['Closing plan', 'Near soon', 'Near late', 'Focus later', 'Far soon'],
  'elsewhere, no gender yet: plans for everyone only');
select tests.authenticate_as_anon();
select throws_ok($$ select pg_temp.elsewhere() $$, '42501', null, 'elsewhere: not for signed-out visitors');
select tests.clear_authentication();
update public.profiles set status = 'suspended' where id = tests.user_id('ci_host_f');
select tests.authenticate_as('ci_man');
select ok(not 'Closing plan' = any (pg_temp.elsewhere()), 'elsewhere: a suspended host''s plans are gone');
select tests.clear_authentication();
update public.profiles set status = 'active' where id = tests.user_id('ci_host_f');

-- ======================================== landing page ==========================================
create function pg_temp.soon(p_limit integer default 10) returns text[] language sql as $$
  select array_agg(title) from public.list_public_plans_soon(p_limit)
$$;
grant execute on function pg_temp.soon(integer) to authenticated, anon;
select tests.authenticate_as_anon();
select is(pg_temp.soon(), array['Far soon', 'Focus later', 'Near soon', 'Near late'],
  'landing: every open city, soonest first; family plans only; closed cities are not advertised');
select is((select count(*)::int from public.list_public_plans_soon(10) where audience <> 'family' or restricted), 0,
  'landing: no men-only or women-only plan, not even as a locked card');
select is(pg_temp.soon(1), array['Far soon'], 'landing: the limit holds');
select is((select count(*)::int from public.list_public_plans_soon(10) where host_last_initial is not null), 0,
  'landing: first names only when signed out');
select tests.authenticate_as('ci_man');
select ok(not 'Near women' = any (pg_temp.soon()), 'landing: a signed-in man sees no women-only plan either');
select tests.authenticate_as('ci_woman');
select is(pg_temp.soon(), null, 'landing: blocks count for signed-in viewers');
select tests.clear_authentication();
update public.profiles set hide_from_men = true where id = tests.user_id('ci_host_f');
update public.cities set is_live = true where slug = 't-closing';
select tests.authenticate_as_anon();
select is((select host_first_name from public.list_public_plans_soon(10) where title = 'Closing plan'), null,
  'landing: the name of a host who hides from men is not shown to signed-out visitors');
select tests.clear_authentication();
update public.cities set is_live = false where slug = 't-closing';

-- ======================================== a closed city =========================================
select tests.authenticate_as('ci_host_f');
select is((select name_en from public.cities where slug = 't-closing'), 'Closing Town', 'closed city: the name is still there');
select throws_ok($$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, status)
    values (auth.uid(), (select id from public.categories where slug = 'sports'), current_setting('tests.closing')::uuid,
            'New in closed', now() + interval '2 days', 5, 'family', 'published') $$,
  '42501', null, 'closed city: refuses new plans');
select throws_ok($$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, status)
    values (auth.uid(), (select id from public.categories where slug = 'sports'), current_setting('tests.closing')::uuid,
            'Draft in closed', now() + interval '2 days', 5, 'family', 'draft') $$,
  '42501', null, 'closed city: also as a draft');
select is(tests.rows_affected($$ update public.plans set title = 'Closing plan', capacity = 9 where id = tests.plan_id('Closing plan') $$), 1,
  'closed city: a plan that is live can still be edited');
select tests.authenticate_as('ci_man');
select is((select count(*)::int from public.plans where city_id = current_setting('tests.closing')::uuid), 1,
  'closed city: its published plan stays visible');
select lives_ok($$ select public.join_plan(tests.plan_id('Closing plan')) $$, 'closed city: and can be joined');
select throws_ok($$ update public.profiles set city_id = current_setting('tests.closing')::uuid where id = auth.uid() $$,
  '22023', 'city_closed', 'closed city: nobody moves there');
select tests.authenticate_as('ci_host_f');
select is(tests.rows_affected($$ update public.profiles set bio = 'Still here', city_id = current_setting('tests.closing')::uuid where id = auth.uid() $$), 1,
  'closed city: people who live there can still save their profile');
select tests.authenticate_as('ci_new');
select throws_ok($$ select public.complete_onboarding('Sana', 'K', 'female', true, current_setting('tests.closing')::uuid,
    array(select id from public.interests order by slug limit 3), 'en') $$, '22023', 'invalid_input', 'closed city: no new sign-ups choose it');

-- ======================================== focus marker ==========================================
select tests.authenticate_as('ci_man');
select is(tests.rows_affected($$ update public.cities set is_focus = true where slug = 'lahore' $$), 0, 'focus: users cannot change it');
select tests.authenticate_as('ci_mod');
select is(tests.rows_affected($$ update public.cities set is_focus = true where slug = 'lahore' $$), 0, 'focus: moderators cannot change it');
select tests.authenticate_as('ci_admin');
select is(tests.rows_affected($$ update public.cities set is_focus = true where slug = 'lahore' $$), 1, 'focus: admins can');
select tests.clear_authentication();
select is((select metadata -> 'new' ->> 'is_focus' || ' ' || (metadata ->> 'key') from public.audit_log
            where actor_id = tests.user_id('ci_admin') and action = 'cities.update'), 'true lahore', 'focus: the change is audited, with the city');

-- ======================================== city requests =========================================
select tests.authenticate_as_anon();
select throws_ok($$ select public.request_city('Kot Diji', current_setting('tests.lahore')::uuid) $$, '42501', null, 'requests: not when signed out');
select throws_ok($$ select * from public.city_requests $$, '42501', null, 'requests: anon cannot read');
select tests.authenticate_as('ci_new');
select lives_ok($$ select public.request_city('  Kot   Diji ', current_setting('tests.lahore')::uuid) $$,
  'requests: works before the profile is finished');
select lives_ok($$ select public.request_city('Chak 47 GB', current_setting('tests.lahore')::uuid) $$, 'requests: village names have numbers');
select throws_ok($$ select public.request_city('<b>x</b>', current_setting('tests.lahore')::uuid) $$, '22023', 'invalid_input', 'requests: no markup');
select throws_ok($$ select public.request_city(repeat('a', 61), current_setting('tests.lahore')::uuid) $$, '22023', 'invalid_input', 'requests: 60 characters at most');
select throws_ok($$ select public.request_city('call 0300 1234567', current_setting('tests.lahore')::uuid) $$, '22023', 'invalid_input', 'requests: no phone numbers');
select throws_ok($$ select public.request_city('...', current_setting('tests.lahore')::uuid) $$, '22023', 'invalid_input', 'requests: not only signs');
select throws_ok($$ select public.request_city('Kot Diji', current_setting('tests.closing')::uuid) $$, '22023', 'invalid_input', 'requests: the nearest city is an open one');
select throws_ok($$ insert into public.city_requests (user_id, name) values (auth.uid(), 'x y') $$, '42501', null, 'requests: no direct insert');
select throws_ok($$ update public.city_requests set name = 'x y' $$, '42501', null, 'requests: no direct update');
select throws_ok($$ delete from public.city_requests $$, '42501', null, 'requests: no direct delete');
select is((select count(*)::int from public.city_requests), 0, 'requests: not even your own row can be read');
select is(public.export_my_data() -> 'city_request' ->> 'name', 'Chak 47 GB', 'requests: in the data export');
select tests.authenticate_as('ci_man');
select lives_ok($$ select public.request_city('کوٹ ڈیجی', current_setting('tests.lahore')::uuid) $$, 'requests: Urdu');
select is(public.export_my_data() -> 'city_request' ->> 'nearest_city', 'lahore', 'requests: the export names the nearest city');
select tests.authenticate_as('ci_woman');
select lives_ok($$ select public.request_city('KOT-DIJI', current_setting('tests.lahore')::uuid) $$, 'requests: a second person');
select is(public.export_my_data() -> 'city_request' -> 'updated_at' is not null, true, 'requests: the export has the date');
select tests.authenticate_as('ci_new');
select lives_ok($$ select public.request_city('kot diji', current_setting('tests.lahore')::uuid) $$, 'requests: a new one replaces the old one');
select tests.authenticate_as('ci_mod');
select is((select count(*)::int from public.city_requests), 0, 'requests: moderators cannot read them');
select throws_ok($$ select * from public.admin_list_city_requests() $$, '42501', 'forbidden', 'requests: nor list them');
select throws_ok($$ select public.admin_add_city('Kot Diji', 'کوٹ ڈیجی', 'sindh') $$, '42501', 'forbidden', 'requests: nor add a city');
select throws_ok($$ select public.admin_dismiss_city_requests('kotdiji') $$, '42501', 'forbidden', 'requests: nor remove requests');
select tests.authenticate_as('ci_admin');
select results_eq($$ select name_key, people from public.admin_list_city_requests() $$,
  $$ values ('kotdiji', 2), ('کوٹڈیجی', 1) $$, 'requests: admins see each name once, with the number of people');
select lives_ok($$ select public.admin_add_city('Kot Diji', 'کوٹ ڈیجی', 'sindh', '{Kotdiji," "}', 'kotdiji') $$, 'requests: an admin adds the city');
select throws_ok($$ select public.admin_add_city('kot  diji', 'کوٹ ڈیجی', 'sindh') $$, '23505', 'city_exists', 'requests: not twice');
select is((select count(*)::int from public.admin_list_city_requests()), 1, 'requests: the ones it answers are closed');
select is((select region || ' ' || is_live || ' ' || is_focus || ' ' || array_to_string(aliases, '|') from public.cities where slug = 'kot-diji'),
  'sindh true false Kotdiji', 'requests: the new city is open');
select tests.clear_authentication();
select is((select count(*)::int from public.audit_log where metadata::text like '%ڈیجی%'), 0, 'requests: what people typed is not in the audit log');
update public.profiles set deleted_at = now() where id = tests.user_id('ci_man');
select is((select count(*)::int from public.city_requests), 0, 'requests: gone as soon as the account is deleted');

select * from finish();
rollback;
