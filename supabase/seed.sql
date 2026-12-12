-- Mahol demo data: LOCAL AND STAGING ONLY. Never run against production (docs/ops.md §8.4).
-- Reference data (cities, categories) lives in migrations; this file adds demo users and plans.
--
-- 40 users with ids 00000000-0000-4000-8000-0000000000NN and phones +9230000000NN.
-- Test OTP (config.jsonc, code 123456):
--   +923000000001 male user        +923000000002 female user     +923000000003 admin (male)
--   +923000000004 female host (verified)                          +923000000005 male host (verified)
-- Also: 06 ambassador; 08 and 14 hide_from_men; 10, 11, 16, 17 verified hosts.
-- 60 plans across categories, audiences, cities and dates (a few drafts and completed ones), with
-- realistic titles, descriptions and neighbourhoods (no venue brand names), curated library covers
-- (every fifth plan left on the automatic cover) and a few plans written in Urdu.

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
  bio = (array[
    'New to the city and looking for people to play sport with on weekends.',
    'Software engineer by day, board games and chai by night.',
    'Weekend hiker. Always up for a sunrise drive to the hills.',
    'Reading two books at once. Happy to talk about either.',
    'Learning to cook, badly. Better at football.',
    'Bikes, coffee and long rides on empty roads.',
    'Designer who likes sketching outdoors and meeting new people.',
    'Trying a new hobby every month. This month: pottery.'
  ])[1 + (s.n % 8)],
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
  v_city_slug text;
  v_j int;
  v_urdu boolean;
  v_titles jsonb := '{"sports": ["Sunday morning cricket", "5-a-side football under lights", "Badminton doubles night", "Beginner tennis rally", "Evening futsal, all levels", "Table tennis ladder", "Morning run in the park", "Volleyball in the park", "Squash for beginners", "Weekend cycling loop"], "travel-trips": ["Day hike up the ridge trail", "Sunrise drive to the hills", "Weekend trip to the northern valleys", "Old city food walk", "Lake picnic and boat ride", "Heritage walk through the old bazaar", "Camping night under the stars", "Waterfall hike, easy pace", "Photo walk at golden hour", "Road trip to the salt range"], "tech-startups": ["Founders'' chai and pitch practice", "Build night: ship a side project", "Intro to Python, bring a laptop", "Product design critique circle", "AI tools show and tell", "Freelancers'' co-working morning", "Startup book club", "Web dev study group", "Data science meetup", "Mobile app teardown"], "gaming-esports": ["Console football tournament night", "Board game evening", "Tactical shooter 5-stack scrims", "Retro console night", "Fighting game casuals", "Chess and chai", "Strategy board games, beginners welcome", "Mobile squad battle night", "Kart racing cup", "Tabletop role-play one-shot"], "bikes-cars": ["Sunday morning bike ride", "Classic car meet", "Motorbike maintenance basics", "Café racer meet-up", "Car detailing workshop", "Highway ride to the lake", "Vintage motorcycle show and tell", "Beginner car care: oil and tyres", "Easy 30 km cycling group", "Off-road trail day"], "womens-circles": ["Book club: this month''s novel", "Pottery and chai afternoon", "Women''s morning walk", "Embroidery circle", "Sketching in the park", "Baking swap", "Women''s badminton evening", "Journaling and coffee", "Calligraphy for beginners", "Plant swap and potting"]}'::jsonb;
  v_descriptions jsonb := '{"sports": ["Friendly game, mixed skill levels. We split into teams on the spot, so come even if you don''t know anyone. Bring water and comfortable shoes.", "We have the court booked for two hours. Rackets and balls are shared, but bring your own if you have them.", "Easy pace, no scorekeeping drama. Warm-up together, play, then chai after."], "travel-trips": ["We meet early, travel together and keep a relaxed pace with plenty of stops. Wear good shoes and carry water and a snack.", "Small group, shared transport, costs split equally. The route and timings go to everyone who joins.", "Come for the views and the conversation. Beginners are welcome; nobody gets left behind."], "tech-startups": ["Short intros, then small-group conversations. Bring a question, a project or just curiosity.", "Bring a laptop and something you want to work on. We check in at the start and demo what we built at the end.", "Relaxed format: a few short talks, then open discussion over chai. No sales pitches, please."], "gaming-esports": ["Controllers and boards are provided; bring your own if you prefer. Casual and competitive players both welcome.", "We rotate games through the evening, so everyone gets to play. Snacks are split equally.", "Friendly tournament format with short matches. No experience needed, just good vibes."], "bikes-cars": ["Meet at the start point, short safety briefing, then an easy ride with regular stops. Helmets are a must.", "Bring your ride or just come to look. We talk builds, maintenance and good routes.", "Hands-on session: bring your questions and we''ll go through the basics together."], "womens-circles": ["A relaxed circle for women to meet and talk. Come as you are; first-timers are always welcome.", "Materials are shared and costs split equally. No experience needed, just bring yourself.", "Small group, calm setting, plenty of chai. A good way to meet new friends nearby."]}'::jsonb;
  v_urdu_plans jsonb := '{"sports": ["اتوار کی صبح کرکٹ", "دوستانہ میچ، ہر سطح کے کھلاڑی خوش آمدید۔ ٹیمیں موقع پر بنیں گی۔ پانی اور آرام دہ جوتے ساتھ لائیں۔"], "travel-trips": ["پہاڑی راستے پر صبح کی ہائیک", "ہم صبح سویرے ملیں گے اور آرام سے چلیں گے۔ اچھے جوتے پہنیں اور پانی ساتھ رکھیں۔"], "tech-startups": ["اسٹارٹ اپ چائے اور گفتگو", "مختصر تعارف، پھر چھوٹے گروپوں میں بات چیت۔ اپنا سوال یا پروجیکٹ ساتھ لائیں۔"], "gaming-esports": ["بورڈ گیمز کی شام", "گیمز ہمارے پاس ہیں، بس آ جائیں۔ نئے کھلاڑیوں کا خاص خیال رکھا جائے گا۔"], "bikes-cars": ["اتوار کی بائیک رائیڈ", "سٹارٹ پوائنٹ پر ملیں، مختصر حفاظتی بریفنگ، پھر آرام سے رائیڈ۔ ہیلمٹ لازمی ہے۔"], "womens-circles": ["خواتین کا بک کلب", "خواتین کے لیے پرسکون محفل۔ اس مہینے کی کتاب پر بات ہو گی، پہلی بار آنے والی بھی خوش آمدید۔"]}'::jsonb;
  v_areas jsonb := '{"islamabad": ["F-7 Markaz", "F-9 Park", "Blue Area", "E-11", "G-9 Markaz", "Saidpur Village"], "lahore": ["Gulberg", "DHA Phase 5", "Model Town", "Johar Town", "Liberty Market", "Racecourse Park"], "peshawar": ["University Town", "Hayatabad", "Saddar", "Board Bazaar", "Ring Road", "Peshawar Cantt"]}'::jsonb;
  v_coords jsonb := '{"islamabad": [33.69, 73.05], "lahore": [31.52, 74.35], "peshawar": [34.01, 71.53]}'::jsonb;
  v_cover_counts jsonb := '{"sports": 6, "travel-trips": 6, "tech-startups": 5, "gaming-esports": 6, "bikes-cars": 6, "womens-circles": 6}'::jsonb;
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
    v_j := i / 6; -- the plan's index within its category (0..10)
    -- Spread each category over the cities (i % 3 alone would tie a category to one city).
    v_city_slug := (select slug from public.cities where id = v_cities[1 + ((i + v_j) % 3)]);
    v_urdu := i % 10 = 7;

    insert into public.plans (
      host_id, category_id, city_id, title, description, starts_at, ends_at,
      area_name, location, capacity, cost_per_person_pkr, cost_note,
      audience, join_mode, skill_level, status, cover_preset
    ) values (
      v_host, v_cat.id, v_cities[1 + ((i + v_j) % 3)],
      case when v_urdu then v_urdu_plans -> v_cat.slug ->> 0
           else v_titles -> v_cat.slug ->> (v_j % jsonb_array_length(v_titles -> v_cat.slug)) end,
      case when v_urdu then v_urdu_plans -> v_cat.slug ->> 1
           else v_descriptions -> v_cat.slug ->> (i % jsonb_array_length(v_descriptions -> v_cat.slug)) end,
      v_starts, v_starts + interval '3 hours',
      v_areas -> v_city_slug ->> ((i + v_j * 5) % 6),
      extensions.st_setsrid(extensions.st_makepoint(
        (v_coords -> v_city_slug ->> 1)::float + (i % 5) * 0.01,
        (v_coords -> v_city_slug ->> 0)::float + (i % 7) * 0.01), 4326)::extensions.geography,
      v_capacity,
      (i % 4) * 500,
      case when i % 4 = 0 then null else 'Split equally on the day' end,
      v_audience,
      case when i % 2 = 0 then 'open' else 'approval' end::public.join_mode,
      (array['any','beginner','intermediate','advanced'])[1 + (i % 4)]::public.skill_level,
      v_status,
      case when i % 5 = 0 then null
           else v_cat.slug || '/' || (1 + v_j % (v_cover_counts ->> v_cat.slug)::int) end
    ) returning id into v_plan_id;

    insert into public.plan_private (plan_id, meeting_point_text, maps_url)
    values (v_plan_id,
            (array['Main gate, next to the tea stall','By the fountain at the park entrance',
                   'Outside the community hall, ground floor','Car park near the north gate',
                   'Food court entrance, by the stairs'])[1 + (i % 5)],
            'https://maps.google.com/?q=' || ((v_coords -> v_city_slug ->> 0)::float + (i % 7) * 0.01)
              || ',' || ((v_coords -> v_city_slug ->> 1)::float + (i % 5) * 0.01));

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
