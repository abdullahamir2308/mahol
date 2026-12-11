-- Tighten the restricted shape of public plan access (decision 2026-12-11, PR #3 review).
--
-- men_only/women_only plans seen by a viewer with no known gender (anon, or signed in without
-- finishing onboarding) now return ONLY {id, audience, restricted = true}: no category, city,
-- time, title, area, cost, capacity or host. The page shows "A plan for women/men. Sign in to see
-- it." A signed-in user whose gender does not match still gets no row.
--
-- Same columns, same order as 20261211100600 (CREATE OR REPLACE keeps dependants valid); only the
-- expressions and the visibility predicate change.

create or replace view private.public_plan_cards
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
  case when x.restricted then null else c.id end as category_id,
  case when x.restricted then null else c.slug end as category_slug,
  case when x.restricted then null else c.name_en end as category_name_en,
  case when x.restricted then null else c.name_ur end as category_name_ur,
  case when x.restricted then null else ci.id end as city_id,
  case when x.restricted then null else ci.slug end as city_slug,
  case when x.restricted then null else ci.name_en end as city_name_en,
  case when x.restricted then null else ci.name_ur end as city_name_ur,
  case when x.restricted then null else p.area_name end as area_name,
  case when x.restricted then null else p.starts_at end as starts_at,
  case when x.restricted then null else p.ends_at end as ends_at,
  case when x.restricted then null else p.cost_per_person_pkr end as cost_per_person_pkr,
  case when x.restricted then null else p.capacity end as capacity,
  case when x.restricted then null else greatest(p.capacity - p.spots_taken, 0) end as spots_left,
  p.audience,
  case when x.restricted or not x.host_visible then null else h.first_name end as host_first_name,
  case when x.restricted or not x.host_visible then null else h.last_initial end as host_last_initial,
  -- filter-only column (not returned by the public functions)
  p.status
from public.plans p
join public.categories c on c.id = p.category_id
join public.cities ci on ci.id = p.city_id
join public.profiles h on h.id = p.host_id
cross join viewer v
cross join lateral (
  select
    -- Unknown viewer gender (anon or onboarding unfinished) on a gendered plan. Admins and the
    -- host are never restricted. coalesce keeps every flag strictly true/false.
    coalesce(
      v.gender is null
      and not v.is_admin
      and p.host_id is distinct from v.id
      and p.audience in ('men_only', 'women_only'),
      false) as restricted,
    coalesce(h.deleted_at is null and (
       v.is_admin
       or h.id = v.id
       or (h.status <> 'banned' and (not h.hide_from_men or v.gender = 'female'))
    ), false) as host_visible
) x
where p.status in ('published', 'full')
  and (
    v.gender is null                               -- anon / no gender: restricted shape above
    or v.is_admin
    or p.host_id = v.id
    or private.audience_allows(p.audience, v.gender)
  );

revoke all on private.public_plan_cards from public, anon, authenticated;
