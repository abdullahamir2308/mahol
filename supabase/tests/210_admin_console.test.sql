-- Admin console and ambassador tools (20261220100000_p2_admin_console): create_plan_for_host,
-- ambassador_find_hosts, admin_search_users, admin_search_plans, admin_weekend_plan_counts,
-- patch_rate_limit_overrides and admin_view_verification. Each function: who may call it (allow), who
-- may not (deny, including staff whose account is suspended, banned or deleted), plus hide_from_men,
-- the phone-lookup limit, the host notification, patch semantics and the verification audit trail.
begin;
select plan(166);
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
                                'admin_search_plans', 'admin_weekend_plan_counts', 'patch_rate_limit_overrides',
                                'admin_view_verification')),
  'all seven admin functions are SECURITY DEFINER with an empty search_path');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public'
              and p.proname in ('create_plan_for_host', 'ambassador_find_hosts', 'admin_search_users',
                                'admin_search_plans', 'admin_weekend_plan_counts', 'patch_rate_limit_overrides',
                                'admin_view_verification')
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

-- ======================================== patch_rate_limit_overrides ============================
select tests.authenticate_as('ac_admin');
select throws_ok($$ update public.app_settings set rate_limits = '{"msg": 99}'::jsonb $$, '42501', null,
  'control: the column is not writable through the Data API, even for an admin');
select is(public.patch_rate_limit_overrides('{"msg": 30, "plan_create": 150}'::jsonb), '{"msg": 30, "plan_create": 150}'::jsonb,
  'rate limits: an admin sets overrides');
select tests.clear_authentication();
select is((select rate_limits from public.app_settings), '{"msg": 30, "plan_create": 150}'::jsonb, 'rate limits: stored');
select is(private.rate_limit_for('msg', 10), 30, 'rate limits: the override applies');
select is((select metadata from public.audit_log where action = 'settings.rate_limits' and actor_id = tests.user_id('ac_admin')
            order by created_at desc limit 1),
  '{"from": {}, "patch": {"msg": 30, "plan_create": 150}, "to": {"msg": 30, "plan_create": 150}}'::jsonb,
  'rate limits: audited with the old value, the patch and the new value');
select tests.authenticate_as('ac_admin');
select is(public.patch_rate_limit_overrides('{"report": 20}'::jsonb), '{"msg": 30, "plan_create": 150, "report": 20}'::jsonb,
  'rate limits: a patch is merged inside the function (names not in it keep their value)');
select is(public.patch_rate_limit_overrides('{"msg": null}'::jsonb), '{"plan_create": 150, "report": 20}'::jsonb,
  'rate limits: null removes an override');
select is(public.patch_rate_limit_overrides('{"plan_create": 200, "host_lookup": 10000}'::jsonb),
  '{"plan_create": 200, "report": 20, "host_lookup": 10000}'::jsonb, 'rate limits: the maximum itself is allowed');
select tests.clear_authentication();
-- Values stored outside the function (the local and CI seeds raise every limit) are kept, not re-checked.
update public.app_settings set rate_limits = '{"msg": 100000}'::jsonb;
select tests.authenticate_as('ac_admin');
select is(public.patch_rate_limit_overrides('{"report": 10}'::jsonb), '{"msg": 100000, "report": 10}'::jsonb,
  'rate limits: a stored value above the maximum survives an unrelated patch');
select tests.clear_authentication();
update public.app_settings set rate_limits = '{"plan_create": 200, "report": 20}'::jsonb;
select tests.authenticate_as('ac_admin');
select throws_ok($$ select public.patch_rate_limit_overrides('{"plan_create": 201}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: plan_create above its maximum (200)');
select throws_ok($$ select public.patch_rate_limit_overrides('{"join": 101}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: join above its maximum (100)');
select throws_ok($$ select public.patch_rate_limit_overrides('{"msg": 61}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: msg above its maximum (60)');
select throws_ok($$ select public.patch_rate_limit_overrides('{"report": 51}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: report above its maximum (50)');
select throws_ok($$ select public.patch_rate_limit_overrides('{"family_link": 101}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: family_link above its maximum (100)');
select throws_ok($$ select public.patch_rate_limit_overrides('{"verification": 21}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: verification above its maximum (20)');
select throws_ok($$ select public.patch_rate_limit_overrides('{"host_lookup": 10001}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: host_lookup above its maximum (10,000)');
select throws_ok($$ select public.patch_rate_limit_overrides('{"msg": 1000000}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: 1,000,000 is no longer accepted');
select throws_ok($$ select public.patch_rate_limit_overrides('{"nope": 5}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: unknown names are refused');
select throws_ok($$ select public.patch_rate_limit_overrides('{"Bad Name": 5}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: odd names');
select throws_ok($$ select public.patch_rate_limit_overrides('{"msg": 0}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: 0 is refused');
select throws_ok($$ select public.patch_rate_limit_overrides('{"msg": 1.5}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: not a fraction');
select throws_ok($$ select public.patch_rate_limit_overrides('{"msg": "9"}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: not a string');
select throws_ok($$ select public.patch_rate_limit_overrides('{"msg": 99999999999}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: huge numbers');
select throws_ok($$ select public.patch_rate_limit_overrides('{}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: an empty patch');
select throws_ok($$ select public.patch_rate_limit_overrides('[]'::jsonb) $$, '22023', 'invalid_input', 'rate limits: not an array');
select throws_ok($$ select public.patch_rate_limit_overrides(null) $$, '22023', 'invalid_input', 'rate limits: null');
select throws_ok($$ select public.patch_rate_limit_overrides('{"report": 5, "msg": 61}'::jsonb) $$, '22023', 'invalid_input', 'rate limits: one bad name refuses the whole patch');
select is((select rate_limits from public.app_settings), '{"plan_create": 200, "report": 20}'::jsonb, 'rate limits: refused calls changed nothing');
select tests.authenticate_as('ac_mod');
select throws_ok($$ select public.patch_rate_limit_overrides('{"msg": 5}'::jsonb) $$, '42501', 'forbidden', 'rate limits: a moderator cannot');
select tests.authenticate_as('ac_amb');
select throws_ok($$ select public.patch_rate_limit_overrides('{"msg": 5}'::jsonb) $$, '42501', 'forbidden', 'rate limits: an ambassador cannot');
select tests.authenticate_as('ac_user');
select throws_ok($$ select public.patch_rate_limit_overrides('{"msg": 5}'::jsonb) $$, '42501', 'forbidden', 'rate limits: a regular user cannot');
select tests.authenticate_as_anon();
select throws_ok($$ select public.patch_rate_limit_overrides('{"msg": 5}'::jsonb) $$, '42501', null, 'rate limits: anon cannot');
select tests.authenticate_as('ac_admin');
select is(public.patch_rate_limit_overrides('{"plan_create": null, "report": null}'::jsonb), '{}'::jsonb, 'rate limits: back to the defaults');
select tests.clear_authentication();

-- ======================================== hide_from_men in the host picker ======================
select tests.create_user('ac_host_h', 'female');
select tests.create_user('ac_amb_f', 'female', 'ambassador');
update public.profiles set is_verified_host = true, hide_from_men = true where id = tests.user_id('ac_host_h');
update auth.users set phone = '923000000771' where id = tests.user_id('ac_host_h');

select tests.authenticate_as('ac_amb'); -- a man
select is((select name_hidden from public.ambassador_find_hosts(p_phones => array['+923000000771'])), true,
  'hide_from_men: a man gets the host marked as hidden');
select is((select first_name is null and last_initial is null and gender is null
             from public.ambassador_find_hosts(p_phones => array['+923000000771'])), true,
  'hide_from_men: no name and no gender for a man');
select is((select phone_last4 from public.ambassador_find_hosts(p_phones => array['+923000000771'])), '0771',
  'hide_from_men: the last 4 digits still identify her');
select is((select id from public.ambassador_find_hosts(p_phones => array['+923000000771'])), tests.user_id('ac_host_h'),
  'hide_from_men: she is still found by her phone number (so a file with her number works)');
select is((select matched_phone from public.ambassador_find_hosts(p_phones => array['+923000000771'])), '923000000771',
  'phone lookup: says which number matched (the one the caller typed, so one call can serve a whole file)');
select is((select count(*)::int from public.ambassador_find_hosts('Ac Host') where matched_phone is not null), 0,
  'phone lookup: a name search returns no phone number at all');
select is((select name_hidden from public.ambassador_find_hosts(p_ids => array[tests.user_id('ac_host_h')])), true,
  'hide_from_men: also masked when looked up by id');
select is((select count(*)::int from public.ambassador_find_hosts('Ac Host H')), 0,
  'hide_from_men: not found by her name (a typed name cannot be confirmed)');
select is((select array_agg(first_name order by first_name) from public.ambassador_find_hosts('Ac Host')),
  array['Ac Host F', 'Ac Host M'], 'hide_from_men: a name search lists only hosts who show their names');
select is((select bool_or(name_hidden) from public.ambassador_find_hosts('Ac Host')), false,
  'control: hosts without hide_from_men are not marked hidden');
select lives_ok(format($$ insert into ac_plans select 'hidden', (public.create_plan_for_host(
    %L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
    'AC Hidden host run', now() + interval '6 days', 'women_only', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe')).id $$,
  tests.user_id('ac_host_h')), 'hide_from_men: a plan can still be created for her (the database applies her audience)');
select tests.authenticate_as('ac_admin'); -- an admin who is a man
select is((select name_hidden from public.ambassador_find_hosts(p_phones => array['+923000000771'])), true,
  'hide_from_men: an admin who is a man gets no name either');
select tests.authenticate_as('ac_amb_f'); -- a woman
select is((select first_name from public.ambassador_find_hosts(p_phones => array['+923000000771'])), 'Ac Host H',
  'hide_from_men: a woman ambassador sees the name');
select is((select gender::text from public.ambassador_find_hosts(p_phones => array['+923000000771'])), 'female',
  'hide_from_men: and the gender');
select is((select name_hidden from public.ambassador_find_hosts(p_phones => array['+923000000771'])), false,
  'hide_from_men: not marked hidden for a woman');
select is((select count(*)::int from public.ambassador_find_hosts('Ac Host H')), 1, 'hide_from_men: a woman finds her by name');
select tests.clear_authentication();
update public.profiles set hide_from_men = false where id = tests.user_id('ac_host_h');
select tests.authenticate_as('ac_amb');
select is((select first_name from public.ambassador_find_hosts(p_phones => array['+923000000771'])), 'Ac Host H',
  'control: without hide_from_men a man sees the name (the flag is what hides it)');
select tests.clear_authentication();

-- ======================================== phone lookups are rate limited ========================
update public.app_settings set rate_limits = '{"host_lookup": 3}'::jsonb;
select tests.authenticate_as('ac_amb2');
select lives_ok($$ select * from public.ambassador_find_hosts(p_phones => array['923000000777', '+92 300-0000770']) $$,
  'lookup limit: two numbers use two of three');
select lives_ok($$ select * from public.ambassador_find_hosts('Ac Host') $$, 'lookup limit: a name search is not a phone lookup');
select lives_ok(format($$ select * from public.ambassador_find_hosts(p_ids => array[%L::uuid]) $$, tests.user_id('ac_host_f')),
  'lookup limit: neither is a lookup by id');
select throws_ok($$ select * from public.ambassador_find_hosts(p_phones => array['923000000777', '923000000770']) $$, 'PT429', 'rate_limited',
  'lookup limit: two more numbers would go over, so the whole call is refused');
select lives_ok($$ select * from public.ambassador_find_hosts(p_phones => array['923000000777', '+923000000777']) $$,
  'lookup limit: the same number twice in one call counts once (the refused call used nothing)');
select throws_ok($$ select * from public.ambassador_find_hosts(p_phones => array['923000000777']) $$, 'PT429', 'rate_limited',
  'lookup limit: the next number is over the limit');
select tests.clear_authentication();
select is((select hits from private.rate_limits where key = 'host_lookup:' || tests.user_id('ac_amb2')::text), 3,
  'lookup limit: one hit per number looked up');
update public.app_settings set rate_limits = '{}'::jsonb;

-- ======================================== the host is told ======================================
select is((select count(*)::int from public.notifications n
            where n.user_id = tests.user_id('ac_host_f') and n.type = 'plan_created_on_behalf'
              and n.payload ->> 'plan_id' = (select id from ac_plans where label = 'fam')::text), 1,
  'notification: the host is told once about a plan created for them');
select is((select n.payload ->> 'plan_title' from public.notifications n
            where n.type = 'plan_created_on_behalf' and n.payload ->> 'plan_id' = (select id from ac_plans where label = 'fam')::text),
  'AC Family run', 'notification: carries the plan title');
select ok((select n.payload ->> 'actor_name' like 'Ac Amb%' from public.notifications n
            where n.type = 'plan_created_on_behalf' and n.payload ->> 'plan_id' = (select id from ac_plans where label = 'fam')::text),
  'notification: names the ambassador');
select is((select count(*)::int from public.notifications n
            where n.type = 'plan_created_on_behalf' and n.user_id = tests.user_id('ac_amb')), 0,
  'notification: the ambassador is not notified');
select is((select count(*)::int from public.notifications n
            where n.user_id = tests.user_id('ac_host_f') and n.type = 'plan_created_on_behalf'
              and n.payload ->> 'plan_id' = (select id from ac_plans where label = 'dup')::text), 1,
  'notification: the refused repeat of a plan does not notify again');
select ok(pg_get_functiondef('public.create_plan_for_host(uuid,uuid,uuid,text,timestamptz,public.plan_audience,integer,text,timestamptz,text,text,text,integer,text,public.join_mode,public.skill_level,boolean)'::regprocedure)
          like '%pg_advisory_xact_lock%',
  'duplicates: identical calls queue on an advisory lock before the check (concurrency is exercised in the web integration test)');

-- ======================================== admin_view_verification ===============================
select tests.create_user('ac_vrf1', 'female');
select tests.create_user('ac_vrf2', 'male');
select tests.create_user('ac_vrf3', 'male');
create temp table ac_ver (label text primary key, id uuid, applicant uuid);
grant all on ac_ver to authenticated;
with ins as (
  insert into public.host_verifications (user_id, cnic_front_path, cnic_back_path, selfie_path)
  values (tests.user_id('ac_vrf1'), tests.user_id('ac_vrf1')::text || '/abcdefgh01-front.jpg',
          tests.user_id('ac_vrf1')::text || '/abcdefgh01-back.jpg', tests.user_id('ac_vrf1')::text || '/abcdefgh01-selfie.jpg')
  returning id, user_id)
insert into ac_ver select 'pending', id, user_id from ins;
with ins as (
  insert into public.host_verifications (user_id, cnic_front_path, cnic_back_path, selfie_path, status, reviewed_at, reviewed_by)
  values (tests.user_id('ac_vrf2'), tests.user_id('ac_vrf2')::text || '/abcdefgh01-front.jpg',
          tests.user_id('ac_vrf2')::text || '/abcdefgh01-back.jpg', tests.user_id('ac_vrf2')::text || '/abcdefgh01-selfie.jpg',
          'approved', now(), tests.user_id('ac_mod'))
  returning id, user_id)
insert into ac_ver select 'approved', id, user_id from ins;
with ins as (
  insert into public.host_verifications (user_id, files_purged_at) values (tests.user_id('ac_vrf3'), now())
  returning id, user_id)
insert into ac_ver select 'purged', id, user_id from ins;

select tests.authenticate_as('ac_mod_m');
select is((select front_path from public.admin_view_verification((select id from ac_ver where label = 'pending'))),
  tests.user_id('ac_vrf1')::text || '/abcdefgh01-front.jpg', 'verification view: a moderator gets the paths of a pending request');
select is((select count(*)::int from public.admin_view_verification((select id from ac_ver where label = 'pending'))
            where back_path is not null and selfie_path is not null), 1, 'verification view: all three files');
select tests.clear_authentication();
select is((select count(*)::int from public.audit_log
            where action = 'verification.view' and target_type = 'host_verification'
              and target_id = (select id from ac_ver where label = 'pending')
              and actor_id = tests.user_id('ac_mod_m')
              and metadata ->> 'applicant_id' = tests.user_id('ac_vrf1')::text), 2,
  'verification view: every view is audited (who, which request, whose documents)');
select tests.authenticate_as('ac_admin');
select lives_ok($$ select * from public.admin_view_verification((select id from ac_ver where label = 'pending')) $$,
  'verification view: an admin can too');
select throws_ok($$ select * from public.admin_view_verification((select id from ac_ver where label = 'approved')) $$, 'P0001', 'invalid_state',
  'verification view: a decided request is not opened again');
select throws_ok($$ select * from public.admin_view_verification((select id from ac_ver where label = 'purged')) $$, 'P0001', 'invalid_state',
  'verification view: a request whose files are gone');
select throws_ok($$ select * from public.admin_view_verification(gen_random_uuid()) $$, 'P0002', 'verification_not_found', 'verification view: unknown id');
select throws_ok($$ select * from public.admin_view_verification(null) $$, '22023', 'invalid_input', 'verification view: null id');
select tests.authenticate_as('ac_amb');
select throws_ok($$ select * from public.admin_view_verification((select id from ac_ver where label = 'pending')) $$, '42501', 'forbidden',
  'verification view: an ambassador cannot');
select tests.authenticate_as('ac_user');
select throws_ok($$ select * from public.admin_view_verification((select id from ac_ver where label = 'pending')) $$, '42501', 'forbidden',
  'verification view: a regular user cannot');
select tests.authenticate_as_anon();
select throws_ok($$ select * from public.admin_view_verification(gen_random_uuid()) $$, '42501', null, 'verification view: anon cannot');
select tests.clear_authentication();
select is((select count(*)::int from public.audit_log where action = 'verification.view'), 3,
  'verification view: refused calls left no audit row (2 moderator views and 1 admin view)');

-- ======================================== inactive staff are refused everywhere =================
-- Suspended, banned and deleted staff keep their role but lose every one of these functions.
select tests.create_user('ac_amb_susp', 'male', 'ambassador');
select tests.create_user('ac_amb_ban', 'male', 'ambassador');
select tests.create_user('ac_amb_del', 'male', 'ambassador');
select tests.create_user('ac_mod_susp', 'male', 'moderator');
select tests.create_user('ac_mod_ban', 'male', 'moderator');
select tests.create_user('ac_mod_del', 'male', 'moderator');
select tests.create_user('ac_admin_susp', 'male', 'admin');
select tests.create_user('ac_admin_ban', 'male', 'admin');
select tests.create_user('ac_admin_del', 'male', 'admin');
update public.profiles set status = 'suspended' where id in (tests.user_id('ac_amb_susp'), tests.user_id('ac_mod_susp'), tests.user_id('ac_admin_susp'));
update public.profiles set status = 'banned' where id in (tests.user_id('ac_amb_ban'), tests.user_id('ac_mod_ban'), tests.user_id('ac_admin_ban'));
update public.profiles set deleted_at = now() where id in (tests.user_id('ac_amb_del'), tests.user_id('ac_mod_del'), tests.user_id('ac_admin_del'));

-- Runs one statement as one test user and answers with its error message ('ok' if it worked).
create function pg_temp.ac_try(p_key text, p_sql text) returns text language plpgsql as $fn$
declare
  v_msg text := 'ok';
begin
  begin
    perform tests.authenticate_as(p_key);
    execute p_sql;
  exception when others then
    v_msg := sqlerrm;
  end;
  perform tests.clear_authentication();
  return v_msg;
end;
$fn$;

create temp table ac_calls (fn text primary key, sql text);
insert into ac_calls values
  ('create_plan_for_host', format($q$ select public.create_plan_for_host(%L,
      (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
      'AC Inactive staff', now() + interval '7 days', 'family', 6, p_area_name => 'DHA', p_meeting_point_text => 'Cafe') $q$,
      tests.user_id('ac_host_f'))),
  ('ambassador_find_hosts', $q$ select * from public.ambassador_find_hosts('Ac') $q$),
  ('admin_search_users', $q$ select * from public.admin_search_users('Ac') $q$),
  ('admin_search_plans', $q$ select * from public.admin_search_plans('AC') $q$),
  ('admin_weekend_plan_counts', $q$ select * from public.admin_weekend_plan_counts(now(), now() + interval '2 days') $q$),
  ('patch_rate_limit_overrides', $q$ select public.patch_rate_limit_overrides('{"msg": 20}'::jsonb) $q$),
  ('admin_view_verification', format($q$ select * from public.admin_view_verification(%L) $q$, (select id from ac_ver where label = 'pending')));

select is((select string_agg(u.k || ' ' || c.fn || ': ' || r.msg, '; ')
             from (values ('ac_amb_susp'), ('ac_amb_ban'), ('ac_amb_del')) u(k)
             join ac_calls c on c.fn in ('create_plan_for_host', 'ambassador_find_hosts', 'admin_weekend_plan_counts')
             cross join lateral (select pg_temp.ac_try(u.k, c.sql) as msg) r
            where r.msg <> 'account_inactive'), null,
  'inactive ambassadors (suspended, banned, deleted) are refused by every ambassador function');
select is((select string_agg(u.k || ' ' || c.fn || ': ' || r.msg, '; ')
             from (values ('ac_mod_susp'), ('ac_mod_ban'), ('ac_mod_del')) u(k)
             join ac_calls c on c.fn in ('admin_search_users', 'admin_search_plans', 'admin_weekend_plan_counts', 'admin_view_verification')
             cross join lateral (select pg_temp.ac_try(u.k, c.sql) as msg) r
            where r.msg <> 'account_inactive'), null,
  'inactive moderators (suspended, banned, deleted) are refused by every moderator function');
select is((select string_agg(u.k || ' ' || c.fn || ': ' || r.msg, '; ')
             from (values ('ac_admin_susp'), ('ac_admin_ban'), ('ac_admin_del')) u(k)
             cross join ac_calls c
             cross join lateral (select pg_temp.ac_try(u.k, c.sql) as msg) r
            where r.msg <> 'account_inactive'), null,
  'inactive admins (suspended, banned, deleted) are refused by all seven functions');
select is((select count(*)::int from public.audit_log where action in ('verification.view', 'settings.rate_limits', 'plan.create_on_behalf')
            and actor_id in (tests.user_id('ac_amb_susp'), tests.user_id('ac_mod_ban'), tests.user_id('ac_admin_del'))), 0,
  'inactive staff left no audit rows');
select is((select count(*)::int from public.plans where title = 'AC Inactive staff'), 0, 'inactive staff created no plan');

select * from finish();
rollback;
