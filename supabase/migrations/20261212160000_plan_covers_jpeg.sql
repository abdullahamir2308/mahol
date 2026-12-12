-- contract: drops and re-adds the plans_cover_path_format check (widened to accept JPEG bases); no
-- data is dropped.
--
-- Plan covers, follow-up (docs/design.md §2.7.4). Forward-only.
--
--  1. JPEG uploads. WebKit (Safari, every iPhone browser) can't encode WebP from a canvas, so the
--     browser falls back to JPEG. The bucket accepts image/jpeg as well as image/webp; JPEG objects
--     are named <plan_id>/<random>-800.jpg / -1600.jpg and plans.cover_path is <plan_id>/<random>.jpg
--     (WebP bases keep no suffix).
--  2. plans_before_update: API callers (not admins) can't change the cover columns once the plan is
--     cancelled or completed. All earlier logic is kept as is.

-- =============================================================================================
-- 1. JPEG uploads
-- =============================================================================================
update storage.buckets
set allowed_mime_types = array['image/webp', 'image/jpeg']
where id = 'plan-covers';

-- An upload object name: <plan_id>/<random>-800 or -1600, .webp or .jpg (nothing else is accepted).
create or replace function private.is_plan_cover_object_name(p_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]{8,64}-(800|1600)\.(webp|jpg)$', false);
$$;

alter table public.plans drop constraint plans_cover_path_format;
alter table public.plans
  add constraint plans_cover_path_format
    check (cover_path is null or (
      cover_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]{8,64}(\.jpg)?$'
      and split_part(cover_path, '/', 1) = id::text)) not valid;
alter table public.plans validate constraint plans_cover_path_format;

comment on column public.plans.cover_path is
  'Uploaded cover base path in the plan-covers bucket: <plan_id>/<random> (variants -800.webp, -1600.webp) or <plan_id>/<random>.jpg (variants -800.jpg, -1600.jpg).';

-- =============================================================================================
-- 2. Covers are frozen on cancelled and completed plans
-- =============================================================================================
create or replace function private.plans_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id or new.host_id is distinct from old.host_id then
    raise exception 'protected_column' using errcode = '42501';
  end if;

  if private.is_api_role() then
    new.crew_id := null;
  end if;

  if private.is_api_role() and not private.is_admin() then
    if new.spots_taken is distinct from old.spots_taken
       or new.waitlist_count is distinct from old.waitlist_count
       or new.created_at is distinct from old.created_at then
      raise exception 'protected_column' using errcode = '42501';
    end if;
    if new.audience is distinct from old.audience and old.status <> 'draft' then
      raise exception 'audience_locked' using errcode = '22023';
    end if;
    if new.status is distinct from old.status and not (
         (old.status = 'draft' and new.status in ('published', 'cancelled'))
      or (old.status in ('published', 'full') and new.status in ('published', 'full', 'cancelled', 'completed'))
    ) then
      raise exception 'invalid_status_transition' using errcode = '22023';
    end if;
    if new.starts_at is distinct from old.starts_at and new.starts_at <= now() then
      raise exception 'starts_in_past' using errcode = '22023';
    end if;
    -- Covers are frozen once a plan is over (storage RLS already refuses new objects for it).
    if old.status in ('cancelled', 'completed') and (
         new.cover_path is distinct from old.cover_path
      or new.cover_preset is distinct from old.cover_preset
      or new.cover_color is distinct from old.cover_color) then
      raise exception 'cover_locked' using errcode = '22023';
    end if;
  end if;

  if new.capacity < new.spots_taken then
    raise exception 'capacity_below_taken' using errcode = '22023';
  end if;

  if new.status in ('published', 'full') then
    new.status := case when new.spots_taken >= new.capacity then 'full' else 'published' end;
  end if;
  return new;
end;
$$;
