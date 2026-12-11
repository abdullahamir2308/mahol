-- Logged-out access to plan previews (S1 landing, S5 /p/[id], /api/og) without opening base
-- tables to anon, plus the Women's circles => women_only rule.
--
-- Base tables stay closed to anon. Two SECURITY DEFINER functions return a fixed public field set
-- and never the meeting point, maps link or description:
--   get_public_plan(p_plan_id)                 published/full plans
--   list_public_plan_previews(p_city_id, p_limit)  upcoming published family plans, max 10
-- Rules (viewer = auth.uid()):
--   * anon + family: public fields; host name hidden if the host has hide_from_men (or is banned).
--   * anon + men_only/women_only: restricted shape only (id, category, city, starts_at, audience,
--     restricted = true); no title, area, cost, capacity or host.
--   * signed-in: normal audience rules; a forbidden audience returns no row (same as not found).
--     Host name follows public_profiles rules.

-- Internal projection (not exposed: private schema, no grants). Inlined into the functions below
-- so their WHERE clauses use the plans indexes.
create view private.public_plan_cards
as
with viewer as (
  select
    (select auth.uid()) as id,
    private.current_profile_gender() as gender,
    private.is_admin() as is_admin
)
select
  p.id,
  x.restricted,
  case when x.restricted then null else p.title end as title,
  c.id as category_id,
  c.slug as category_slug,
  c.name_en as category_name_en,
  c.name_ur as category_name_ur,
  ci.id as city_id,
  ci.slug as city_slug,
  ci.name_en as city_name_en,
  ci.name_ur as city_name_ur,
  case when x.restricted then null else p.area_name end as area_name,
  p.starts_at,
  case when x.restricted then null else p.ends_at end as ends_at,
  case when x.restricted then null else p.cost_per_person_pkr end as cost_per_person_pkr,
  case when x.restricted then null else p.capacity end as capacity,
  case when x.restricted then null else greatest(p.capacity - p.spots_taken, 0) end as spots_left,
  p.audience,
  case when x.restricted or not x.host_visible then null else h.first_name end as host_first_name,
  case when x.restricted or not x.host_visible then null else h.last_initial end as host_last_initial,
  -- filter-only columns (not returned by the public functions)
  p.status
from public.plans p
join public.categories c on c.id = p.category_id
join public.cities ci on ci.id = p.city_id
join public.profiles h on h.id = p.host_id
cross join viewer v
cross join lateral (
  select
    (v.id is null and p.audience in ('men_only', 'women_only')) as restricted,
    -- coalesce: for anon v.id/v.gender are null and must count as "not visible", never null.
    coalesce(h.deleted_at is null and (
       v.is_admin
       or h.id = v.id
       or (h.status <> 'banned' and (not h.hide_from_men or v.gender = 'female'))
    ), false) as host_visible
) x
where p.status in ('published', 'full')
  and (
    v.id is null                                   -- anon: shape restricted above
    or v.is_admin
    or p.host_id = v.id
    or private.audience_allows(p.audience, v.gender)
  );

revoke all on private.public_plan_cards from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
create function public.get_public_plan(p_plan_id uuid)
returns table (
  id uuid,
  restricted boolean,
  title text,
  category_id uuid,
  category_slug text,
  category_name_en text,
  category_name_ur text,
  city_id uuid,
  city_slug text,
  city_name_en text,
  city_name_ur text,
  area_name text,
  starts_at timestamptz,
  ends_at timestamptz,
  cost_per_person_pkr integer,
  capacity integer,
  spots_left integer,
  audience public.plan_audience,
  host_first_name text,
  host_last_initial text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- Public endpoint: anon is allowed on purpose; the viewer (or its absence) shapes the result.
  if p_plan_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_plan_id is required';
  end if;

  return query
  select c.id, c.restricted, c.title, c.category_id, c.category_slug, c.category_name_en,
         c.category_name_ur, c.city_id, c.city_slug, c.city_name_en, c.city_name_ur, c.area_name,
         c.starts_at, c.ends_at, c.cost_per_person_pkr, c.capacity, c.spots_left, c.audience,
         c.host_first_name, c.host_last_initial
  from private.public_plan_cards c
  where c.id = p_plan_id;
end;
$$;

create function public.list_public_plan_previews(p_city_id uuid, p_limit integer default 3)
returns table (
  id uuid,
  restricted boolean,
  title text,
  category_id uuid,
  category_slug text,
  category_name_en text,
  category_name_ur text,
  city_id uuid,
  city_slug text,
  city_name_en text,
  city_name_ur text,
  area_name text,
  starts_at timestamptz,
  ends_at timestamptz,
  cost_per_person_pkr integer,
  capacity integer,
  spots_left integer,
  audience public.plan_audience,
  host_first_name text,
  host_last_initial text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_limit integer := least(greatest(coalesce(p_limit, 3), 1), 10);
begin
  if p_city_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_city_id is required';
  end if;

  return query
  select c.id, c.restricted, c.title, c.category_id, c.category_slug, c.category_name_en,
         c.category_name_ur, c.city_id, c.city_slug, c.city_name_en, c.city_name_ur, c.area_name,
         c.starts_at, c.ends_at, c.cost_per_person_pkr, c.capacity, c.spots_left, c.audience,
         c.host_first_name, c.host_last_initial
  from private.public_plan_cards c
  join public.cities ci on ci.id = c.city_id and ci.is_live
  where c.city_id = p_city_id
    and c.audience = 'family'
    and c.status = 'published'
    and c.starts_at > now()
  order by c.starts_at, c.id
  limit v_limit;
end;
$$;

revoke all on function public.get_public_plan(uuid) from public;
revoke all on function public.list_public_plan_previews(uuid, integer) from public;
grant execute on function public.get_public_plan(uuid) to anon, authenticated, service_role;
grant execute on function public.list_public_plan_previews(uuid, integer) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Women's circles plans are always women_only (applies to every writer, including seeds).
-- ---------------------------------------------------------------------------------------------
create function private.plans_enforce_category_audience()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.audience <> 'women_only'
     and exists (select 1 from public.categories c where c.id = new.category_id and c.slug = 'womens-circles') then
    raise exception 'category_requires_women_only' using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger plans_enforce_category_audience
  before insert or update of category_id, audience on public.plans
  for each row execute function private.plans_enforce_category_audience();
