-- Phase 2.6, R7: what someone in an empty city sees, and one query for the landing page. Additive.
--
--  1. list_plans_elsewhere: the soonest plans outside a city. The caller's own rights (security invoker), so the
--     same row-level rules as Discover decide what comes back: audience, blocks, suspended hosts, drafts.
--  2. list_public_plans_soon: the soonest public family plans of all open cities, instead of one
--     list_public_plan_previews per city. Same view, same columns, same rules. The old function stays for the
--     previous app version.
set local lock_timeout = '3s';

-- Both lists walk the coming plans in time order and stop at the limit.
create index plans_upcoming_idx on public.plans (starts_at, id) where status in ('published', 'full');

-- 1 ===========================================================================================
-- Same province or region first, then the focus cities, then the rest of the country; soonest first in each.
create function public.list_plans_elsewhere(p_city_id uuid, p_limit integer default 6)
returns table (
  id uuid,
  host_id uuid,
  category_id uuid,
  city_id uuid,
  title text,
  starts_at timestamptz,
  ends_at timestamptz,
  is_multi_day boolean,
  area_name text,
  capacity integer,
  spots_taken integer,
  waitlist_count integer,
  cost_per_person_pkr integer,
  cost_note text,
  audience public.plan_audience,
  join_mode public.join_mode,
  skill_level public.skill_level,
  status public.plan_status,
  cover_path text,
  cover_preset text,
  cover_color text,
  city_slug text,
  city_name_en text,
  city_name_ur text
)
language sql
stable
security invoker
set search_path = ''
as $$
  with here as (
    select c.id, c.region from public.cities c where c.id = p_city_id
  ),
  places as (
    select c.id,
           case when c.region = here.region then 0 when c.is_focus and c.is_live then 1 else 2 end as place
    from public.cities c
    cross join here
    where c.id <> here.id
  ),
  -- One short list per group. An array, not a join: the plans are read in time order and the row-level rules run
  -- only until the limit is reached.
  soon as (
    select g.place, p.*
    from (values (0), (1), (2)) as g (place)
    cross join lateral (
      select pl.*
      from public.plans pl
      where pl.status in ('published', 'full')
        and pl.starts_at > now()
        and pl.city_id = any (array(select x.id from places x where x.place = g.place))
      order by pl.starts_at, pl.id
      limit least(greatest(coalesce(p_limit, 6), 1), 12)
    ) p
  )
  select s.id, s.host_id, s.category_id, s.city_id, s.title, s.starts_at, s.ends_at, s.is_multi_day, s.area_name,
         s.capacity, s.spots_taken, s.waitlist_count, s.cost_per_person_pkr, s.cost_note, s.audience, s.join_mode,
         s.skill_level, s.status, s.cover_path, s.cover_preset, s.cover_color, c.slug, c.name_en, c.name_ur
  from soon s
  join public.cities c on c.id = s.city_id
  order by s.place, s.starts_at, s.id
  limit least(greatest(coalesce(p_limit, 6), 1), 12);
$$;

revoke all on function public.list_plans_elsewhere(uuid, integer) from public, anon;
grant execute on function public.list_plans_elsewhere(uuid, integer) to authenticated;

-- 2 ===========================================================================================
create function public.list_public_plans_soon(p_limit integer default 6)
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
  host_last_initial text,
  cover_path text,
  cover_preset text,
  cover_color text
)
language sql
stable
security definer
set search_path = ''
as $$
  -- Family plans only, as in list_public_plan_previews: a women-only or men-only plan is never on the landing page.
  select c.id, c.restricted, c.title, c.category_id, c.category_slug, c.category_name_en,
         c.category_name_ur, c.city_id, c.city_slug, c.city_name_en, c.city_name_ur, c.area_name,
         c.starts_at, c.ends_at, c.cost_per_person_pkr, c.capacity, c.spots_left, c.audience,
         c.host_first_name, c.host_last_initial, c.cover_path, c.cover_preset, c.cover_color
  from public.plans p
  join public.cities ci on ci.id = p.city_id and ci.is_live
  -- One plan at a time ("offset 0" keeps it that way), so it stops at the limit instead of building every card.
  cross join lateral (select v.* from private.public_plan_cards v where v.id = p.id offset 0) c
  where p.audience = 'family'
    and p.status = 'published'
    and p.starts_at > now()
    and not c.restricted
  order by p.starts_at, p.id
  limit least(greatest(coalesce(p_limit, 6), 1), 10);
$$;

revoke all on function public.list_public_plans_soon(integer) from public;
grant execute on function public.list_public_plans_soon(integer) to anon, authenticated, service_role;
