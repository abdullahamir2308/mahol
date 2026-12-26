-- Sign-up gate (Before User Created hook, app_settings, signup_invites) and complete_onboarding.
begin;
select plan(38);
update public.cities set is_live = false where slug = 'rawalpindi';

-- Fixtures: a live category with four interests (independent of seed.sql) and users.
insert into public.categories (slug, name_en, name_ur, sort, is_live)
values ('t-gate-live', 'Gate live', 'گیٹ', 900, true), ('t-gate-off', 'Gate off', 'بند', 901, false);
insert into public.interests (category_id, slug, name_en, name_ur, sort)
select c.id, v.slug, v.slug, v.slug, v.n
from public.categories c, (values ('t-i1', 1), ('t-i2', 2), ('t-i3', 3), ('t-i4', 4)) as v(slug, n)
where c.slug = 't-gate-live';
insert into public.interests (category_id, slug, name_en, name_ur, sort)
select c.id, 't-off', 't-off', 't-off', 1 from public.categories c where c.slug = 't-gate-off';

create temp table t_ids as
select
  (select id from public.interests where slug = 't-i1') as i1,
  (select id from public.interests where slug = 't-i2') as i2,
  (select id from public.interests where slug = 't-i3') as i3,
  (select id from public.interests where slug = 't-i4') as i4,
  (select id from public.interests where slug = 't-off') as off,
  (select id from public.cities where slug = 'lahore') as lahore,
  (select id from public.cities where slug = 'rawalpindi') as not_live;
grant select on t_ids to authenticated, anon;

select tests.create_user('newbie', null, 'user', false);
select tests.create_user('locked_m', 'male', 'user', false);
select tests.create_user('gate_admin', 'male', 'admin');
select tests.create_user('gate_user', 'female');
update public.profiles set first_name = null, last_initial = null, city_id = null
 where id in (tests.user_id('newbie'), tests.user_id('locked_m'));

-- ============================================ hook ============================================
update public.app_settings set public_signup = false;

select is(private.hook_before_user_created('{"user":{"phone":"14155550100"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: rejects a non-Pakistani number');
select is(private.hook_before_user_created('{"user":{"phone":"924212345678"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: rejects a Pakistani landline');
select is(private.hook_before_user_created('{"user":{"email":"a@example.com"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: rejects an account without a phone');
select is(private.hook_before_user_created('{"user":{"phone":"923001112233"}}') -> 'error' ->> 'message',
  'signup_closed', 'hook: closed sign-up rejects a number without an invite');
select is((private.hook_before_user_created('{"user":{"phone":"923001112233"}}') -> 'error' ->> 'http_code')::int,
  403, 'hook: closed sign-up answers 403');

insert into public.signup_invites (phone) values ('+923001112233');
select is(private.hook_before_user_created('{"user":{"phone":"923001112233"}}'), '{}'::jsonb,
  'hook: closed sign-up allows an invited number');
select is(private.hook_before_user_created('{"user":{"phone":"+923001112233"}}'), '{}'::jsonb,
  'hook: accepts the + form too');
select is(private.hook_before_user_created('{"user":{"phone":"923009998877"}}') -> 'error' ->> 'message',
  'signup_closed', 'hook: an invite covers only its own number');

update public.app_settings set public_signup = true;
select is(private.hook_before_user_created('{"user":{"phone":"923009998877"}}'), '{}'::jsonb,
  'hook: open sign-up allows any Pakistani mobile');
select is(private.hook_before_user_created('{"user":{"phone":"14155550100"}}') -> 'error' ->> 'message',
  'invalid_phone', 'hook: open sign-up still requires a Pakistani mobile');

select ok(not has_function_privilege('anon', 'private.hook_before_user_created(jsonb)', 'execute'),
  'hook: anon cannot execute it');
select ok(not has_function_privilege('authenticated', 'private.hook_before_user_created(jsonb)', 'execute'),
  'hook: authenticated cannot execute it');
select ok(has_function_privilege('supabase_auth_admin', 'private.hook_before_user_created(jsonb)', 'execute'),
  'hook: Supabase Auth can execute it');
select is((select public_signup from public.app_settings), true, 'app_settings: one row');
select throws_ok($$ insert into public.app_settings (id) values (false) $$, '23514', null,
  'app_settings: no second row');

-- ===================================== settings / invites RLS ================================
select tests.authenticate_as_anon();
select throws_ok($$ select * from public.app_settings $$, '42501', null, 'app_settings: anon has no access');
select throws_ok($$ select * from public.signup_invites $$, '42501', null, 'signup_invites: anon has no access');

select tests.authenticate_as('gate_user');
select is((select count(*)::int from public.app_settings), 0, 'app_settings: a user reads nothing');
select is(tests.rows_affected($$ update public.app_settings set public_signup = false $$), 0,
  'app_settings: a user cannot change it');
select is((select count(*)::int from public.signup_invites), 0, 'signup_invites: a user reads nothing');
select throws_ok($$ insert into public.signup_invites (phone) values ('+923007776655') $$, '42501', null,
  'signup_invites: a user cannot invite');

select tests.authenticate_as('gate_admin');
select is(tests.rows_affected($$ update public.app_settings set public_signup = true $$), 1,
  'app_settings: an admin can change it');
select lives_ok($$ insert into public.signup_invites (phone) values ('+923007776655') $$,
  'signup_invites: an admin can invite');
select throws_ok($$ insert into public.signup_invites (phone) values ('03001234567') $$, '23514', null,
  'signup_invites: phones must be +923XXXXXXXXX');
select tests.clear_authentication();

-- ===================================== complete_onboarding ===================================
select ok(not has_function_privilege('anon', 'public.complete_onboarding(text, text, public.gender, boolean, uuid, uuid[], text, text)', 'execute'),
  'complete_onboarding: anon cannot execute it');

select tests.authenticate_as('newbie');
select throws_ok($$ select public.complete_onboarding('Sana', 'K', 'female', false,
    (select lahore from t_ids), array[(select i1 from t_ids), (select i2 from t_ids), (select i3 from t_ids)], 'en') $$,
  '22023', 'under_18', 'complete_onboarding: under-18 is rejected');
select throws_ok($$ select public.complete_onboarding('Sana', 'K', 'female', true,
    (select not_live from t_ids), array[(select i1 from t_ids), (select i2 from t_ids), (select i3 from t_ids)], 'en') $$,
  '22023', 'invalid_input', 'complete_onboarding: a city that is not live is rejected');
select throws_ok($$ select public.complete_onboarding('Sana', 'K', 'female', true,
    (select lahore from t_ids), array[(select i1 from t_ids), (select i2 from t_ids), (select i1 from t_ids)], 'en') $$,
  '22023', 'invalid_input', 'complete_onboarding: fewer than 3 distinct interests is rejected');
select throws_ok($$ select public.complete_onboarding('Sana', 'K', 'female', true,
    (select lahore from t_ids), array[(select i1 from t_ids), (select i2 from t_ids), (select off from t_ids)], 'en') $$,
  '22023', 'invalid_input', 'complete_onboarding: an interest of a hidden category is rejected');
select throws_ok($$ select public.complete_onboarding('R2D2', 'K', 'female', true,
    (select lahore from t_ids), array[(select i1 from t_ids), (select i2 from t_ids), (select i3 from t_ids)], 'en') $$,
  '22023', 'invalid_input', 'complete_onboarding: digits in the first name are rejected');
select tests.clear_authentication();
select is((select (first_name, is_18_confirmed, gender)::text from public.profiles where id = tests.user_id('newbie')),
  '(,f,)', 'complete_onboarding: rejected calls wrote nothing to the profile');
select is((select count(*)::int from public.user_interests where user_id = tests.user_id('newbie')), 0,
  'complete_onboarding: rejected calls wrote no interests');

select tests.authenticate_as('newbie');
select lives_ok($$ select public.complete_onboarding('  Sana  ', 'k', 'female', true,
    (select lahore from t_ids), array[(select i1 from t_ids), (select i2 from t_ids), (select i3 from t_ids)], 'ur') $$,
  'complete_onboarding: a valid profile is saved');
select lives_ok($$ select public.complete_onboarding('Sana', 'K', 'female', true,
    (select lahore from t_ids), array[(select i2 from t_ids), (select i3 from t_ids), (select i4 from t_ids)], 'ur') $$,
  'complete_onboarding: saving again replaces the interests');
select tests.clear_authentication();
select is((select (first_name, last_initial, gender, is_18_confirmed, locale)::text from public.profiles where id = tests.user_id('newbie')),
  '(Sana,K,female,t,ur)', 'complete_onboarding: profile fields are written and normalised');
select is((select array_agg(i.slug order by i.slug)::text from public.user_interests ui join public.interests i on i.id = ui.interest_id
            where ui.user_id = tests.user_id('newbie')),
  '{t-i2,t-i3,t-i4}', 'complete_onboarding: exactly the chosen interests are kept');

select tests.authenticate_as('locked_m');
select throws_ok($$ select public.complete_onboarding('Ali', 'R', 'female', true,
    (select lahore from t_ids), array[(select i1 from t_ids), (select i2 from t_ids), (select i3 from t_ids)], 'en') $$,
  '42501', 'gender_locked', 'complete_onboarding: a set gender cannot be changed');

select tests.clear_authentication();
select throws_ok($$ select public.complete_onboarding('Ali', 'R', 'male', true, null, null, 'en') $$,
  '42501', 'not_authenticated', 'complete_onboarding: needs a signed-in user');

select * from finish();
rollback;
