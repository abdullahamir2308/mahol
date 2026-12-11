-- Reference data: cities, categories, interests. Readable by everyone (live rows only);
-- admin write policies are added with the profiles migration (they need private.is_admin()).

create table public.cities (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name_en text not null check (char_length(btrim(name_en)) between 1 and 80),
  name_ur text not null check (char_length(btrim(name_ur)) between 1 and 80),
  timezone text not null default 'Asia/Karachi' check (char_length(timezone) between 1 and 64),
  is_live boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name_en text not null check (char_length(btrim(name_en)) between 1 and 80),
  name_ur text not null check (char_length(btrim(name_ur)) between 1 and 80),
  -- icon/color are design tokens (docs/design.md §2.2); left null until design supplies them.
  icon text check (icon is null or char_length(icon) <= 64),
  color text check (color is null or char_length(color) <= 32),
  sort integer not null default 0,
  is_live boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.interests (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories (id) on delete restrict,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name_en text not null check (char_length(btrim(name_en)) between 1 and 80),
  name_ur text not null check (char_length(btrim(name_ur)) between 1 and 80),
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index categories_sort_idx on public.categories (sort);
create index interests_category_id_idx on public.interests (category_id, sort);

create trigger cities_set_updated_at before update on public.cities
  for each row execute function private.set_updated_at();
create trigger categories_set_updated_at before update on public.categories
  for each row execute function private.set_updated_at();
create trigger interests_set_updated_at before update on public.interests
  for each row execute function private.set_updated_at();

alter table public.cities enable row level security;
alter table public.categories enable row level security;
alter table public.interests enable row level security;

revoke all on public.cities, public.categories, public.interests from anon, authenticated;
grant select on public.cities, public.categories, public.interests to anon, authenticated;

create policy cities_select_live on public.cities
  for select to anon, authenticated using (is_live);
create policy categories_select_live on public.categories
  for select to anon, authenticated using (is_live);
create policy interests_select_live_category on public.interests
  for select to anon, authenticated
  using (exists (select 1 from public.categories c where c.id = category_id and c.is_live));

-- Reference rows (all environments). Launch cities per docs/00-overview.md §1.3; Rawalpindi is
-- prepared but not live. Day-1 categories with Urdu names.
insert into public.cities (slug, name_en, name_ur, timezone, is_live) values
  ('peshawar',   'Peshawar',   'پشاور',     'Asia/Karachi', true),
  ('lahore',     'Lahore',     'لاہور',     'Asia/Karachi', true),
  ('islamabad',  'Islamabad',  'اسلام آباد', 'Asia/Karachi', true),
  ('rawalpindi', 'Rawalpindi', 'راولپنڈی',  'Asia/Karachi', false);

insert into public.categories (slug, name_en, name_ur, sort, is_live) values
  ('sports',         'Sports',            'کھیل',                 10, true),
  ('travel-trips',   'Travel & trips',    'سیر و سیاحت',          20, true),
  ('tech-startups',  'Tech & startups',   'ٹیک اور اسٹارٹ اپس',   30, true),
  ('gaming-esports', 'Gaming & esports',  'گیمنگ اور ای اسپورٹس', 40, true),
  ('bikes-cars',     'Bikes & cars',      'بائیکس اور گاڑیاں',    50, true),
  ('womens-circles', 'Women''s circles',  'خواتین کے حلقے',       60, true);
