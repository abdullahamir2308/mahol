-- Mahol demo data: LOCAL AND STAGING ONLY. Never run against production (docs/ops.md §8.4).
-- Reference data (cities, categories) lives in migrations; this file adds demo users and plans.
--
-- 40 users with ids 00000000-0000-4000-8000-0000000000NN and phones +9230000000NN.
-- Test OTP (config.jsonc, code 123456):
--   +923000000001 male user        +923000000002 female user     +923000000003 admin (male)
--   +923000000004 female host (verified)                          +923000000005 male host (verified)
-- Also: 06 ambassador; 08 and 14 hide_from_men; 10, 11, 16, 17 verified hosts.
-- 60 plans across categories, audiences, cities and dates (a few drafts and completed ones), with
-- realistic titles, descriptions and neighbourhoods (no venue brand names), plausible Karachi-time
-- starts, a curated cover per plan that shows its activity (two tech meetups on the automatic
-- cover, where every photo fits) and a few plans written in Urdu.

-- Sign-up is open locally and in CI (the migration default is closed; production never runs seed).
-- The legal text is still a placeholder, which would refuse that: allowed on local, CI and staging only.
-- Demo hosts have no checked ID, so publishing doesn't ask for one here (production does).
update public.app_settings set public_signup = true, allow_placeholder_legal = true, hosts_need_checked_id = false;
-- The local stack has the Send Email hook on from the start, so the sign-in page offers the code before the
-- function has run once. Only there (its fixed JWT setting): a hosted project learns it from its own function.
update private.email_sender set name = 'test'
 where name is null and current_setting('app.settings.jwt_secret', true) like 'super-secret-jwt-token%';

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
    array(select id from public.cities where slug in ('islamabad', 'lahore', 'peshawar') order by slug) as cities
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

-- Interests (also in 20261226170200, for production) -------------------------------------------------------------------------------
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
join public.categories c on c.slug = i.category_slug
on conflict (slug) do nothing;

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
  v_cities uuid[] := array(select id from public.cities where slug in ('islamabad', 'lahore', 'peshawar') order by slug);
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
  -- Each plan: [title, cover preset (null = automatic, only where any photo in the category fits),
  -- start time in Asia/Karachi, length in hours]. Every photo shows the plan's activity.
  v_plans jsonb := '{"sports": [["Morning cricket match", "sports/1", "07:00", 3], ["5-a-side football under lights", "sports/5", "21:00", 2], ["Basketball pickup at sunset", "sports/3", "17:30", 2], ["Tape-ball cricket night", "sports/2", "21:30", 3], ["Evening futsal, all levels", "sports/6", "21:00", 2], ["3x3 basketball tournament", "sports/4", "16:30", 3], ["Cricket practice for beginners", "sports/1", "16:30", 2], ["Late-night football", "sports/5", "22:00", 2], ["Basketball shooting drills", "sports/4", "18:00", 2], ["Cricket nets session", "sports/2", "08:00", 2]], "travel-trips": [["Day hike up the ridge trail", "travel-trips/6", "06:30", 5], ["Trip to the northern valleys", "travel-trips/2", "06:00", 10], ["Lake day trip and picnic", "travel-trips/3", "07:00", 8], ["Camping night by the river", "travel-trips/4", "15:00", 18], ["Overnight camp on the ridge", "travel-trips/5", "16:00", 18], ["Base camp trek, three days", "travel-trips/1", "05:30", 12], ["Sunrise hike, easy pace", "travel-trips/6", "06:00", 4], ["Autumn colours road trip", "travel-trips/2", "07:00", 10], ["Lakeside hike and picnic", "travel-trips/3", "07:30", 7], ["Riverside camp under the peaks", "travel-trips/4", "15:30", 18]], "tech-startups": [["Founders'' chai and pitch practice", "tech-startups/3", "18:00", 2], ["Build night: ship a side project", "tech-startups/4", "19:00", 3], ["Intro to Python, bring a laptop", "tech-startups/2", "17:00", 2], ["Product design critique circle", "tech-startups/5", "18:30", 2], ["Freelancers'' co-working morning", "tech-startups/4", "10:00", 4], ["AI tools show and tell", null, "19:00", 2], ["Web dev study group", "tech-startups/1", "18:00", 2], ["Startup idea workshop", "tech-startups/5", "17:30", 3], ["Remote workers'' laptop afternoon", "tech-startups/2", "14:00", 4], ["Data science meetup", null, "18:30", 2]], "gaming-esports": [["Console football tournament night", "gaming-esports/1", "20:00", 3], ["Board game evening", "gaming-esports/3", "19:00", 3], ["Chess and chai", "gaming-esports/4", "17:00", 2], ["Fighting game casuals", "gaming-esports/2", "21:00", 3], ["Rapid chess tournament", "gaming-esports/5", "18:00", 3], ["Strategy board games, beginners welcome", "gaming-esports/3", "19:30", 3], ["Blitz chess night", "gaming-esports/6", "21:00", 2], ["Retro console night", "gaming-esports/1", "20:30", 3], ["Kart racing cup", "gaming-esports/2", "19:00", 3], ["Chess for beginners", "gaming-esports/5", "16:00", 2]], "bikes-cars": [["Early morning bike ride", "bikes-cars/1", "06:30", 3], ["Classic car meet", "bikes-cars/2", "17:00", 2], ["Motorbike safety and gear basics", "bikes-cars/3", "17:30", 2], ["Mountain road motorbike ride", "bikes-cars/4", "06:00", 8], ["Motorcycle meet-up and chai", "bikes-cars/5", "16:30", 2], ["Early cycling group: 30 km easy", "bikes-cars/6", "06:00", 3], ["Vintage car morning drive", "bikes-cars/2", "07:00", 3], ["Highway motorbike ride to the hills", "bikes-cars/4", "06:30", 8], ["Morning cycling loop", "bikes-cars/1", "06:00", 3], ["New riders'' motorbike meet", "bikes-cars/3", "17:00", 2]], "womens-circles": [["Chai and conversation", "womens-circles/1", "17:00", 2], ["Book club: this month''s novel", "womens-circles/2", "17:30", 2], ["Café reading afternoon", "womens-circles/3", "16:00", 2], ["Crochet circle", "womens-circles/4", "16:30", 2], ["Pottery afternoon", "womens-circles/5", "15:00", 3], ["Library book swap", "womens-circles/6", "11:00", 2], ["Poetry reading and tea", "womens-circles/2", "18:00", 2], ["Knitting and chai", "womens-circles/4", "17:00", 2], ["Beginners'' pottery: clay and chai", "womens-circles/5", "16:00", 3], ["Quiet reading morning", "womens-circles/6", "10:30", 2]]}'::jsonb;
  v_descriptions jsonb := '{"sports": ["Friendly game, mixed skill levels. We split into teams on the spot, so come even if you don''t know anyone. Bring water and comfortable shoes.", "The ground is booked for two hours. Bring your own kit if you have it; there are spares.", "Easy pace, no scorekeeping drama. Warm-up together, play, then chai after."], "travel-trips": ["We meet early, travel together and keep a relaxed pace with plenty of stops. Wear good shoes and carry water and a snack.", "Small group, shared transport, costs split equally. The route and timings go to everyone who joins.", "Come for the views and the conversation. Beginners are welcome; nobody gets left behind."], "tech-startups": ["Short intros, then small-group conversations. Bring a question, a project or just curiosity.", "Bring a laptop and something you want to work on. We check in at the start and demo what we built at the end.", "Relaxed format: a few short talks, then open discussion over chai. No sales pitches, please."], "gaming-esports": ["Controllers and boards are provided; bring your own if you prefer. Casual and competitive players both welcome.", "We rotate games through the evening, so everyone gets to play. Snacks are split equally.", "Friendly tournament format with short matches. No experience needed, just good vibes."], "bikes-cars": ["Meet at the start point, short safety briefing, then an easy ride with regular stops. Helmets are a must.", "Bring your ride or just come to look. We talk builds, maintenance and good routes.", "Hands-on session: bring your questions and we''ll go through the basics together."], "womens-circles": ["A relaxed circle for women to meet and talk. Come as you are; first-timers are always welcome.", "Materials are shared and costs split equally. No experience needed, just bring yourself.", "Small group, calm setting, plenty of chai. A good way to meet new friends nearby."]}'::jsonb;
  v_urdu_plans jsonb := '{"sports": [["صبح کی کرکٹ", "sports/1", "07:00", 3, "دوستانہ میچ، ہر سطح کے کھلاڑی خوش آمدید۔ ٹیمیں موقع پر بنیں گی۔ پانی اور آرام دہ جوتے ساتھ لائیں۔"]], "travel-trips": [["پہاڑی راستے پر صبح کی ہائیک", "travel-trips/6", "06:30", 5, "ہم صبح سویرے ملیں گے اور آرام سے چلیں گے۔ اچھے جوتے پہنیں اور پانی ساتھ رکھیں۔"], ["دریا کنارے کیمپنگ کی رات", "travel-trips/4", "15:00", 18, "خیمے مل کر لگائیں گے، رات کا کھانا ساتھ پکے گا۔ گرم کپڑے اور ٹارچ ساتھ لائیں۔"]], "tech-startups": [["اسٹارٹ اپ چائے اور گفتگو", "tech-startups/3", "18:00", 2, "مختصر تعارف، پھر چھوٹے گروپوں میں بات چیت۔ اپنا سوال یا پروجیکٹ ساتھ لائیں۔"]], "gaming-esports": [["بورڈ گیمز کی شام", "gaming-esports/3", "19:00", 3, "گیمز ہمارے پاس ہیں، بس آ جائیں۔ نئے کھلاڑیوں کا خاص خیال رکھا جائے گا۔"], ["شطرنج اور چائے", "gaming-esports/4", "17:00", 2, "ہر سطح کے کھلاڑی خوش آمدید۔ بورڈ ہمارے پاس ہیں، چائے سب مل کر۔"]], "bikes-cars": [["صبح کی بائیک رائیڈ", "bikes-cars/1", "06:30", 3, "سٹارٹ پوائنٹ پر ملیں، مختصر حفاظتی بریفنگ، پھر آرام سے رائیڈ۔ ہیلمٹ لازمی ہے۔"]], "womens-circles": [["خواتین کا بک کلب", "womens-circles/2", "17:30", 2, "خواتین کے لیے پرسکون محفل۔ اس مہینے کی کتاب پر بات ہو گی، پہلی بار آنے والی بھی خوش آمدید۔"], ["چائے اور گپ شپ", "womens-circles/1", "17:00", 2, "نئی سہیلیاں بنانے کے لیے چائے کی ایک پرسکون شام۔ بس آ جائیں۔"]]}'::jsonb;
  v_plan jsonb;
  v_areas jsonb := '{"islamabad": ["F-7 Markaz", "F-9 Park", "Blue Area", "E-11", "G-9 Markaz", "Saidpur Village"], "lahore": ["Gulberg", "DHA Phase 5", "Model Town", "Johar Town", "Liberty Market", "Racecourse Park"], "peshawar": ["University Town", "Hayatabad", "Saddar", "Board Bazaar", "Ring Road", "Peshawar Cantt"]}'::jsonb;
  v_coords jsonb := '{"islamabad": [33.69, 73.05], "lahore": [31.52, 74.35], "peshawar": [34.01, 71.53]}'::jsonb;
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
    v_capacity := 4 + (i % 9);
    v_j := i / 6; -- the plan's index within its category (0..10)
    v_urdu := i % 10 = 7;
    v_plan := case
      when v_urdu then v_urdu_plans -> v_cat.slug -> ((i / 10) % jsonb_array_length(v_urdu_plans -> v_cat.slug))
      else v_plans -> v_cat.slug -> (v_j % jsonb_array_length(v_plans -> v_cat.slug))
    end;
    -- A plausible local start for the activity, on a Karachi calendar day, with an explicit +05:00.
    v_starts := (
      to_char((now() at time zone 'Asia/Karachi')::date
                + case when v_status = 'completed' then 50 - i else 1 + (i % 30) end, 'YYYY-MM-DD')
      || ' ' || (v_plan ->> 2) || ':00+05:00'
    )::timestamptz;
    -- Spread each category over the cities (i % 3 alone would tie a category to one city).
    v_city_slug := (select slug from public.cities where id = v_cities[1 + ((i + v_j) % 3)]);

    insert into public.plans (
      host_id, category_id, city_id, title, description, starts_at, ends_at,
      area_name, location, capacity, cost_per_person_pkr, cost_note,
      audience, join_mode, skill_level, status, cover_preset
    ) values (
      v_host, v_cat.id, v_cities[1 + ((i + v_j) % 3)],
      v_plan ->> 0,
      case when v_urdu then v_plan ->> 4
           else v_descriptions -> v_cat.slug ->> (i % jsonb_array_length(v_descriptions -> v_cat.slug)) end,
      v_starts, v_starts + make_interval(hours => (v_plan ->> 3)::int),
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
      v_plan ->> 1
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

-- Keyword filter starter list (Phase 2). Matching chat messages are flagged for moderator review,
-- never blocked. Moderators manage the list in the admin console.
insert into public.moderation_terms (term) values
  ('hookup'), ('sugar daddy'), ('escort'), ('nudes'), ('onlyfans'), ('send pics')
on conflict (term) do nothing;

-- Notification dispatch (Phase 2, Wave 1 contract): the database POSTs new notification ids to the
-- notify Edge Function using Vault `notify_url` and `notify_secret`. These are LOCAL values: the
-- functions runtime as seen from the database container, and a throwaway shared secret that the
-- local notify function must also use (NOTIFY_SECRET). Hosted projects get real values from the
-- deploy workflow; the guard keeps a re-seed from overwriting them.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'notify_url') then
    perform vault.create_secret('http://api.supabase.internal:8000/functions/v1/notify', 'notify_url',
      'notify Edge Function URL (local functions runtime)');
  end if;
  if not exists (select 1 from vault.secrets where name = 'notify_secret') then
    perform vault.create_secret('local-notify-secret', 'notify_secret',
      'x-notify-secret header value (local only)');
  end if;
end;
$$;

-- Local/CI only: e2e and the web integration tests reuse a few seeded users for many plans, joins
-- and messages, so the abuse limits are raised here. Production and staging keep the defaults
-- (docs/DECISIONS.md 2026-12-19); pgTAP resets this to '{}' where it tests the limits. The otp_*
-- entries matter since the CI e2e web server has the service-role key (W2.8), which turns the OTP
-- limiter on there.
update public.app_settings
   set rate_limits = '{"plan_create": 100000, "join": 100000, "msg": 100000, "report": 100000, "family_link": 100000, "verification": 100000, "otp_phone": 100000, "otp_phone_day": 100000, "otp_ip": 100000}'::jsonb;
