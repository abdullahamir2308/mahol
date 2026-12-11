-- Schema shape: tables, RLS everywhere, enums, indexes, triggers, function hardening, reference data.
begin;
select plan(48);

-- Tables and the view ---------------------------------------------------------------------------
select has_table('public', 'cities', 'cities exists');
select has_table('public', 'categories', 'categories exists');
select has_table('public', 'interests', 'interests exists');
select has_table('public', 'profiles', 'profiles exists');
select has_table('public', 'user_interests', 'user_interests exists');
select has_table('public', 'plans', 'plans exists');
select has_table('public', 'plan_private', 'plan_private exists');
select has_table('public', 'plan_members', 'plan_members exists');
select has_view('public', 'public_profiles', 'public_profiles view exists');

-- RLS on every table, and every table has at least one policy --------------------------------
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity $$,
  'RLS is enabled on every table in public');
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
       and not exists (select 1 from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) $$,
  'every table in public has at least one RLS policy');
-- Tripwire: a new view must come with audience/privacy tests (see 080_audience_everywhere).
select is(
  (select array_agg(viewname::text order by viewname) from pg_views where schemaname = 'public'),
  array['public_profiles'],
  'public_profiles is the only view in public');

-- Extensions and enums -----------------------------------------------------------------------
select ok(exists (select 1 from pg_extension where extname = 'postgis'), 'PostGIS is enabled');
select enum_has_labels('public', 'gender', array['male', 'female'], 'gender enum');
select enum_has_labels('public', 'plan_audience', array['men_only', 'women_only', 'family', 'mixed'], 'plan_audience enum');
select enum_has_labels('public', 'photo_visibility', array['everyone', 'members', 'women', 'nobody'], 'photo_visibility enum');
select enum_has_labels('public', 'plan_status', array['draft', 'published', 'full', 'cancelled', 'completed'], 'plan_status enum');
select enum_has_labels('public', 'member_status',
  array['requested', 'approved', 'declined', 'waitlisted', 'cancelled', 'removed'], 'member_status enum');

-- Discover indexes ----------------------------------------------------------------------------
select has_index('public', 'plans', 'plans_discover_idx', array['city_id', 'status', 'starts_at', 'id'], 'discover index');
select has_index('public', 'plans', 'plans_discover_category_idx',
  array['city_id', 'category_id', 'status', 'starts_at', 'id'], 'discover-by-category index');
select has_index('public', 'plans', 'plans_audience_idx', array['city_id', 'audience', 'status', 'starts_at'], 'audience index');
select has_index('public', 'plans', 'plans_location_gix', 'location GiST index');

-- Triggers --------------------------------------------------------------------------------------
select is_empty(
  $$ select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
       and not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname like '%set_updated_at') $$,
  'every table in public has an updated_at trigger');
select has_trigger('auth', 'users', 'on_auth_user_created', 'auth.users insert creates a profile');

-- Function hardening ----------------------------------------------------------------------------
select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and p.prosecdef
       and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) cfg where cfg like 'search_path=%') $$,
  'every SECURITY DEFINER function pins search_path');
select is_definer('public', 'join_plan', array['uuid'], 'join_plan is SECURITY DEFINER');
select is_definer('public', 'decide_request', array['uuid', 'boolean'], 'decide_request is SECURITY DEFINER');
select is_definer('public', 'cancel_membership', array['uuid', 'text'], 'cancel_membership is SECURITY DEFINER');
select is_definer('public', 'promote_waitlist', array['uuid'], 'promote_waitlist is SECURITY DEFINER');
select ok(
  pg_get_functiondef('public.join_plan(uuid)'::regprocedure) ~* 'from public\.plans p where p\.id = p_plan_id for no key update'
  and pg_get_functiondef('public.decide_request(uuid, boolean)'::regprocedure) ~* 'for no key update'
  and pg_get_functiondef('public.cancel_membership(uuid, text)'::regprocedure) ~* 'for no key update'
  and pg_get_functiondef('public.promote_waitlist(uuid)'::regprocedure) ~* 'for no key update',
  'membership RPCs lock the plan row FOR NO KEY UPDATE');
select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and p.prokind = 'f' and pg_get_functiondef(p.oid) ~* 'from public\.plans p where p\.id = [a-z_.]+ for update' $$,
  'no function locks plan rows with plain FOR UPDATE');
-- private.* is internal: anon can neither use the schema nor execute anything in it.
select ok(not has_schema_privilege('anon', 'private', 'usage'), 'anon has no USAGE on schema private');
select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'private' and has_function_privilege('anon', p.oid, 'execute') $$,
  'anon cannot EXECUTE any private.* function');
select is_empty(
  $$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'private'
       and exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                   where a.grantee = 0 and a.privilege_type = 'EXECUTE') $$,
  'no private.* function is executable by PUBLIC');
-- Realtime tripwire: these tables must not be broadcast until audience-safe channels exist (§3.5).
select is_empty(
  $$ select pubname || ':' || tablename from pg_publication_tables
     where schemaname = 'public' and tablename in ('plans', 'plan_members', 'plan_private', 'profiles') $$,
  'Realtime: plans, plan_members, plan_private and profiles are in no publication');
select ok(
  not has_function_privilege('anon', 'public.join_plan(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.decide_request(uuid, boolean)', 'execute')
  and not has_function_privilege('anon', 'public.cancel_membership(uuid, text)', 'execute')
  and not has_function_privilege('anon', 'public.promote_waitlist(uuid)', 'execute'),
  'anon cannot execute membership RPCs');
select ok(
  has_function_privilege('authenticated', 'public.join_plan(uuid)', 'execute')
  and has_function_privilege('authenticated', 'public.decide_request(uuid, boolean)', 'execute')
  and has_function_privilege('authenticated', 'public.cancel_membership(uuid, text)', 'execute')
  and has_function_privilege('authenticated', 'public.promote_waitlist(uuid)', 'execute'),
  'authenticated can execute membership RPCs');
select ok(
  not has_function_privilege('authenticated', 'private.promote_waitlist_locked(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'private.require_active_caller()', 'execute'),
  'RPC internals are not executable by API roles');

-- Reference data (migration-seeded, all environments) -----------------------------------------
select results_eq(
  $$ select slug from public.cities where is_live order by slug $$,
  $$ values ('islamabad'), ('lahore'), ('peshawar') $$,
  'Peshawar, Lahore and Islamabad are live');
select is((select is_live from public.cities where slug = 'rawalpindi'), false, 'Rawalpindi exists but is not live');
select results_eq(
  $$ select slug from public.categories order by sort $$,
  $$ values ('sports'), ('travel-trips'), ('tech-startups'), ('gaming-esports'), ('bikes-cars'), ('womens-circles') $$,
  'six day-1 categories in order');
select is_empty(
  $$ select slug from public.categories where coalesce(btrim(name_ur), '') = '' or name_ur !~ '[؀-ۿ]' $$,
  'every category has an Urdu (Arabic-script) name');
select is_empty(
  $$ select slug from public.cities where name_ur !~ '[؀-ۿ]' $$,
  'every city has an Urdu (Arabic-script) name');

-- Profile auto-creation and updated_at ---------------------------------------------------------
insert into auth.users (instance_id, id, aud, role, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', 'aaaaaaaa-0000-4000-8000-000000000001',
        'authenticated', 'authenticated', '{"locale":"ur"}');
select is((select count(*)::int from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 1,
  'a profile row is created for a new auth user');
select is((select locale from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 'ur',
  'profile locale comes from signup metadata when valid');
select is((select photo_visibility::text from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 'members',
  'photo_visibility defaults to members (privacy first)');
select is((select gender from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000001'), null,
  'gender starts unset (onboarding sets it)');

update public.profiles set updated_at = '2000-01-01', bio = 'hi' where id = 'aaaaaaaa-0000-4000-8000-000000000001';
select ok((select updated_at > '2000-01-02' from public.profiles where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'updated_at trigger overrides the timestamp on update');

select * from finish();
rollback;
