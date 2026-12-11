-- RLS for profiles, user_interests and the public_profiles view (hide_from_men, photo_visibility).
-- Roles: owner, other male user, other female user, anon, admin (+ unknown-gender user).
begin;
select plan(54);

select tests.create_user('owner', 'female');
select tests.create_user('male', 'male');
select tests.create_user('female', 'female');
select tests.create_user('admin', 'male', 'admin');
select tests.create_user('nogender', null, 'user', false);
select tests.create_user('hidden', 'female');      -- hide_from_men
select tests.create_user('banned', 'male');
select tests.create_user('p_everyone', 'female');
select tests.create_user('p_women', 'female');
select tests.create_user('p_members', 'female');
select tests.create_user('p_nobody', 'female');
select tests.create_user('host', 'male');

update public.profiles set hide_from_men = true where id = tests.user_id('hidden');
update public.profiles set status = 'banned' where id = tests.user_id('banned');
update public.profiles set photo_visibility = 'everyone', avatar_path = 'avatars/e.webp' where id = tests.user_id('p_everyone');
update public.profiles set photo_visibility = 'women',    avatar_path = 'avatars/w.webp' where id = tests.user_id('p_women');
update public.profiles set photo_visibility = 'members',  avatar_path = 'avatars/m.webp' where id = tests.user_id('p_members');
update public.profiles set photo_visibility = 'nobody',   avatar_path = 'avatars/n.webp' where id = tests.user_id('p_nobody');

-- p_members and male are approved together in a family plan; female is not.
select tests.create_plan('Shared plan', 'host', 'family');
select tests.add_member('Shared plan', 'p_members', 'approved');
select tests.add_member('Shared plan', 'male', 'approved');

insert into public.interests (category_id, slug, name_en, name_ur)
select id, 'test-football', 'Football', 'فٹ بال' from public.categories where slug = 'sports';
insert into public.user_interests (user_id, interest_id)
select tests.user_id('owner'), id from public.interests where slug = 'test-football';

-- ======================================== profiles: select ====================================
select tests.authenticate_as('owner');
select is((select count(*)::int from public.profiles), 1, 'profiles: owner sees exactly their own row');
select is((select first_name from public.profiles where id = tests.user_id('owner')), 'Owner', 'profiles: owner reads own row');

select tests.authenticate_as('male');
select is((select count(*)::int from public.profiles where id = tests.user_id('owner')), 0,
  'profiles: other male user cannot read the raw row');

select tests.authenticate_as('female');
select is((select count(*)::int from public.profiles where id = tests.user_id('owner')), 0,
  'profiles: other female user cannot read the raw row');

select tests.authenticate_as('admin');
select is((select count(*)::int from public.profiles where id = tests.user_id('owner')), 1, 'profiles: admin reads any row');

select tests.authenticate_as_anon();
select throws_ok($$ select * from public.profiles $$, '42501', null, 'profiles: anon has no access');

-- ======================================== profiles: insert/delete =============================
select tests.authenticate_as('owner');
select throws_ok($$ insert into public.profiles (id) values (gen_random_uuid()) $$, '42501', null,
  'profiles: users cannot insert (created by the auth trigger)');
select throws_ok($$ delete from public.profiles where id = auth.uid() $$, '42501', null,
  'profiles: users cannot hard-delete');

-- ======================================== profiles: update ====================================
select is(tests.rows_affected($$ update public.profiles set bio = 'Hello' where id = auth.uid() $$), 1,
  'profiles: owner updates own bio');
select throws_ok($$ update public.profiles set role = 'admin' where id = auth.uid() $$, '42501', 'protected_column',
  'profiles: owner cannot self-promote to admin');
select throws_ok($$ update public.profiles set is_verified_host = true where id = auth.uid() $$, '42501', 'protected_column',
  'profiles: owner cannot self-verify as host');
select throws_ok($$ update public.profiles set status = 'active', deleted_at = now() where id = auth.uid() $$, '42501', 'protected_column',
  'profiles: owner cannot change status/deleted_at');
select throws_ok($$ update public.profiles set gender = 'male' where id = auth.uid() $$, '42501', 'gender_locked',
  'profiles: gender is locked once set');
select throws_ok($$ update public.profiles set birth_year = extract(year from now())::int - 10 where id = auth.uid() $$,
  '22023', 'under_18', 'profiles: under-18 birth year rejected');

select tests.authenticate_as('male');
select is(tests.rows_affected($$ update public.profiles set bio = 'Hacked' where id = tests.user_id('owner') $$), 0,
  'profiles: other male user cannot update');
select tests.authenticate_as('female');
select is(tests.rows_affected($$ update public.profiles set bio = 'Hacked' where id = tests.user_id('owner') $$), 0,
  'profiles: other female user cannot update');
select tests.authenticate_as_anon();
select throws_ok($$ update public.profiles set bio = 'Hacked' $$, '42501', null, 'profiles: anon cannot update');

select tests.authenticate_as('nogender');
select is(tests.rows_affected($$ update public.profiles set gender = 'female', is_18_confirmed = true, birth_year = 2000 where id = auth.uid() $$), 1,
  'profiles: a user can set gender once during onboarding');

select tests.authenticate_as('admin');
select is(tests.rows_affected($$ update public.profiles set is_verified_host = true where id = tests.user_id('owner') $$), 1,
  'profiles: admin can verify a host');
select is(tests.rows_affected($$ update public.profiles set gender = 'female' where id = tests.user_id('owner') $$), 1,
  'profiles: admin can correct gender');

select tests.clear_authentication();
select is((select bio from public.profiles where id = tests.user_id('owner')), 'Hello', 'profiles: denied updates left the row unchanged');
update public.profiles set gender = null, is_18_confirmed = false, birth_year = null where id = tests.user_id('nogender');

-- ======================================== public_profiles =====================================
select tests.authenticate_as_anon();
select throws_ok($$ select * from public.public_profiles $$, '42501', null, 'public_profiles: anon has no access');

select tests.authenticate_as('male');
select is((select count(*)::int from public.public_profiles where id = tests.user_id('owner')), 1,
  'public_profiles: male user sees a normal female profile');
select is((select count(*)::int from public.public_profiles where id = tests.user_id('hidden')), 0,
  'public_profiles: hide_from_men hides the profile from a male user');
select is((select count(*)::int from public.public_profiles where id = tests.user_id('banned')), 0,
  'public_profiles: banned users are hidden');
select is((select avatar_path from public.public_profiles where id = tests.user_id('p_everyone')), 'avatars/e.webp',
  'public_profiles: photo everyone -> visible to a male user');
select is((select avatar_path from public.public_profiles where id = tests.user_id('p_women')), null,
  'public_profiles: photo women -> hidden from a male user');
select is((select avatar_path from public.public_profiles where id = tests.user_id('p_members')), 'avatars/m.webp',
  'public_profiles: photo members -> visible to a fellow approved member');
select is((select avatar_path from public.public_profiles where id = tests.user_id('p_nobody')), null,
  'public_profiles: photo nobody -> hidden');
select is((select count(*)::int from public.public_profiles where id = tests.user_id('p_nobody')), 1,
  'public_profiles: photo nobody still returns the profile (without the photo)');

select tests.authenticate_as('female');
select is((select count(*)::int from public.public_profiles where id = tests.user_id('hidden')), 1,
  'public_profiles: hide_from_men profile is visible to a female user');
select is((select avatar_path from public.public_profiles where id = tests.user_id('p_women')), 'avatars/w.webp',
  'public_profiles: photo women -> visible to a female user');
select is((select avatar_path from public.public_profiles where id = tests.user_id('p_members')), null,
  'public_profiles: photo members -> hidden from a non-member');
select is((select avatar_path from public.public_profiles where id = tests.user_id('p_nobody')), null,
  'public_profiles: photo nobody -> hidden from a female user');

select tests.authenticate_as('nogender');
select is((select count(*)::int from public.public_profiles where id = tests.user_id('hidden')), 0,
  'public_profiles: hide_from_men also hides from users whose gender is unknown');
select is((select avatar_path from public.public_profiles where id = tests.user_id('p_women')), null,
  'public_profiles: photo women -> hidden from unknown gender');

select tests.authenticate_as('hidden');
select is((select count(*)::int from public.public_profiles where id = tests.user_id('hidden')), 1,
  'public_profiles: a hidden user sees themself');
select tests.authenticate_as('p_nobody');
select is((select avatar_path from public.public_profiles where id = tests.user_id('p_nobody')), 'avatars/n.webp',
  'public_profiles: owner always sees own photo');

select tests.authenticate_as('admin');
select is((select count(*)::int from public.public_profiles where id in (tests.user_id('hidden'), tests.user_id('banned'))), 1,
  'public_profiles: admin sees hide_from_men profiles; banned rows are hidden from everyone (use profiles)');
select is((select avatar_path from public.public_profiles where id = tests.user_id('p_nobody')), 'avatars/n.webp',
  'public_profiles: admin sees every photo');

select tests.authenticate_as('male');
select throws_ok($$ update public.public_profiles set bio = 'x' $$, '55000', null, 'public_profiles: read-only for users');

select tests.clear_authentication();
select hasnt_column('public', 'public_profiles', 'gender', 'public_profiles does not expose gender');
select hasnt_column('public', 'public_profiles', 'birth_year', 'public_profiles does not expose birth_year');
select hasnt_column('public', 'public_profiles', 'hide_from_men', 'public_profiles does not expose privacy flags');

-- ======================================== user_interests ======================================
select tests.authenticate_as('owner');
select is((select count(*)::int from public.user_interests), 1, 'user_interests: owner sees own interests');
select is(tests.rows_affected($$ delete from public.user_interests where user_id = auth.uid() $$), 1,
  'user_interests: owner can delete own');
select lives_ok(
  $$ insert into public.user_interests (user_id, interest_id)
     select auth.uid(), id from public.interests where slug = 'test-football' $$,
  'user_interests: owner can insert own');
select throws_ok($$ update public.user_interests set interest_id = interest_id $$, '42501', null,
  'user_interests: no updates (delete + insert instead)');

select tests.authenticate_as('male');
select is((select count(*)::int from public.user_interests where user_id = tests.user_id('owner')), 0,
  'user_interests: other male user cannot read');
select throws_ok(
  $$ insert into public.user_interests (user_id, interest_id)
     select tests.user_id('owner'), id from public.interests where slug = 'test-football' $$,
  '42501', null, 'user_interests: cannot insert for someone else');
select is(tests.rows_affected($$ delete from public.user_interests where user_id = tests.user_id('owner') $$), 0,
  'user_interests: other male user cannot delete');

select tests.authenticate_as('female');
select is((select count(*)::int from public.user_interests where user_id = tests.user_id('owner')), 0,
  'user_interests: other female user cannot read');

select tests.authenticate_as('admin');
select is((select count(*)::int from public.user_interests where user_id = tests.user_id('owner')), 1,
  'user_interests: admin can read');

select tests.authenticate_as_anon();
select throws_ok($$ select * from public.user_interests $$, '42501', null, 'user_interests: anon has no access');

select tests.clear_authentication();
select * from finish();
rollback;
