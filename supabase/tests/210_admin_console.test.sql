-- Admin console and ambassador tools (20261220100000_p2_admin_console): create_plan_for_host,
-- ambassador_find_hosts, admin_search_users, admin_search_plans, admin_weekend_plan_counts and
-- set_rate_limit_overrides. Each function: who may call it (allow) and who may not (deny).
begin;
select plan(105);
-- The seed raises the abuse limits for e2e; tests use the production defaults.
update public.app_settings set rate_limits = '{}'::jsonb;

select tests.create_user('ac_amb', 'male', 'ambassador');
select tests.create_user('ac_amb2', 'male', 'ambassador');
select tests.create_user('ac_admin', 'male', 'admin');
select tests.create_user('ac_mod', 'female', 'moderator');
select tests.create_user('ac_mod_m', 'male', 'moderator');
select tests.create_user('ac_user', 'male');
select tests.create_user('ac_host_f', 'female');
select tests.create_user('ac_host_m', 'male');
select tests.create_user('ac_unver', 'female');
select tests.create_user('ac_susp', 'female');
update public.profiles set is_verified_host = true
 where id in (tests.user_id('ac_host_f'), tests.user_id('ac_host_m'), tests.user_id('ac_susp'));
update public.profiles set status = 'suspended' where id = tests.user_id('ac_susp');
update auth.users set phone = '923000000777' where id = tests.user_id('ac_host_f');
update auth.users set phone = '923000000778' where id = tests.user_id('ac_unver');
update auth.users set phone = '923000000779' where id = tests.user_id('ac_mod');
update auth.users set phone = '923000000770' where id = tests.user_id('ac_host_m');

-- A city that is not live (not offered to the ambassador).
insert into public.cities (slug, name_en, name_ur, is_live) values ('ac-dark', 'AC Dark', 'AC Dark', false);

-- ============================ schema: grants and definer settings ==============================
select ok((select bool_and(p.prosecdef and 'search_path=""' = any (p.proconfig))
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public'
              and p.proname in ('create_plan_for_host', 'ambassador_find_hosts', 'admin_search_users',
                                'admin_search_plans', 'admin_weekend_plan_counts', 'set_rate_limit_overrides')),
  'all six admin functions are SECURITY DEFINER with an empty search_path');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public'
              and p.proname in ('create_plan_for_host', 'ambassador_find_hosts', 'admin_search_users',
                                'admin_search_plans', 'admin_weekend_plan_counts', 'set_rate_limit_overrides')
              and has_function_privilege('anon', p.oid, 'execute')), 0, 'anon cannot execute any of them');

-- ======================================== create_plan_for_host =================================
create temp table ac_plans (label text primary key, id uuid);
grant all on ac_plans to authenticated;
select tests.authenticate_as('ac_amb');

select lives_ok(format($$ insert into ac_plans select 'fam', (public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    '  AC   Family  run ', now() + interval '3 days', 'family', 8,
    p_area_name => 'Gulberg', p_meeting_point_text => 'Gate 2', p_maps_url => 'https://maps.example/a')).id $$,
  tests.user_id('ac_host_f')), 'ambassador creates a family plan for a verified host');
select tests.clear_authentication();
select is((select host_id from public.plans where id = (select id from ac_plans where label = 'fam')), tests.user_id('ac_host_f'),
  'the plan belongs to the host, not the ambassador');
select is((select title from public.plans where id = (select id from ac_plans where label = 'fam')), 'AC Family run',
  'the title is trimmed and whitespace is collapsed');
select is((select status::text from public.plans where id = (select id from ac_plans where label = 'fam')), 'published',
  'published by default');
select is((select meeting_point_text from public.plan_private where plan_id = (select id from ac_plans where label = 'fam')), 'Gate 2',
  'the private meeting point is written with the plan');
select is((select count(*)::int from public.plan_members where plan_id = (select id from ac_plans where label = 'fam')
            and user_id = tests.user_id('ac_host_f') and role = 'host' and status = 'approved'), 1,
  'the host is the first member');
select is((select count(*)::int from public.plan_members where plan_id = (select id from ac_plans where label = 'fam')
            and user_id = tests.user_id('ac_amb')), 0, 'the ambassador is not a member');
select is((select count(*)::int from public.audit_log
            where action = 'plan.create_on_behalf' and actor_id = tests.user_id('ac_amb')
              and target_id = (select id from ac_plans where label = 'fam')
              and metadata ->> 'host_id' = tests.user_id('ac_host_f')::text and metadata ->> 'via' = 'create_plan_for_host'), 1,
  'audited once, with the host id');

-- The audience rules apply to the host: a male ambassador can seed a women_only plan for a woman.
select tests.authenticate_as('ac_amb');
select lives_ok(format($$ insert into ac_plans select 'women', (public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Women run', now() + interval '4 days', 'women_only', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe')).id $$,
  tests.user_id('ac_host_f')), 'audience applies to the host: women_only for a woman host (male ambassador)');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Men for her', now() + interval '4 days', 'men_only', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), '42501', 'host_not_allowed', 'men_only is refused for a woman host');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Women for him', now() + interval '4 days', 'women_only', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_m')), '42501', 'host_not_allowed', 'women_only is refused for a man host');
select lives_ok(format($$ insert into ac_plans select 'men', (public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Men run', now() + interval '4 days', 'men_only', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe')).id $$,
  tests.user_id('ac_host_m')), 'men_only for a man host');

-- Host checks.
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Unverified', now() + interval '4 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_unver')), '42501', 'host_not_allowed', 'an unverified host is refused');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Suspended', now() + interval '4 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_susp')), '42501', 'host_not_allowed', 'a suspended host is refused');
select throws_ok($$ select public.create_plan_for_host(
    gen_random_uuid(), (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Nobody', now() + interval '4 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  'P0002', 'user_not_found', 'an unknown host id');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Self', now() + interval '4 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_amb')), '22023', 'invalid_input', 'not for yourself (use the normal create flow)');

-- Input checks.
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Past', now() - interval '1 hour', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), '22023', 'starts_in_past', 'a start in the past');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AB', now() + interval '4 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), '22023', 'invalid_input', 'a title that is too short');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Capacity', now() + interval '4 days', 'family', 0, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), '22023', 'invalid_input', 'capacity 0');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Mixed', now() + interval '4 days', 'mixed', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), '22023', 'invalid_input', 'mixed audience is disabled');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Ends early', now() + interval '4 days', 'family', 6, p_ends_at => now() + interval '3 days',
    p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), '22023', 'invalid_input', 'ends before it starts');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Insecure map', now() + interval '4 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe',
    p_maps_url => 'http://maps.example/x') $$,
  tests.user_id('ac_host_f')), '22023', 'invalid_input', 'maps url must be https');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC No place', now() + interval '4 days', 'family', 6) $$,
  tests.user_id('ac_host_f')), '22023', 'invalid_input', 'publishing needs an area and a meeting point');
select lives_ok(format($$ insert into ac_plans select 'draft', (public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Draft', now() + interval '4 days', 'family', 6, p_publish => false)).id $$,
  tests.user_id('ac_host_f')), 'a draft needs no place');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'ac-dark'),
    'AC Dark city', now() + interval '4 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), '22023', 'invalid_input', 'a city that is not live');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'womens-circles'), (select id from public.cities where slug = 'lahore'),
    'AC Circle family', now() + interval '4 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), '22023', 'category_requires_women_only', 'Women''s circles stay women_only');
select lives_ok(format($$ insert into ac_plans select 'circle', (public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'womens-circles'), (select id from public.cities where slug = 'lahore'),
    'AC Circle', now() + interval '4 days', 'women_only', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe')).id $$,
  tests.user_id('ac_host_f')), 'a Women''s circle for a woman host');

-- Duplicates (the same host, title and start) are refused, so a repeated CSV upload is harmless.
select lives_ok(format($$ insert into ac_plans select 'dup', (public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Dup', timestamptz '2099-01-10 10:00+05', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe')).id $$,
  tests.user_id('ac_host_f')), 'first copy');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    ' ac   DUP ', timestamptz '2099-01-10 10:00+05', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), '23505', 'duplicate_plan', 'the same plan again (case and spacing ignored)');

-- Multi-day plans work for a verified host (the trigger sets the flag).
select lives_ok(format($$ insert into ac_plans select 'multi', (public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'travel-trips'), (select id from public.cities where slug = 'lahore'),
    'AC Weekend away', now() + interval '10 days', 'family', 10, p_ends_at => now() + interval '12 days',
    p_area_name => 'Naran', p_meeting_point_text => 'Bus stop')).id $$,
  tests.user_id('ac_host_f')), 'a multi-day plan for a verified host');
select tests.clear_authentication();
select is((select is_multi_day from public.plans where id = (select id from ac_plans where label = 'multi')), true, 'flagged multi-day');

-- Deny.
select tests.authenticate_as('ac_user');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC By user', now() + interval '4 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), '42501', 'forbidden', 'a regular user cannot');
select tests.authenticate_as('ac_mod');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC By mod', now() + interval '4 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), '42501', 'forbidden', 'a moderator cannot');
select tests.authenticate_as_anon();
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC By anon', now() + interval '4 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), '42501', null, 'anon cannot');
select tests.authenticate_as('ac_admin');
select lives_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC By admin', now() + interval '4 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), 'an admin can');
select tests.clear_authentication();
select is((select count(*)::int from public.plans where title like 'AC %'
            and id not in (select id from ac_plans) and title <> 'AC By admin'), 0,
  'refused calls created nothing');

-- The caller's plan_create budget applies (override: 2 a day).
update public.app_settings set rate_limits = '{"plan_create": 2}'::jsonb;
select tests.authenticate_as('ac_amb2');
select lives_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Limit 1', now() + interval '5 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), 'limit: first');
select lives_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Limit 2', now() + interval '5 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), 'limit: second');
select throws_ok(format($$ select public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Limit 3', now() + interval '5 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $$,
  tests.user_id('ac_host_f')), 'PT429', 'rate_limited', 'limit: the third is refused');
select tests.clear_authentication();
update public.app_settings set rate_limits = '{}'::jsonb;

-- ======================================== ambassador_find_hosts ================================
select tests.authenticate_as('ac_amb');
select is((select array_agg(first_name order by first_name) from public.ambassador_find_hosts('Ac Host')),
  array['Ac Host F', 'Ac Host M'], 'find hosts: by name prefix, verified and active only');
select is((select count(*)::int from public.ambassador_find_hosts('Ac Unver')), 0, 'find hosts: an unverified user is not listed');
select is((select count(*)::int from public.ambassador_find_hosts('Ac Susp')), 0, 'find hosts: a suspended host is not listed');
select is((select id from public.ambassador_find_hosts(p_phones => array['+923000000777'])), tests.user_id('ac_host_f'),
  'find hosts: by phone (+92 form)');
select is((select id from public.ambassador_find_hosts(p_phones => array['+92 300-0000777', '923000000778'])), tests.user_id('ac_host_f'),
  'find hosts: phone formatting is ignored, an unverified number is not revealed');
select is((select phone_last4 from public.ambassador_find_hosts(p_phones => array['923000000777'])), '0777',
  'find hosts: only the last 4 digits come back');
select is((select count(*)::int from public.ambassador_find_hosts('%')), 0, 'find hosts: wildcards are literal');
select is((select count(*)::int from public.ambassador_find_hosts(p_ids => array[tests.user_id('ac_host_f'), tests.user_id('ac_unver'), tests.user_id('ac_susp')])), 1,
  'find hosts: by id (the server re-checks a picked host); unverified and suspended ids are not returned');
select throws_ok($$ select * from public.ambassador_find_hosts(p_limit => 0) $$, '22023', 'invalid_input', 'find hosts: limit 0');
select tests.authenticate_as('ac_user');
select throws_ok($$ select * from public.ambassador_find_hosts('Ac') $$, '42501', 'forbidden', 'find hosts: a regular user cannot');
select tests.authenticate_as('ac_mod');
select throws_ok($$ select * from public.ambassador_find_hosts('Ac') $$, '42501', 'forbidden', 'find hosts: a moderator cannot');
select tests.authenticate_as('ac_admin');
select is((select count(*)::int from public.ambassador_find_hosts('Ac Host')), 2, 'find hosts: an admin can');

-- ======================================== admin_search_users ===================================
select tests.authenticate_as('ac_mod_m');
select is((select array_agg(first_name order by first_name) from public.admin_search_users('Ac Host')),
  array['Ac Host F', 'Ac Host M'], 'search users: by name');
select is((select id from public.admin_search_users('0777')), tests.user_id('ac_host_f'), 'search users: by phone last 4');
select is((select phone_last4 from public.admin_search_users('Ac Host F')), '0777', 'search users: shows only the last 4 digits');
select is((select count(*)::int from public.admin_search_users(p_role => 'ambassador') where first_name like 'Ac%'), 2,
  'search users: by role');
select is((select array_agg(first_name) from public.admin_search_users(p_status => 'suspended') where first_name like 'Ac%'),
  array['Ac Susp'], 'search users: by status');
select is((select id from public.admin_search_users(tests.user_id('ac_unver')::text)), tests.user_id('ac_unver'), 'search users: by id');
select is((select count(*)::int from public.admin_search_users(p_ids => array[tests.user_id('ac_unver'), tests.user_id('ac_mod')])), 2,
  'search users: by ids (labels for reports)');
select is((select count(*)::int from public.admin_search_users('%')), 0, 'search users: wildcards are literal');
select throws_ok($$ select * from public.admin_search_users(p_limit => 201) $$, '22023', 'invalid_input', 'search users: limit 201');
select tests.authenticate_as('ac_amb');
select throws_ok($$ select * from public.admin_search_users('Ac') $$, '42501', 'forbidden', 'search users: an ambassador cannot');
select tests.authenticate_as('ac_user');
select throws_ok($$ select * from public.admin_search_users('Ac') $$, '42501', 'forbidden', 'search users: a regular user cannot');
select tests.authenticate_as_anon();
select throws_ok($$ select * from public.admin_search_users('Ac') $$, '42501', null, 'search users: anon cannot');
select tests.authenticate_as('ac_admin');
select ok((select count(*) from public.admin_search_users('Ac Host')) = 2, 'search users: an admin can');

-- ======================================== admin_search_plans ===================================
select tests.authenticate_as('ac_mod_m');
select is((select count(*)::int from public.plans where title = 'AC Women run'), 0,
  'control: a male moderator cannot read a women_only plan through the table');
select is((select audience::text from public.admin_search_plans('AC Women run')), 'women_only',
  'search plans: finds a women_only plan (moderators review reports about every audience)');
select is((select host_first_name from public.admin_search_plans('AC Women run')), 'Ac Host F', 'search plans: host name');
select is((select id from public.admin_search_plans((select id from ac_plans where label = 'fam')::text)),
  (select id from ac_plans where label = 'fam'), 'search plans: by id');
select is((select count(*)::int from public.admin_search_plans('AC Draft', 'draft')), 1, 'search plans: status filter');
select is((select count(*)::int from public.admin_search_plans('AC Draft', 'published')), 0, 'search plans: status filter excludes');
select is((select count(*)::int from public.admin_search_plans(p_ids => array[(select id from ac_plans where label = 'men')])), 1,
  'search plans: by ids');
select is((select count(*)::int from public.admin_search_plans('%')), 0, 'search plans: wildcards are literal');
select tests.authenticate_as('ac_amb');
select throws_ok($$ select * from public.admin_search_plans('AC') $$, '42501', 'forbidden', 'search plans: an ambassador cannot');
select tests.authenticate_as('ac_user');
select throws_ok($$ select * from public.admin_search_plans('AC') $$, '42501', 'forbidden', 'search plans: a regular user cannot');
select tests.authenticate_as('ac_admin');
select ok((select count(*) from public.admin_search_plans('AC Family')) = 1, 'search plans: an admin can');

-- ======================================== admin_weekend_plan_counts ============================
select tests.clear_authentication();
select tests.create_plan('WK family', 'ac_host_f', 'family', p_starts_at => now() + interval '100 days 2 hours');
select tests.create_plan('WK women', 'ac_host_f', 'women_only', p_starts_at => now() + interval '100 days 3 hours');
select tests.create_plan('WK men', 'ac_host_m', 'men_only', p_starts_at => now() + interval '100 days 4 hours');
select tests.create_plan('WK draft', 'ac_host_f', 'family', p_status => 'draft', p_starts_at => now() + interval '100 days 5 hours');
select tests.create_plan('WK cancelled', 'ac_host_f', 'family', p_status => 'cancelled', p_starts_at => now() + interval '100 days 5 hours');
select tests.create_plan('WK outside', 'ac_host_f', 'family', p_starts_at => now() + interval '103 days');
select tests.create_plan('WK suspended host', 'ac_susp', 'women_only', p_starts_at => now() + interval '100 days 6 hours');
select tests.create_plan('WK other category', 'ac_host_f', 'family', p_category_slug => 'tech-startups', p_starts_at => now() + interval '100 days 6 hours');

select tests.authenticate_as('ac_amb');
select is((select plans from public.admin_weekend_plan_counts(now() + interval '100 days', now() + interval '101 days')
            where city_id = (select id from public.cities where slug = 'lahore')
              and category_id = (select id from public.categories where slug = 'sports')), 3,
  'weekend counts: every audience counts (3), drafts, cancelled, suspended hosts and other days do not');
select is((select plans from public.admin_weekend_plan_counts(now() + interval '100 days', now() + interval '101 days')
            where category_id = (select id from public.categories where slug = 'tech-startups')), 1,
  'weekend counts: grouped by category');
select is((select count(*)::int from public.plans where title like 'WK %' and status = 'published'
            and starts_at < now() + interval '101 days'
            and category_id = (select id from public.categories where slug = 'sports')), 2,
  'control: the ambassador''s own view of plans hides the women_only one (so a table count would be 2, not 3)');
select throws_ok($$ select * from public.admin_weekend_plan_counts(now(), now() + interval '15 days') $$, '22023', 'invalid_input',
  'weekend counts: at most 14 days');
select throws_ok($$ select * from public.admin_weekend_plan_counts(now(), now()) $$, '22023', 'invalid_input', 'weekend counts: an empty window');
select tests.authenticate_as('ac_mod');
select ok((select count(*) from public.admin_weekend_plan_counts(now() + interval '100 days', now() + interval '101 days')) >= 2,
  'weekend counts: a moderator can read');
select tests.authenticate_as('ac_admin');
select ok((select count(*) from public.admin_weekend_plan_counts(now() + interval '100 days', now() + interval '101 days')) >= 2,
  'weekend counts: an admin can read');
select tests.authenticate_as('ac_user');
select throws_ok($$ select * from public.admin_weekend_plan_counts(now(), now() + interval '2 days') $$, '42501', 'forbidden',
  'weekend counts: a regular user cannot');
select tests.authenticate_as_anon();
select throws_ok($$ select * from public.admin_weekend_plan_counts(now(), now() + interval '2 days') $$, '42501', null,
  'weekend counts: anon cannot');

-- ======================================== set_rate_limit_overrides =============================
select tests.authenticate_as('ac_admin');
select throws_ok($$ update public.app_settings set rate_limits = '{"msg": 99}'::jsonb $$, '42501', null,
  'control: the column is not writable through the Data API, even for an admin');
select is(public.set_rate_limit_overrides('{"msg": 30, "plan_create": 500}'::jsonb), '{"msg": 30, "plan_create": 500}'::jsonb,
  'rate limits: an admin sets overrides');
select tests.clear_authentication();
select is((select rate_limits from public.app_settings), '{"msg": 30, "plan_create": 500}'::jsonb, 'rate limits: stored');
select is(private.rate_limit_for('msg', 10), 30, 'rate limits: the override applies');
select is((select metadata from public.audit_log where action = 'settings.rate_limits' and actor_id = tests.user_id('ac_admin')
            order by created_at desc limit 1),
  '{"from": {}, "to": {"msg": 30, "plan_create": 500}}'::jsonb, 'rate limits: audited with old and new values');
select tests.authenticate_as('ac_admin');
select throws_ok($$ select public.set_rate_limit_overrides('[]'::jsonb) $$, '22023', 'invalid_input', 'rate limits: not an array');
select throws_ok($$ select public.set_rate_limit_overrides('{"msg": 0}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: 0 is refused');
select throws_ok($$ select public.set_rate_limit_overrides('{"msg": 1.5}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: not a fraction');
select throws_ok($$ select public.set_rate_limit_overrides('{"msg": "9"}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: not a string');
select throws_ok($$ select public.set_rate_limit_overrides('{"msg": 1000001}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: above 1,000,000');
select throws_ok($$ select public.set_rate_limit_overrides('{"msg": 99999999999}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: huge numbers');
select throws_ok($$ select public.set_rate_limit_overrides('{"Bad Name": 5}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: odd names');
select throws_ok($$ select public.set_rate_limit_overrides(null) $$, '22023', 'invalid_input', 'rate limits: null');
select is((select rate_limits from public.app_settings), '{"msg": 30, "plan_create": 500}'::jsonb, 'rate limits: refused calls changed nothing');
select tests.authenticate_as('ac_mod');
select throws_ok($$ select public.set_rate_limit_overrides('{}'::jsonb) $$, '42501', 'forbidden', 'rate limits: a moderator cannot');
select tests.authenticate_as('ac_amb');
select throws_ok($$ select public.set_rate_limit_overrides('{}'::jsonb) $$, '42501', 'forbidden', 'rate limits: an ambassador cannot');
select tests.authenticate_as('ac_user');
select throws_ok($$ select public.set_rate_limit_overrides('{}'::jsonb) $$, '42501', 'forbidden', 'rate limits: a regular user cannot');
select tests.authenticate_as_anon();
select throws_ok($$ select public.set_rate_limit_overrides('{}'::jsonb) $$, '42501', null, 'rate limits: anon cannot');
select tests.authenticate_as('ac_admin');
select is(public.set_rate_limit_overrides('{}'::jsonb), '{}'::jsonb, 'rate limits: back to the defaults');

select * from finish();
rollback;
