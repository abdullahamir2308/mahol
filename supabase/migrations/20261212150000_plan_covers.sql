-- contract: get_public_plan and list_public_plan_previews are dropped and recreated in this
-- same transaction to add cover columns to their return type (no data is dropped).
--
-- Plan covers (docs/design.md §2.7.4). Forward-only, additive.
--
--  1. plans.cover_preset (curated library id "<category-slug>/<n>") and plans.cover_color
--     ("#RRGGBB" placeholder). cover_path now holds the upload base "<plan_id>/<random>" (the
--     app appends -800.webp / -1600.webp). At most one of cover_path / cover_preset is set;
--     neither means automatic library assignment from the plan id.
--  2. Storage bucket plan-covers: public read (unguessable paths), 2 MB, image/webp only.
--  3. storage.objects RLS for plan-covers: insert/update/delete only by the active host of the
--     plan named by the first path segment while that plan is not cancelled or completed;
--     admins can delete. The host (and admins) can list their plan's folder (select), which
--     the Storage API needs for list/remove. There is no public select policy: public reads go
--     through the public object URL, so nobody can enumerate other plans' folders.
--  4. private.public_plan_cards + get_public_plan + list_public_plan_previews return the cover
--     fields, NULL for restricted (gendered, viewer without a matching gender) plans.

-- =============================================================================================
-- 1. Columns and checks
-- =============================================================================================
alter table public.plans
  add column cover_preset text,
  add column cover_color text;

-- cover_path existed before as free text. Clear any value that isn't a valid upload base of its own
-- plan (no app wrote one before this migration), then add the checks NOT VALID and validate them
-- in separate statements, so the ACCESS EXCLUSIVE lock is short and validation takes a weaker one.
update public.plans
set cover_path = null
where cover_path is not null
  and not (
    cover_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]{8,64}$'
    and split_part(cover_path, '/', 1) = id::text);

alter table public.plans
  add constraint plans_cover_preset_format
    check (cover_preset is null or cover_preset ~ '^[a-z0-9]+(-[a-z0-9]+)*/[1-9][0-9]?$') not valid,
  add constraint plans_cover_color_format
    check (cover_color is null or cover_color ~ '^#[0-9A-Fa-f]{6}$') not valid,
  add constraint plans_cover_path_format
    check (cover_path is null or (
      cover_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]{8,64}$'
      and split_part(cover_path, '/', 1) = id::text)) not valid,
  add constraint plans_cover_one_source
    check (cover_path is null or cover_preset is null) not valid;

alter table public.plans validate constraint plans_cover_preset_format;
alter table public.plans validate constraint plans_cover_color_format;
alter table public.plans validate constraint plans_cover_path_format;
alter table public.plans validate constraint plans_cover_one_source;

comment on column public.plans.cover_path is
  'Uploaded cover base path in the plan-covers bucket: <plan_id>/<random>; variants -800.webp and -1600.webp.';
comment on column public.plans.cover_preset is
  'Curated library cover id <category-slug>/<n> (apps/web/lib/covers). NULL with cover_path NULL = automatic.';
comment on column public.plans.cover_color is
  'Dominant colour of the cover (#RRGGBB), shown while the photo loads.';

-- =============================================================================================
-- 2. Bucket
-- =============================================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('plan-covers', 'plan-covers', true, 2097152, array['image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- =============================================================================================
-- 3. storage.objects policies
-- =============================================================================================
-- The plan id named by the first path segment, or NULL when it isn't a uuid.
create function private.plan_cover_plan_id(p_name text)
returns uuid
language sql
immutable
set search_path = ''
as $$
  select case
    when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then split_part(p_name, '/', 1)::uuid
  end;
$$;

-- An upload object name: <plan_id>/<random>-800.webp or -1600.webp (nothing else is accepted).
create function private.is_plan_cover_object_name(p_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]{8,64}-(800|1600)\.webp$', false);
$$;

-- The caller is the active host of the plan and the plan is still open for edits.
create function private.can_write_plan_cover(p_plan_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_caller()
     and exists (
       select 1 from public.plans p
       where p.id = p_plan_id
         and p.host_id = (select auth.uid())
         and p.status not in ('cancelled', 'completed')
     );
$$;

revoke all on function private.plan_cover_plan_id(text) from public, anon;
revoke all on function private.is_plan_cover_object_name(text) from public, anon;
revoke all on function private.can_write_plan_cover(uuid) from public, anon;
grant execute on function private.plan_cover_plan_id(text) to authenticated, service_role;
grant execute on function private.is_plan_cover_object_name(text) to authenticated, service_role;
grant execute on function private.can_write_plan_cover(uuid) to authenticated, service_role;

create policy plan_covers_select_host_or_admin on storage.objects
  for select to authenticated
  using (
    bucket_id = 'plan-covers'
    and (
      private.is_plan_host(private.plan_cover_plan_id(name))
      or ((select private.is_active_caller()) and (select private.is_admin()))
    )
  );

create policy plan_covers_insert_host on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'plan-covers'
    and private.is_plan_cover_object_name(name)
    and private.can_write_plan_cover(private.plan_cover_plan_id(name))
  );

create policy plan_covers_update_host on storage.objects
  for update to authenticated
  using (
    bucket_id = 'plan-covers'
    and private.can_write_plan_cover(private.plan_cover_plan_id(name))
  )
  with check (
    bucket_id = 'plan-covers'
    and private.is_plan_cover_object_name(name)
    and private.can_write_plan_cover(private.plan_cover_plan_id(name))
  );

create policy plan_covers_delete_host_or_admin on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'plan-covers'
    and (
      private.can_write_plan_cover(private.plan_cover_plan_id(name))
      or ((select private.is_active_caller()) and (select private.is_admin()))
    )
  );

-- =============================================================================================
-- 4. Public plan cards and functions return the cover (never for restricted plans)
-- =============================================================================================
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
  case when x.restricted or not x.host_visible or v.id is null then null else h.last_initial end as host_last_initial,
  p.status,
  case when x.restricted then null else p.cover_path end as cover_path,
  case when x.restricted then null else p.cover_preset end as cover_preset,
  case when x.restricted then null else p.cover_color end as cover_color
from public.plans p
join public.categories c on c.id = p.category_id
join public.cities ci on ci.id = p.city_id
join public.profiles h on h.id = p.host_id
cross join viewer v
cross join lateral (
  select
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
    v.gender is null
    or v.is_admin
    or p.host_id = v.id
    or private.audience_allows(p.audience, v.gender)
  );

revoke all on private.public_plan_cards from public, anon, authenticated;

drop function public.get_public_plan(uuid);
drop function public.list_public_plan_previews(uuid, integer);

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
  host_last_initial text,
  cover_path text,
  cover_preset text,
  cover_color text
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
         c.host_first_name, c.host_last_initial, c.cover_path, c.cover_preset, c.cover_color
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
  host_last_initial text,
  cover_path text,
  cover_preset text,
  cover_color text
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
         c.host_first_name, c.host_last_initial, c.cover_path, c.cover_preset, c.cover_color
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
