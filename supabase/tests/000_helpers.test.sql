-- Shared pgTAP helpers. This file runs first (files run in name order) and COMMITS, so the
-- other test files can call tests.*. The `tests` schema exists only in local/CI databases where
-- `supabase test db` runs; no migration creates it.
begin;

create extension if not exists pgtap with schema extensions;

create schema if not exists tests;
grant usage on schema tests to anon, authenticated, service_role;

-- Create an auth user (the trigger creates the profile) and complete the profile.
create or replace function tests.create_user(
  p_key text,
  p_gender public.gender default null,
  p_role public.user_role default 'user',
  p_complete boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
          jsonb_build_object('test_key', p_key), '{}'::jsonb, now(), now());
  update public.profiles
     -- Names follow the onboarding rules (profiles_first_name_format): digits in keys are dropped.
     set first_name = initcap(btrim(regexp_replace(replace(p_key, '_', ' '), '[0-9]', '', 'g'))),
         last_initial = 'T',
         gender = p_gender,
         role = p_role,
         birth_year = case when p_complete then 1995 end,
         is_18_confirmed = p_complete,
         city_id = (select id from public.cities where slug = 'lahore')
   where id = v_id;
  return v_id;
end;
$$;

create or replace function tests.user_id(p_key text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from auth.users where raw_user_meta_data ->> 'test_key' = p_key;
$$;

-- Create a plan directly (bypasses RLS/guards; the host membership row is added by trigger).
create or replace function tests.create_plan(
  p_title text,
  p_host_key text,
  p_audience public.plan_audience,
  p_capacity integer default 10,
  p_join_mode public.join_mode default 'approval',
  p_status public.plan_status default 'published',
  p_city_slug text default 'lahore',
  p_category_slug text default 'sports',
  p_starts_at timestamptz default now() + interval '3 days'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, join_mode, status)
  values (
    tests.user_id(p_host_key),
    (select id from public.categories where slug = p_category_slug),
    (select id from public.cities where slug = p_city_slug),
    p_title, p_starts_at, p_capacity, p_audience, p_join_mode, p_status)
  returning id into v_id;
  insert into public.plan_private (plan_id, meeting_point_text, maps_url)
  values (v_id, 'Exact spot for ' || p_title, 'https://maps.google.com/?q=31.5,74.3');
  return v_id;
end;
$$;

create or replace function tests.plan_id(p_title text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.plans where title = p_title;
$$;

-- Add a membership directly (fixture only; real code goes through the RPCs).
create or replace function tests.add_member(p_plan_title text, p_user_key text, p_status public.member_status)
returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into public.plan_members (plan_id, user_id, role, status)
  values (tests.plan_id(p_plan_title), tests.user_id(p_user_key), 'member', p_status)
  returning id;
$$;

create or replace function tests.member_id(p_plan_title text, p_user_key text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.plan_members
  where plan_id = tests.plan_id(p_plan_title) and user_id = tests.user_id(p_user_key);
$$;

create or replace function tests.member_status(p_plan_title text, p_user_key text)
returns public.member_status
language sql
stable
security definer
set search_path = ''
as $$
  select status from public.plan_members
  where plan_id = tests.plan_id(p_plan_title) and user_id = tests.user_id(p_user_key);
$$;

-- Become a signed-in user for the rest of the transaction (Data API equivalent).
create or replace function tests.authenticate_as(p_key text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid := tests.user_id(p_key);
begin
  if v_id is null then
    raise exception 'tests.authenticate_as: unknown user %', p_key;
  end if;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_id, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_id::text, true);
end;
$$;

create or replace function tests.authenticate_as_anon()
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform set_config('role', 'anon', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

-- Back to the migration owner (postgres); allowed because the session user is postgres.
create or replace function tests.clear_authentication()
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

-- Run a DML statement as the CURRENT role (security invoker, so RLS applies) and return the
-- number of rows it touched. Lets tests assert "0 rows" for RLS-filtered UPDATE/DELETE.
create or replace function tests.rows_affected(p_sql text)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

select plan(1);
select has_function('tests', 'authenticate_as', array['text'], 'test helpers are installed');
select * from finish();

commit;
