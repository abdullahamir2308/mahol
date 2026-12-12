-- Plan covers (docs/design.md §2.7.4): columns and checks, the plan-covers bucket, storage.objects
-- RLS (host allowed; other user, anon, suspended user, closed plan denied; admin can delete) and
-- cover fields in the public plan functions (never for restricted plans). JPEG uploads (the
-- WebKit fallback) and covers frozen on cancelled/completed plans.
begin;
select plan(61);

select tests.create_user('cov_host', 'female');
select tests.create_user('cov_host_m', 'male');
select tests.create_user('cov_other', 'female');
select tests.create_user('cov_susp', 'female');
select tests.create_user('cov_admin', 'male', 'admin');
select tests.create_user('cov_admin_susp', 'male', 'admin');
select tests.create_user('cov_male', 'male');
select tests.create_user('cov_nogender', null, 'user', false);

select tests.create_plan('Cover family', 'cov_host', 'family');
select tests.create_plan('Cover women', 'cov_host', 'women_only');
select tests.create_plan('Cover cancelled', 'cov_host', 'family', p_status => 'cancelled');
select tests.create_plan('Cover draft', 'cov_host', 'family', p_status => 'draft');
select tests.create_plan('Cover susp', 'cov_susp', 'family');
select tests.create_plan('Cover men', 'cov_host_m', 'men_only');
select tests.create_plan('Cover done', 'cov_host', 'family', p_status => 'completed');

-- Fixture objects as the migration owner (bypasses RLS).
insert into storage.objects (bucket_id, name)
values ('plan-covers', tests.plan_id('Cover family') || '/fixture0001-800.webp'),
       ('plan-covers', tests.plan_id('Cover family') || '/fixture0001-1600.webp'),
       ('plan-covers', tests.plan_id('Cover cancelled') || '/fixture0002-800.webp'),
       ('plan-covers', tests.plan_id('Cover susp') || '/fixture0003-800.webp');

update public.profiles set status = 'suspended'
 where id in (tests.user_id('cov_susp'), tests.user_id('cov_admin_susp'));

-- ======================================== columns and checks ====================================
select has_column('public', 'plans', 'cover_preset', 'plans.cover_preset exists');
select has_column('public', 'plans', 'cover_color', 'plans.cover_color exists');

select lives_ok(
  format($$ update public.plans set cover_preset = 'sports/3', cover_color = '#A1B2C3' where id = %L $$,
         tests.plan_id('Cover family')),
  'a library preset and a colour are accepted');
select throws_ok(
  format($$ update public.plans set cover_preset = '../etc/passwd' where id = %L $$, tests.plan_id('Cover family')),
  '23514', null, 'cover_preset must match <slug>/<n>');
select throws_ok(
  format($$ update public.plans set cover_preset = 'sports/0' where id = %L $$, tests.plan_id('Cover family')),
  '23514', null, 'cover_preset index starts at 1');
select throws_ok(
  format($$ update public.plans set cover_color = 'red' where id = %L $$, tests.plan_id('Cover family')),
  '23514', null, 'cover_color must be #RRGGBB');
select throws_ok(
  format($$ update public.plans set cover_path = %L where id = %L $$,
         tests.plan_id('Cover family') || '/fixture0001', tests.plan_id('Cover family')),
  '23514', null, 'cover_path and cover_preset cannot both be set');
select lives_ok(
  format($$ update public.plans set cover_preset = null, cover_path = %L where id = %L $$,
         tests.plan_id('Cover family') || '/fixture0001', tests.plan_id('Cover family')),
  'an upload base path under the plan''s own folder is accepted');
select throws_ok(
  format($$ update public.plans set cover_path = %L where id = %L $$,
         tests.plan_id('Cover women') || '/fixture0001', tests.plan_id('Cover family')),
  '23514', null, 'cover_path must be under the plan''s own folder');
select throws_ok(
  format($$ update public.plans set cover_path = %L where id = %L $$,
         tests.plan_id('Cover family') || '/../x', tests.plan_id('Cover family')),
  '23514', null, 'cover_path base must be a plain random name');
select lives_ok(
  format($$ update public.plans set cover_path = %L where id = %L $$,
         tests.plan_id('Cover draft') || '/jpegcover001.jpg', tests.plan_id('Cover draft')),
  'a JPEG upload base (<random>.jpg) is accepted');
select throws_ok(
  format($$ update public.plans set cover_path = %L where id = %L $$,
         tests.plan_id('Cover draft') || '/jpegcover001.png', tests.plan_id('Cover draft')),
  '23514', null, 'cover_path suffix can only be .jpg');
update public.plans set cover_path = null where id = tests.plan_id('Cover draft');
update public.plans set cover_path = null, cover_preset = 'womens-circles/2', cover_color = '#F2E4D8'
 where id = tests.plan_id('Cover women');
update public.plans set cover_preset = 'sports/1', cover_color = '#112233'
 where id = tests.plan_id('Cover men');

-- ======================================== bucket ================================================
select results_eq(
  $$ select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'plan-covers' $$,
  $$ values (true, 2097152::bigint, array['image/webp', 'image/jpeg']) $$,
  'plan-covers: public read, 2 MB, image/webp and image/jpeg (WebKit fallback) only');
select ok(not exists (
  select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
    and policyname like 'plan_covers%' and 'anon' = any(roles)),
  'no plan-covers policy is granted to anon');

-- ======================================== host ==================================================
select tests.authenticate_as('cov_host');
select lives_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$,
         tests.plan_id('Cover family') || '/newcover0001-800.webp'),
  'host: can upload to their plan''s folder');
select lives_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$,
         tests.plan_id('Cover draft') || '/newcover0002-1600.webp'),
  'host: can upload to a draft plan''s folder');
select lives_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$,
         tests.plan_id('Cover draft') || '/jpegcover001-800.jpg'),
  'host: can upload a JPEG variant (<random>-800.jpg)');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$,
         tests.plan_id('Cover family') || '/evil.svg'),
  '42501', null, 'host: only <random>-{800,1600}.webp names');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$,
         tests.plan_id('Cover family') || '/newcover0007-800.png'),
  '42501', null, 'host: no other extensions (.png)');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$,
         tests.plan_id('Cover done') || '/newcover0008-800.webp'),
  '42501', null, 'host: cannot upload to a completed plan');
select throws_ok(
  format($$ update storage.objects set name = %L where name = %L $$,
         tests.plan_id('Cover susp') || '/movedcover01-800.webp',
         tests.plan_id('Cover family') || '/fixture0001-800.webp'),
  '42501', null, 'host: cannot move their object into another plan''s folder');
select throws_ok(
  format($$ update storage.objects set name = %L where name = %L $$,
         tests.plan_id('Cover family') || '/evil.svg',
         tests.plan_id('Cover family') || '/fixture0001-800.webp'),
  '42501', null, 'host: cannot rename their object to a bad name');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$,
         tests.plan_id('Cover family') || '/a/b/newcover0003-800.webp'),
  '42501', null, 'host: no nested folders');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$,
         tests.plan_id('Cover cancelled') || '/newcover0004-800.webp'),
  '42501', null, 'host: cannot upload to a cancelled plan');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$,
         tests.plan_id('Cover susp') || '/newcover0005-800.webp'),
  '42501', null, 'host: cannot upload to someone else''s plan');
select throws_ok(
  $$ insert into storage.objects (bucket_id, name) values ('plan-covers', 'not-a-uuid/newcover0006-800.webp') $$,
  '42501', null, 'host: the first segment must be a plan id');
select is(
  (select count(*)::int from storage.objects where bucket_id = 'plan-covers'
     and name like tests.plan_id('Cover family') || '/%'),
  3, 'host: can list their plan''s folder');
select is(
  (select count(*)::int from storage.objects where bucket_id = 'plan-covers'
     and name like tests.plan_id('Cover susp') || '/%'),
  0, 'host: cannot list another plan''s folder');
select is(
  tests.rows_affected(format($$ update storage.objects set metadata = '{"x":1}' where name = %L $$,
    tests.plan_id('Cover family') || '/fixture0001-800.webp')),
  1, 'host: can update (upsert) their object');
select is(
  tests.rows_affected(format($$ update storage.objects set metadata = '{"x":1}' where name = %L $$,
    tests.plan_id('Cover cancelled') || '/fixture0002-800.webp')),
  0, 'host: cannot update objects of a cancelled plan');
select throws_ok(
  format($$ update public.plans set cover_preset = 'sports/2', cover_color = '#112233' where id = %L $$,
         tests.plan_id('Cover cancelled')),
  '22023', 'cover_locked', 'host: cannot change the cover of a cancelled plan');
select throws_ok(
  format($$ update public.plans set cover_preset = 'sports/2', cover_color = '#112233' where id = %L $$,
         tests.plan_id('Cover done')),
  '22023', 'cover_locked', 'host: cannot change the cover of a completed plan');
select lives_ok(
  format($$ update public.plans set cover_preset = 'sports/4', cover_color = '#445566' where id = %L $$,
         tests.plan_id('Cover draft')),
  'host: can still change the cover of an open plan');
select set_config('storage.allow_delete_query', 'true', true);
select is(
  tests.rows_affected(format($$ delete from storage.objects where name = %L $$,
    tests.plan_id('Cover family') || '/fixture0001-1600.webp')),
  1, 'host: can delete their object');
select is(
  tests.rows_affected(format($$ delete from storage.objects where name = %L $$,
    tests.plan_id('Cover susp') || '/fixture0003-800.webp')),
  0, 'host: cannot delete another plan''s object');

-- ======================================== another user ==========================================
select tests.authenticate_as('cov_other');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$,
         tests.plan_id('Cover family') || '/othercover01-800.webp'),
  '42501', null, 'other user: cannot upload to the plan''s folder');
select is(
  (select count(*)::int from storage.objects where bucket_id = 'plan-covers'),
  0, 'other user: cannot list any plan folder');
select is(
  tests.rows_affected(format($$ update storage.objects set metadata = '{}' where name = %L $$,
    tests.plan_id('Cover family') || '/fixture0001-800.webp')),
  0, 'other user: cannot overwrite the cover');
select is(
  tests.rows_affected(format($$ delete from storage.objects where name = %L $$,
    tests.plan_id('Cover family') || '/fixture0001-800.webp')),
  0, 'other user: cannot delete the cover');

-- ======================================== anon ==================================================
select tests.authenticate_as_anon();
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$,
         tests.plan_id('Cover family') || '/anoncover001-800.webp'),
  '42501', null, 'anon: cannot upload');
select is((select count(*)::int from storage.objects where bucket_id = 'plan-covers'), 0,
  'anon: cannot list (public reads go through the object URL)');
select is(
  tests.rows_affected(format($$ delete from storage.objects where name = %L $$,
    tests.plan_id('Cover family') || '/fixture0001-800.webp')),
  0, 'anon: cannot delete');

-- ======================================== suspended host ========================================
select tests.authenticate_as('cov_susp');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$,
         tests.plan_id('Cover susp') || '/suspcover001-800.webp'),
  '42501', null, 'suspended host: cannot upload to their own plan');
select is(
  tests.rows_affected(format($$ delete from storage.objects where name = %L $$,
    tests.plan_id('Cover susp') || '/fixture0003-800.webp')),
  0, 'suspended host: cannot delete');

-- ======================================== admin =================================================
select tests.authenticate_as('cov_admin_susp');
select is(
  tests.rows_affected(format($$ delete from storage.objects where name = %L $$,
    tests.plan_id('Cover susp') || '/fixture0003-800.webp')),
  0, 'suspended admin: cannot delete');
select tests.authenticate_as('cov_admin');
select lives_ok(
  format($$ update public.plans set cover_preset = 'sports/2', cover_color = '#112233' where id = %L $$,
         tests.plan_id('Cover done')),
  'admin: can change the cover of a completed plan (moderation)');
select throws_ok(
  format($$ insert into storage.objects (bucket_id, name) values ('plan-covers', %L) $$,
         tests.plan_id('Cover family') || '/admincover01-800.webp'),
  '42501', null, 'admin: does not upload covers for hosts');
select is(
  tests.rows_affected(format($$ delete from storage.objects where name = %L $$,
    tests.plan_id('Cover susp') || '/fixture0003-800.webp')),
  1, 'admin: can delete any plan cover (moderation)');

-- ======================================== public functions ======================================
select tests.authenticate_as_anon();
select results_eq(
  format($$ select cover_path, cover_preset, cover_color from public.get_public_plan(%L) $$, tests.plan_id('Cover family')),
  format($$ values (%L::text, null::text, '#A1B2C3'::text) $$, tests.plan_id('Cover family') || '/fixture0001'),
  'anon: family plan returns its cover fields');
select results_eq(
  format($$ select cover_path, cover_preset, cover_color from public.get_public_plan(%L) $$, tests.plan_id('Cover women')),
  $$ values (null::text, null::text, null::text) $$,
  'anon: women_only plan returns NO cover (brand fallback)');
select results_eq(
  format($$ select cover_preset, cover_color from public.get_public_plan(%L) $$, tests.plan_id('Cover men')),
  $$ values (null::text, null::text) $$,
  'anon: men_only plan returns NO cover');
select is(
  (select cover_color from public.list_public_plan_previews((select id from public.cities where slug = 'lahore'), 10)
    where id = tests.plan_id('Cover family')),
  '#A1B2C3', 'anon: previews return the cover fields');

select tests.authenticate_as('cov_other');
select results_eq(
  format($$ select restricted, cover_preset, cover_color from public.get_public_plan(%L) $$, tests.plan_id('Cover women')),
  $$ values (false, 'womens-circles/2'::text, '#F2E4D8'::text) $$,
  'woman: women_only plan returns its cover');
select is(
  (select cover_preset from public.plans where id = tests.plan_id('Cover women')),
  'womens-circles/2', 'woman: plans table exposes cover_preset under the audience RLS');

select tests.authenticate_as('cov_male');
select is_empty(
  format($$ select * from public.get_public_plan(%L) $$, tests.plan_id('Cover women')),
  'man: women_only plan (and its cover) stays invisible');
select is_empty(
  format($$ select cover_preset from public.plans where id = %L $$, tests.plan_id('Cover women')),
  'man: plans table hides the women_only cover');
select results_eq(
  format($$ select cover_preset from public.get_public_plan(%L) $$, tests.plan_id('Cover men')),
  $$ values ('sports/1'::text) $$,
  'man: men_only plan returns its cover');

select tests.authenticate_as('cov_other');
select is_empty(
  format($$ select * from public.get_public_plan(%L) $$, tests.plan_id('Cover men')),
  'woman: men_only plan (and its cover) stays invisible');

select tests.authenticate_as('cov_nogender');
select results_eq(
  format($$ select restricted, title, cover_path, cover_preset, cover_color from public.get_public_plan(%L) $$,
         tests.plan_id('Cover women')),
  $$ values (true, null::text, null::text, null::text, null::text) $$,
  'no gender yet: women_only plan is restricted, with no cover');
select results_eq(
  format($$ select restricted, title, cover_path, cover_preset, cover_color from public.get_public_plan(%L) $$,
         tests.plan_id('Cover men')),
  $$ values (true, null::text, null::text, null::text, null::text) $$,
  'no gender yet: men_only plan is restricted, with no cover');
select results_eq(
  format($$ select restricted, cover_path from public.get_public_plan(%L) $$, tests.plan_id('Cover family')),
  format($$ values (false, %L::text) $$, tests.plan_id('Cover family') || '/fixture0001'),
  'no gender yet: family plan returns its cover');

select tests.clear_authentication();
select * from finish();
rollback;
