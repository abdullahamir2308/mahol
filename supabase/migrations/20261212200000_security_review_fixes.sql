-- Phase 1 security review, database findings (W1.8). Forward-only, expand step: functions, views
-- and policies are replaced in place (same signatures, columns and grants) and constraints are
-- added NOT VALID. Nothing is dropped. Each function is recreated from its latest definition
-- (20261212090000_security_hardening, 20261212150000_plan_covers, 20261212160000_plan_covers_jpeg)
-- with only the change described here.
--
--  1. Banned, suspended or soft-deleted hosts: their plans disappear for everyone else (plans RLS,
--     public plan cards / get_public_plan / list_public_plan_previews, the meeting point and the
--     approved roster) and join_plan answers plan_not_found. Active hosts still see their own
--     plans; active admins see everything.
--  2. get_public_profiles(p_ids uuid[]): profiles only for people the viewer has a relationship
--     with (self, hosts of plans the viewer can see, approved co-members, people on the viewer's
--     own plans). The public_profiles view stays (it holds the privacy rules this function reads
--     through); client access to it is revoked in 20261212200200 (contract).
--  3. profiles.first_name / last_initial: CHECK constraints with complete_onboarding's rules,
--     NOT VALID here (existing bad values are scrubbed first) and validated in 20261212200100.
--  4. plans_before_update: can_host_plan is re-checked when a draft is published and when the
--     city, category or audience changes (raises host_not_allowed).

-- =============================================================================================
-- 1. Banned / suspended / deleted hosts
-- =============================================================================================
-- Is this user active and not deleted? (SECURITY DEFINER: callers can't read other profiles.)
create function private.is_active_user(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.status = 'active' and p.deleted_at is null
       from public.profiles p
      where p.id = p_user_id),
    false);
$$;

revoke all on function private.is_active_user(uuid) from public, anon;
grant execute on function private.is_active_user(uuid) to authenticated, service_role;

alter policy plans_select_visible on public.plans
  using (
    (select private.is_active_caller())
    and (
      host_id = (select auth.uid())
      or (select private.is_admin())
      or (status <> 'draft'
          and private.audience_allows(audience, (select private.current_profile_gender()))
          and private.is_active_user(host_id))
    )
  );

-- Approved member of a plan whose host is still active (drives plan_private and the approved
-- roster in plan_members; the host's own access goes through is_plan_host).
create or replace function private.is_approved_member(p_plan_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_caller()
     and exists (
       select 1
       from public.plan_members m
       join public.plans p on p.id = m.plan_id
       join public.profiles h on h.id = p.host_id
       where m.plan_id = p_plan_id
         and m.user_id = (select auth.uid())
         and m.status = 'approved'
         and private.audience_allows(p.audience, private.current_profile_gender())
         and h.status = 'active'
         and h.deleted_at is null
     );
$$;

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
  )
  -- A banned, suspended or deleted host's plans are gone for everyone but the host and admins.
  and (
    v.is_admin
    or p.host_id is not distinct from v.id
    or (h.status = 'active' and h.deleted_at is null)
  );

revoke all on private.public_plan_cards from public, anon, authenticated;

create or replace function public.join_plan(p_plan_id uuid)
returns public.plan_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
  v_plan public.plans;
  v_member public.plan_members;
  v_taken integer;
  v_status public.member_status;
begin
  v_profile := private.require_active_caller();
  if p_plan_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_plan_id is required';
  end if;
  if v_profile.gender is null or not v_profile.is_18_confirmed then
    raise exception 'profile_incomplete' using errcode = 'P0001';
  end if;

  -- Serialise membership changes on this plan: occupancy is read and written under this lock.
  select * into v_plan from public.plans p where p.id = p_plan_id for no key update;
  if not found
     or (v_plan.status = 'draft' and v_plan.host_id <> v_profile.id)
     or not private.audience_allows(v_plan.audience, v_profile.gender)
     -- A banned, suspended or deleted host's plan is hidden, so it reads as missing.
     or not exists (
       select 1 from public.profiles h
       where h.id = v_plan.host_id and h.status = 'active' and h.deleted_at is null) then
    raise exception 'plan_not_found' using errcode = 'P0002';
  end if;
  if v_plan.host_id = v_profile.id then
    raise exception 'already_host' using errcode = 'P0001';
  end if;
  if v_plan.status not in ('published', 'full') then
    raise exception 'plan_not_joinable' using errcode = 'P0001';
  end if;
  if v_plan.starts_at <= now() then
    raise exception 'plan_started' using errcode = 'P0001';
  end if;

  select * into v_member
  from public.plan_members m
  where m.plan_id = p_plan_id and m.user_id = v_profile.id
  for update;

  if found then
    if v_member.status in ('requested', 'approved', 'waitlisted') then
      return v_member;
    end if;
    if v_member.status in ('declined', 'removed') then
      raise exception 'join_not_allowed' using errcode = '42501';
    end if;
  end if;

  perform private.promote_waitlist_locked(p_plan_id);

  select count(*) into v_taken
  from public.plan_members m
  where m.plan_id = p_plan_id
    and m.role = 'member'
    and m.status in ('requested', 'approved');

  if v_taken < v_plan.capacity then
    v_status := (case when v_plan.join_mode = 'open' then 'approved' else 'requested' end)::public.member_status;
  else
    v_status := 'waitlisted';
  end if;

  if v_member.id is null then
    insert into public.plan_members (plan_id, user_id, role, status, requested_at, decided_at)
    values (p_plan_id, v_profile.id, 'member', v_status, clock_timestamp(),
            case when v_status = 'approved' then clock_timestamp() end)
    returning * into v_member;
  else
    update public.plan_members
       set status = v_status,
           requested_at = clock_timestamp(),
           decided_at = case when v_status = 'approved' then clock_timestamp() end,
           cancel_reason = null
     where id = v_member.id
    returning * into v_member;
  end if;

  return v_member;
end;
$$;

-- =============================================================================================
-- 2. get_public_profiles: only people the viewer has a relationship with
-- =============================================================================================
-- Reads through public.public_profiles (owner rights), so the viewer rules (active + onboarded),
-- row rules (active, onboarded, hide_from_men) and photo_visibility stay exactly as they are; this
-- function only narrows WHICH profiles come back. Admins get every row the view gives them.
create function public.get_public_profiles(p_ids uuid[])
returns table (
  id uuid,
  first_name text,
  last_initial text,
  city_id uuid,
  bio text,
  avatar_path text,
  is_verified_host boolean,
  reliability_score numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  v_gender public.gender;
  v_is_admin boolean;
  v_ids uuid[];
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_ids is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_ids is required';
  end if;
  if cardinality(p_ids) > 50 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_ids must have at most 50 ids';
  end if;

  v_ids := array(select distinct x from unnest(p_ids) as x where x is not null);
  -- Inactive callers get nothing (the view enforces onboarding as well).
  if cardinality(v_ids) = 0 or not private.is_active_caller() then
    return;
  end if;
  v_gender := private.current_profile_gender();
  v_is_admin := private.is_admin();

  return query
  select pp.id, pp.first_name, pp.last_initial, pp.city_id, pp.bio, pp.avatar_path,
         pp.is_verified_host, pp.reliability_score
  from public.public_profiles pp
  where pp.id = any (v_ids)
    and (
      v_is_admin
      or pp.id = v_uid
      -- The host of a plan the viewer can see (plans_select_visible; the host is active, or the
      -- view would not return them).
      or exists (
        select 1 from public.plans p
        where p.host_id = pp.id
          and p.status <> 'draft'
          and private.audience_allows(p.audience, v_gender))
      -- Approved together in a plan the viewer can still see (the approved roster).
      or exists (
        select 1
        from public.plan_members a
        join public.plan_members b on b.plan_id = a.plan_id
        join public.plans p on p.id = a.plan_id
        join public.profiles h on h.id = p.host_id
        where a.user_id = v_uid and a.status = 'approved'
          and b.user_id = pp.id and b.status = 'approved'
          and private.audience_allows(p.audience, v_gender)
          and h.status = 'active' and h.deleted_at is null)
      -- Anyone with a membership row (requests, waitlist, members) on the viewer's own plans.
      or exists (
        select 1
        from public.plan_members m
        join public.plans p on p.id = m.plan_id
        where p.host_id = v_uid and m.user_id = pp.id)
    );
end;
$$;

revoke all on function public.get_public_profiles(uuid[]) from public, anon;
grant execute on function public.get_public_profiles(uuid[]) to authenticated, service_role;

comment on function public.get_public_profiles(uuid[]) is
  'Public profiles (max 50 ids) of people the caller has a relationship with; privacy rules from public_profiles.';

-- =============================================================================================
-- 3. Name rules on direct writes (same rules as complete_onboarding)
-- =============================================================================================
-- Scrub values that break the rules (only possible through a direct UPDATE): drop the disallowed
-- characters; a name with nothing left becomes NULL (the person is sent back to onboarding).
update public.profiles
   set first_name = nullif(
         btrim(regexp_replace(
           regexp_replace(first_name, '[[:digit:][:cntrl:]<>@#$%^&*_=+|\\/:;"!?(){}~`]|\[|\]', '', 'g'),
           '\s+', ' ', 'g')),
         '')
 where first_name ~ '[[:digit:][:cntrl:]<>@#$%^&*_=+|\\/:;"!?(){}~`]|\[|\]'
    or char_length(first_name) > 50;

update public.profiles
   set last_initial = null
 where last_initial ~ '[[:digit:][:punct:][:space:][:cntrl:]]';

alter table public.profiles
  add constraint profiles_first_name_format
    check (first_name is null or (
      char_length(first_name) between 1 and 50
      and first_name !~ '[[:digit:][:cntrl:]<>@#$%^&*_=+|\\/:;"!?(){}~`]|\[|\]')) not valid,
  add constraint profiles_last_initial_format
    check (last_initial is null
           or last_initial !~ '[[:digit:][:punct:][:space:][:cntrl:]]') not valid;

-- =============================================================================================
-- 4. plans_before_update: re-check can_host_plan on publish and on city/category/audience change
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
    -- The insert policy's host rules (active, 18+, gender matches the audience, live city and
    -- category) apply again when a draft goes live or the plan moves to another city/category.
    if ((old.status = 'draft' and new.status in ('published', 'full'))
        or new.city_id is distinct from old.city_id
        or new.category_id is distinct from old.category_id
        or new.audience is distinct from old.audience)
       and not private.can_host_plan(new.audience, new.city_id, new.category_id) then
      raise exception 'host_not_allowed' using errcode = '42501';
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
