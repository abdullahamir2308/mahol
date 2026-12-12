-- Mahol demo data: LOCAL AND STAGING ONLY. Never run against production (docs/ops.md §8.4).
-- Reference data (cities, categories) lives in migrations; this file adds demo users and plans.
--
-- 40 users with ids 00000000-0000-4000-8000-0000000000NN and phones +9230000000NN.
-- Test OTP (config.jsonc, code 123456):
--   +923000000001 male user        +923000000002 female user     +923000000003 admin (male)
--   +923000000004 female host (verified)                          +923000000005 male host (verified)
-- Also: 06 ambassador; 08 and 14 hide_from_men; 10, 11, 16, 17 verified hosts.
-- 60 plans across categories, audiences, cities and dates (a few drafts and completed ones).

-- Sign-up is open locally and in CI (the migration default is closed; production never runs seed).
update public.app_settings set public_signup = true;

-- Users ---------------------------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, phone, phone_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, phone_change, phone_change_token, reauthentication_token
)
select
  '00000000-0000-0000-0000-000000000000',
  ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'authenticated', 'authenticated',
  '9230000000' || lpad(n::text, 2, '0'),
  now(),
  '{"provider":"phone","providers":["phone"]}'::jsonb,
  '{"seed":true}'::jsonb,
  now(), now(),
  '', '', '', '', '', '', '', ''
from generate_series(1, 40) as n;

insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select
  gen_random_uuid(),
  u.id,
  u.id::text,
  'phone',
  jsonb_build_object('sub', u.id::text, 'phone', u.phone, 'phone_verified', true),
  now(), now(), now()
from auth.users u
where u.raw_user_meta_data ->> 'seed' = 'true';

-- Profiles (rows were created by the on_auth_user_created trigger) -----------------------------
with names as (
  select
    array['Ahmed','Bilal','Hamza','Usman','Ali','Fahad','Zain','Saad','Hassan','Imran',
          'Omar','Faisal','Haris','Danish','Junaid','Shoaib','Waqas','Yasir','Arslan','Talha'] as male,
    array['Ayesha','Fatima','Zainab','Maryam','Hira','Sana','Mahnoor','Iqra','Amna','Rabia',
          'Sidra','Noor','Hina','Kinza','Areeba','Laiba','Mehwish','Saba','Anam','Zara'] as female,
    array(select id from public.cities where is_live order by slug) as cities
),
spec as (
  select
    n,
    ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid as id,
    case
      when n in (1, 3, 5) then 'male'
      when n in (2, 4) then 'female'
      when n % 2 = 1 then 'male'
      else 'female'
    end::public.gender as gender
  from generate_series(1, 40) as n
)
update public.profiles p
set
  first_name = case when s.gender = 'male' then names.male[1 + (s.n % 20)] else names.female[1 + (s.n % 20)] end,
  last_initial = substr('ABCDEFGHIKLMNRSTUWYZ', 1 + (s.n % 20), 1),
  gender = s.gender,
  birth_year = 1985 + (s.n % 18),
  is_18_confirmed = true,
  city_id = names.cities[1 + (s.n % 3)],
  bio = 'Demo user ' || s.n || '. Loves meeting new people through shared interests.',
  photo_visibility = (array['everyone','members','women','nobody'])[1 + (s.n % 4)]::public.photo_visibility,
  hide_from_men = s.n in (8, 14),
  locale = case when s.n % 3 = 0 then 'ur' else 'en' end,
  is_verified_host = s.n in (4, 5, 10, 11, 16, 17),
  role = case when s.n = 3 then 'admin' when s.n = 6 then 'ambassador' else 'user' end::public.user_role
from spec s, names
where p.id = s.id;

-- Demo interests -------------------------------------------------------------------------------
insert into public.interests (category_id, slug, name_en, name_ur, sort)
select c.id, i.slug, i.name_en, i.name_ur, i.sort
from (values
  ('sports',         'cricket',        'Cricket',        'کرکٹ',          10),
  ('sports',         'football',       'Football',       'فٹ بال',        20),
  ('sports',         'badminton',      'Badminton',      'بیڈمنٹن',       30),
  ('travel-trips',   'hiking',         'Hiking',         'ہائیکنگ',       10),
  ('travel-trips',   'road-trips',     'Road trips',     'روڈ ٹرپس',      20),
  ('tech-startups',  'coding',         'Coding',         'کوڈنگ',         10),
  ('tech-startups',  'startup-talks',  'Startup talks',  'اسٹارٹ اپ گفتگو', 20),
  ('gaming-esports', 'pc-gaming',      'PC gaming',      'پی سی گیمنگ',   10),
  ('gaming-esports', 'board-games',    'Board games',    'بورڈ گیمز',     20),
  ('bikes-cars',     'motorbikes',     'Motorbikes',     'موٹر سائیکلیں', 10),
  ('bikes-cars',     'car-meets',      'Car meets',      'کار میٹس',      20),
  ('womens-circles', 'book-club',      'Book club',      'بک کلب',        10),
  ('womens-circles', 'crafts',         'Crafts',         'دستکاری',       20)
) as i(category_slug, slug, name_en, name_ur, sort)
join public.categories c on c.slug = i.category_slug;

insert into public.user_interests (user_id, interest_id)
select p.id, i.id
from public.profiles p
join lateral (
  select id from public.interests order by md5(p.id::text || interests.slug) limit 3
) i on true
where p.id::text like '00000000-0000-4000-8000-%';

-- Plans ----------------------------------------------------------------------------------------
do $$
declare
  v_categories public.categories[] := array(select c from public.categories c order by c.sort);
  v_cities uuid[] := array(select id from public.cities where is_live order by slug);
  v_female_hosts uuid[] := array(
    select id from public.profiles
    where gender = 'female' and id::text like '00000000-0000-4000-8000-%' and not hide_from_men
    order by id);
  v_male_hosts uuid[] := array(
    select id from public.profiles
    where gender = 'male' and role <> 'admin' and id::text like '00000000-0000-4000-8000-%'
    order by id);
  v_cat public.categories;
  v_host uuid;
  v_gender public.gender;
  v_audience public.plan_audience;
  v_status public.plan_status;
  v_starts timestamptz;
  v_plan_id uuid;
  v_capacity int;
  i int;
begin
  for i in 1..60 loop
    v_cat := v_categories[1 + (i % 6)];
    if v_cat.slug = 'womens-circles' or i % 2 = 0 then
      v_host := v_female_hosts[1 + (i % array_length(v_female_hosts, 1))];
      v_gender := 'female';
    else
      v_host := v_male_hosts[1 + (i % array_length(v_male_hosts, 1))];
      v_gender := 'male';
    end if;

    v_audience := case
      when v_cat.slug = 'womens-circles' then 'women_only'
      when i % 3 = 0 then 'family'
      when v_gender = 'female' then 'women_only'
      else 'men_only'
    end;

    v_status := case when i > 56 then 'completed' when i % 20 = 0 then 'draft' else 'published' end;
    v_starts := case
      when v_status = 'completed' then date_trunc('hour', now()) - make_interval(days => i - 50)
      else date_trunc('hour', now()) + make_interval(days => 1 + (i % 30), hours => 8 + (i % 12))
    end;
    v_capacity := 4 + (i % 9);

    insert into public.plans (
      host_id, category_id, city_id, title, description, starts_at, ends_at,
      area_name, location, capacity, cost_per_person_pkr, cost_note,
      audience, join_mode, skill_level, status
    ) values (
      v_host, v_cat.id, v_cities[1 + (i % 3)],
      v_cat.name_en || ' meetup #' || i,
      'Demo plan ' || i || ' for ' || v_cat.name_en || '. Come along and meet people who share the interest.',
      v_starts, v_starts + interval '3 hours',
      (array['F-7 Markaz','DHA Phase 5','University Town','Gulberg','Blue Area','Hayatabad'])[1 + (i % 6)],
      extensions.st_setsrid(extensions.st_makepoint(71.5 + (i % 3) * 1.4, 33.6 + (i % 5) * 0.1), 4326)::extensions.geography,
      v_capacity,
      (i % 4) * 500,
      case when i % 4 = 0 then null else 'Split equally on the day' end,
      v_audience,
      case when i % 2 = 0 then 'open' else 'approval' end::public.join_mode,
      (array['any','beginner','intermediate','advanced'])[1 + (i % 4)]::public.skill_level,
      v_status
    ) returning id into v_plan_id;

    insert into public.plan_private (plan_id, meeting_point_text, maps_url)
    values (v_plan_id, 'Main gate, next to the tea stall (demo ' || i || ')',
            'https://maps.google.com/?q=' || (33.6 + (i % 5) * 0.1) || ',' || (71.5 + (i % 3) * 1.4));

    -- A few compatible members per non-draft plan.
    if v_status <> 'draft' then
      insert into public.plan_members (plan_id, user_id, role, status, requested_at, decided_at)
      select v_plan_id, p.id, 'member',
             case when k % 3 = 0 then 'requested' else 'approved' end::public.member_status,
             now() - make_interval(hours => k::int),
             case when k % 3 = 0 then null else now() end
      from (
        select pr.id, row_number() over (order by md5(pr.id::text || i)) as k
        from public.profiles pr
        where pr.id <> v_host
          and pr.id::text like '00000000-0000-4000-8000-%'
          and private.audience_allows(v_audience, pr.gender)
      ) p
      where p.k <= least(v_capacity - 1, 1 + (i % 4));
    end if;
  end loop;
end;
$$;
