-- RLS matrix for reference tables: cities, categories, interests.
-- Roles: anon, user_male, user_female, admin (no per-row owner on reference data).
begin;
select plan(39);

select tests.create_user('male', 'male');
select tests.create_user('female', 'female');
select tests.create_user('admin', 'male', 'admin');
update public.cities set is_live = false where slug = 'rawalpindi';
select set_config('tests.cities', (select count(*)::text from public.cities), true);

insert into public.interests (category_id, slug, name_en, name_ur)
select id, 'test-cricket', 'Cricket', 'کرکٹ' from public.categories where slug = 'sports';
insert into public.categories (slug, name_en, name_ur, is_live) values ('test-hidden', 'Hidden', 'پوشیدہ', false);
insert into public.interests (category_id, slug, name_en, name_ur)
select id, 'test-hidden-interest', 'Hidden interest', 'پوشیدہ دلچسپی' from public.categories where slug = 'test-hidden';

-- ======================================== cities ==============================================
select tests.authenticate_as_anon();
select is((select count(*)::text from public.cities), current_setting('tests.cities'), 'cities: anon sees every city');
select is((select name_en from public.cities where slug = 'rawalpindi' and not is_live), 'Rawalpindi', 'cities: a closed city keeps its name for everyone');
select throws_ok($$ insert into public.cities (slug, name_en, name_ur) values ('x', 'X', 'ایکس') $$,
  '42501', null, 'cities: anon cannot insert');
select throws_ok($$ update public.cities set name_en = 'X' $$, '42501', null, 'cities: anon cannot update');
select throws_ok($$ delete from public.cities $$, '42501', null, 'cities: anon cannot delete');

select tests.authenticate_as('male');
select is((select count(*)::text from public.cities), current_setting('tests.cities'), 'cities: male user sees every city');
select throws_ok($$ insert into public.cities (slug, name_en, name_ur) values ('x', 'X', 'ایکس') $$,
  '42501', null, 'cities: male user cannot insert');
select is(tests.rows_affected($$ update public.cities set name_en = 'Hacked' where slug = 'lahore' $$), 0,
  'cities: male user cannot update');
select is(tests.rows_affected($$ delete from public.cities where slug = 'lahore' $$), 0,
  'cities: male user cannot delete');

select tests.authenticate_as('female');
select is((select count(*)::text from public.cities), current_setting('tests.cities'), 'cities: female user sees every city');
select throws_ok($$ insert into public.cities (slug, name_en, name_ur) values ('x', 'X', 'ایکس') $$,
  '42501', null, 'cities: female user cannot insert');
select is(tests.rows_affected($$ update public.cities set name_en = 'Hacked' where slug = 'lahore' $$), 0,
  'cities: female user cannot update');
select is(tests.rows_affected($$ delete from public.cities where slug = 'lahore' $$), 0,
  'cities: female user cannot delete');

select tests.authenticate_as('admin');
select is((select count(*)::text from public.cities), current_setting('tests.cities'), 'cities: admin sees every city');
select lives_ok($$ insert into public.cities (slug, name_en, name_ur) values ('test-city', 'Test', 'ٹیسٹ') $$,
  'cities: admin can insert');
select is(tests.rows_affected($$ update public.cities set name_en = 'Test 2' where slug = 'test-city' $$), 1,
  'cities: admin can update');
select is(tests.rows_affected($$ delete from public.cities where slug = 'test-city' $$), 1,
  'cities: admin can delete');

-- ======================================== categories ==========================================
select tests.authenticate_as_anon();
select is((select count(*)::int from public.categories), 6, 'categories: anon sees the 6 live categories');
select throws_ok($$ insert into public.categories (slug, name_en, name_ur) values ('x', 'X', 'ایکس') $$,
  '42501', null, 'categories: anon cannot insert');

select tests.authenticate_as('male');
select is((select count(*)::int from public.categories where slug = 'test-hidden'), 0,
  'categories: male user cannot see non-live categories');
select throws_ok($$ insert into public.categories (slug, name_en, name_ur) values ('x', 'X', 'ایکس') $$,
  '42501', null, 'categories: male user cannot insert');
select is(tests.rows_affected($$ update public.categories set name_en = 'Hacked' where slug = 'sports' $$), 0,
  'categories: male user cannot update');
select is(tests.rows_affected($$ delete from public.categories where slug = 'test-hidden' $$), 0,
  'categories: male user cannot delete');

select tests.authenticate_as('female');
select is((select count(*)::int from public.categories), 6, 'categories: female user sees live categories');
select is(tests.rows_affected($$ update public.categories set name_en = 'Hacked' where slug = 'sports' $$), 0,
  'categories: female user cannot update');

select tests.authenticate_as('admin');
select is((select count(*)::int from public.categories), 7, 'categories: admin sees non-live categories');
select is(tests.rows_affected($$ update public.categories set sort = 99 where slug = 'test-hidden' $$), 1,
  'categories: admin can update');
select lives_ok($$ insert into public.categories (slug, name_en, name_ur) values ('test-cat', 'T', 'ٹی') $$,
  'categories: admin can insert');
select is(tests.rows_affected($$ delete from public.categories where slug = 'test-cat' $$), 1,
  'categories: admin can delete');

-- ======================================== interests ===========================================
select tests.authenticate_as_anon();
select is((select count(*)::int from public.interests where slug = 'test-cricket'), 1,
  'interests: anon sees interests of live categories');
select is((select count(*)::int from public.interests where slug = 'test-hidden-interest'), 0,
  'interests: anon cannot see interests of non-live categories');
select throws_ok($$ delete from public.interests $$, '42501', null, 'interests: anon cannot delete');

select tests.authenticate_as('male');
select is((select count(*)::int from public.interests where slug = 'test-cricket'), 1, 'interests: male user sees live interests');
select throws_ok(
  $$ insert into public.interests (category_id, slug, name_en, name_ur)
     select id, 'x', 'X', 'ایکس' from public.categories where slug = 'sports' $$,
  '42501', null, 'interests: male user cannot insert');
select is(tests.rows_affected($$ update public.interests set name_en = 'Hacked' where slug = 'test-cricket' $$), 0,
  'interests: male user cannot update');

select tests.authenticate_as('female');
select is(tests.rows_affected($$ delete from public.interests where slug = 'test-cricket' $$), 0,
  'interests: female user cannot delete');

select tests.authenticate_as('admin');
select is((select count(*)::int from public.interests where slug like 'test-%'), 2, 'interests: admin sees all');
select is(tests.rows_affected($$ update public.interests set sort = 5 where slug = 'test-cricket' $$), 1,
  'interests: admin can update');
select is(tests.rows_affected($$ delete from public.interests where slug = 'test-hidden-interest' $$), 1,
  'interests: admin can delete');

select tests.clear_authentication();
select * from finish();
rollback;
