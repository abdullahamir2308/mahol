-- Profiles (1:1 with auth.users), user_interests, identity helpers and admin policies for
-- reference data. The raw profiles table is readable only by its owner and admins (§3.5);
-- everyone else reads public.public_profiles (created after plan_members exists).

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  first_name text check (first_name is null or char_length(btrim(first_name)) between 1 and 50),
  last_initial text check (last_initial is null or char_length(last_initial) = 1),
  gender public.gender,
  birth_year smallint check (birth_year is null or birth_year between 1900 and 2100),
  is_18_confirmed boolean not null default false,
  city_id uuid references public.cities (id) on delete restrict,
  bio text check (bio is null or char_length(bio) <= 500),
  avatar_path text check (avatar_path is null or char_length(avatar_path) <= 512),
  -- Privacy-first default; the user can widen it during onboarding.
  photo_visibility public.photo_visibility not null default 'members',
  hide_from_men boolean not null default false,
  locale text not null default 'en' check (locale in ('en', 'ur')),
  reliability_score numeric(5, 2) check (reliability_score is null or reliability_score between 0 and 100),
  is_verified_host boolean not null default false,
  role public.user_role not null default 'user',
  status public.account_status not null default 'active',
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index profiles_city_id_idx on public.profiles (city_id);

create table public.user_interests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  interest_id uuid not null references public.interests (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_interests_user_interest_key unique (user_id, interest_id)
);

create index user_interests_interest_id_idx on public.user_interests (interest_id);

create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();
create trigger user_interests_set_updated_at before update on public.user_interests
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------------------------
-- Identity helpers (SECURITY DEFINER so they can read profiles without recursing into RLS).
-- ---------------------------------------------------------------------------------------------

-- Gender of the signed-in user, or null (anon, deleted, or onboarding not finished).
create function private.current_profile_gender()
returns public.gender
language sql
stable
security definer
set search_path = ''
as $$
  select p.gender
  from public.profiles p
  where p.id = (select auth.uid())
    and p.deleted_at is null;
$$;

create function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.role = 'admin' and p.status = 'active' and p.deleted_at is null
       from public.profiles p
      where p.id = (select auth.uid())),
    false);
$$;

-- Audience rule (§1.3, §3.5): men_only -> male only, women_only -> female only, family -> all.
-- Unknown gender (null) sees family plans only.
create function private.audience_allows(p_audience public.plan_audience, p_gender public.gender)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_audience
    when 'men_only'::public.plan_audience then coalesce(p_gender = 'male'::public.gender, false)
    when 'women_only'::public.plan_audience then coalesce(p_gender = 'female'::public.gender, false)
    else true
  end;
$$;

grant execute on function private.current_profile_gender() to anon, authenticated, service_role;
grant execute on function private.is_admin() to anon, authenticated, service_role;
grant execute on function private.audience_allows(public.plan_audience, public.gender) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- New auth user -> profile row.
-- ---------------------------------------------------------------------------------------------
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_locale text := new.raw_user_meta_data ->> 'locale';
begin
  insert into public.profiles (id, locale)
  values (new.id, case when v_locale in ('en', 'ur') then v_locale else 'en' end)
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------------------------------
-- Profile guard: users cannot change system columns, and gender is locked once set (it drives
-- audience visibility, so self-service changes would defeat women_only/men_only). Admins can.
-- ---------------------------------------------------------------------------------------------
create function private.profiles_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id then
    raise exception 'protected_column' using errcode = '42501', detail = 'id';
  end if;

  if private.is_api_role() and not private.is_admin() then
    if new.role is distinct from old.role
       or new.status is distinct from old.status
       or new.is_verified_host is distinct from old.is_verified_host
       or new.reliability_score is distinct from old.reliability_score
       or new.deleted_at is distinct from old.deleted_at
       or new.created_at is distinct from old.created_at then
      raise exception 'protected_column' using errcode = '42501';
    end if;
    if old.gender is not null and new.gender is distinct from old.gender then
      raise exception 'gender_locked' using errcode = '42501';
    end if;
  end if;

  -- 18+ only (self-declared birth year).
  if new.birth_year is not null
     and new.birth_year > extract(year from now())::int - 18 then
    raise exception 'under_18' using errcode = '22023';
  end if;

  return new;
end;
$$;

create trigger profiles_guard before update on public.profiles
  for each row execute function private.profiles_guard();

-- ---------------------------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.user_interests enable row level security;

revoke all on public.profiles, public.user_interests from anon, authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, delete on public.user_interests to authenticated;

create policy profiles_select_own_or_admin on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));

create policy profiles_update_own_or_admin on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()))
  with check (id = (select auth.uid()) or (select private.is_admin()));

create policy user_interests_select_own_or_admin on public.user_interests
  for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));

create policy user_interests_insert_own on public.user_interests
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy user_interests_delete_own_or_admin on public.user_interests
  for delete to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));

-- Admins manage reference data and can see rows that are not live yet.
grant insert, update, delete on public.cities, public.categories, public.interests to authenticated;

create policy cities_admin_select on public.cities
  for select to authenticated using ((select private.is_admin()));
create policy cities_admin_insert on public.cities
  for insert to authenticated with check ((select private.is_admin()));
create policy cities_admin_update on public.cities
  for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy cities_admin_delete on public.cities
  for delete to authenticated using ((select private.is_admin()));

create policy categories_admin_select on public.categories
  for select to authenticated using ((select private.is_admin()));
create policy categories_admin_insert on public.categories
  for insert to authenticated with check ((select private.is_admin()));
create policy categories_admin_update on public.categories
  for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy categories_admin_delete on public.categories
  for delete to authenticated using ((select private.is_admin()));

create policy interests_admin_select on public.interests
  for select to authenticated using ((select private.is_admin()));
create policy interests_admin_insert on public.interests
  for insert to authenticated with check ((select private.is_admin()));
create policy interests_admin_update on public.interests
  for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy interests_admin_delete on public.interests
  for delete to authenticated using ((select private.is_admin()));
