-- Phase 2.6, R2 part B: the first interests. Forward-only, additive.
-- complete_onboarding needs at least 3, and only seed.sql made them, so on production nobody could finish the
-- sign-up form. The same 13 as in the seed; a database that has them (staging) keeps its own rows.
set local lock_timeout = '3s';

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
