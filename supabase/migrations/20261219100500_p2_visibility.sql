-- contract: get_public_profiles(uuid[]) is dropped and recreated in one transaction to add the
-- reliability_band column (a return type can't change in place). Same name, arguments and grants;
-- existing columns unchanged, reliability_score now NULL for other people (band instead).
-- Phase 2 schema v2 (W2.1), part 6: blocks hide content both ways, and get_public_profiles learns
-- the new connections. Forward-only: policies change with ALTER POLICY and functions/views are
-- replaced in place (same signatures and columns), each from its latest definition
-- (20261212200000_security_review_fixes) with only the change described here.
--
--  1. plans: another user's plans are hidden when either side blocked the other (host and admins
--     unaffected).
--  2. plan_members: the approved roster leaves out people in a block relationship with the viewer.
--  3. private.public_plan_cards (get_public_plan, list_public_plan_previews): same rule for
--     signed-in viewers.
--  4. join_plan: a blocked pair reads as plan_not_found; 20 new join requests per hour per user
--     (`rate_limited`), counted only when a membership is created or re-opened.
--  5. get_public_profiles: also returns people the viewer follows or is followed by, and crew-mates;
--     never anyone in a block relationship with the viewer (admins excepted). A co-member only
--     counts if they fit the plan's audience too (a stale approved row is no connection).
--     The raw reliability_score is returned only for yourself (and to admins); everyone else gets
--     reliability_band = private.reliability_band(score, attended) (docs/DECISIONS.md 2026-12-19).

-- 1 ===========================================================================================
alter policy plans_select_visible on public.plans
  using (
    (select private.is_active_caller())
    and (
      host_id = (select auth.uid())
      or (select private.is_admin())
      or (status <> 'draft'
          and private.audience_allows(audience, (select private.current_profile_gender()))
          and private.is_active_user(host_id)
          and host_id <> all ((select private.blocked_user_ids())::uuid[]))
    )
  );

-- 2 ===========================================================================================
alter policy plan_members_select_visible on public.plan_members
  using (
    (select private.is_active_caller())
    and (
      user_id = (select auth.uid())
      or (select private.is_admin())
      or private.is_plan_host(plan_id)
      or (status = 'approved'
          and private.is_approved_member(plan_id)
          and user_id <> all ((select private.blocked_user_ids())::uuid[]))
    )
  );

-- 3 ===========================================================================================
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
  )
  -- Blocks are symmetric: a blocked pair never sees each other's plans.
  and (
    v.id is null
    or v.is_admin
    or p.host_id = v.id
    or not private.is_blocked_between(v.id, p.host_id)
  );

revoke all on private.public_plan_cards from public, anon, authenticated;

-- 4 ===========================================================================================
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
       where h.id = v_plan.host_id and h.status = 'active' and h.deleted_at is null)
     -- So is a plan whose host is in a block relationship with the caller.
     or private.is_blocked_between(v_profile.id, v_plan.host_id) then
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

  -- Abuse limit: new join requests per user per hour (docs/DECISIONS.md 2026-12-19).
  perform private.enforce_rate_limit('join:' || v_profile.id::text, 20, interval '1 hour');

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

-- 5 ===========================================================================================
-- Reliability band shown to other people: 'new' (no score yet, or fewer than 3 attended plans),
-- 'very_reliable' (score >= 95), 'reliable' (score >= 80); NULL below 80 (no badge, never a
-- public "unreliable" label). A low score is never masked as 'new'.
create function private.reliability_band(p_score numeric, p_attended integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_score is null then 'new'
    when p_score < 80 then null
    when coalesce(p_attended, 0) < 3 then 'new'
    when p_score >= 95 then 'very_reliable'
    else 'reliable'
  end;
$$;

revoke all on function private.reliability_band(numeric, integer) from public, anon, authenticated;

drop function public.get_public_profiles(uuid[]);

create function public.get_public_profiles(p_ids uuid[])
returns table (
  id uuid,
  first_name text,
  last_initial text,
  city_id uuid,
  bio text,
  avatar_path text,
  is_verified_host boolean,
  reliability_score numeric,
  reliability_band text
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
  v_blocked uuid[];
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
  v_blocked := private.blocked_user_ids();

  return query
  select pp.id, pp.first_name, pp.last_initial, pp.city_id, pp.bio, pp.avatar_path,
         pp.is_verified_host,
         case when pp.id = v_uid or v_is_admin then pp.reliability_score end,
         private.reliability_band(pp.reliability_score,
           (select count(*)::integer from public.plan_members am
             where am.user_id = pp.id and am.role = 'member' and am.attended is true))
  from public.public_profiles pp
  where pp.id = any (v_ids)
    and (v_is_admin or pp.id = v_uid or pp.id <> all (v_blocked))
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
      -- Approved together in a plan the viewer can still see (the approved roster). Phase 2: the
      -- other person must fit the audience too, so a stale row is never a connection.
      or exists (
        select 1
        from public.plan_members a
        join public.plan_members b on b.plan_id = a.plan_id
        join public.plans p on p.id = a.plan_id
        join public.profiles h on h.id = p.host_id
        join public.profiles bp on bp.id = b.user_id
        where a.user_id = v_uid and a.status = 'approved'
          and b.user_id = pp.id and b.status = 'approved'
          and private.audience_allows(p.audience, v_gender)
          and private.audience_allows(p.audience, bp.gender)
          and h.status = 'active' and h.deleted_at is null)
      -- Anyone with a membership row (requests, waitlist, members) on the viewer's own plans.
      or exists (
        select 1
        from public.plan_members m
        join public.plans p on p.id = m.plan_id
        where p.host_id = v_uid and m.user_id = pp.id)
      -- Follows, either direction (Phase 2).
      or exists (
        select 1 from public.follows f
        where (f.follower_id = v_uid and f.followee_id = pp.id)
           or (f.follower_id = pp.id and f.followee_id = v_uid))
      -- Crew-mates (Phase 2).
      or exists (
        select 1
        from public.crew_members a
        join public.crew_members b on b.crew_id = a.crew_id
        where a.user_id = v_uid and b.user_id = pp.id)
    );
end;
$$;

revoke all on function public.get_public_profiles(uuid[]) from public, anon;
grant execute on function public.get_public_profiles(uuid[]) to authenticated, service_role;

comment on function public.get_public_profiles(uuid[]) is
  'Public profiles (max 50 ids) of people the caller has a relationship with; privacy rules from public_profiles. reliability_score only for yourself (admins: everyone); others get reliability_band.';
