-- Security hardening after PR #3 review (W1.2). Forward-only: functions and views are replaced in
-- place (same signatures/columns) and policies are changed with ALTER POLICY, so nothing is dropped.
--
--  1. Suspended, banned and soft-deleted users lose RLS access to plans, plan_private and
--     plan_members (private.is_active_caller()).
--  3. public_profiles: only active, onboarded viewers; only active, onboarded rows.
--  5. private.* functions: no EXECUTE for PUBLIC/anon, no USAGE on the schema for anon.
--  6. plans.crew_id is forced to NULL for API writers until Phase 2 adds crews.
--  7. get_public_plan for anon: host first name only (no last initial).
--  8. decide_request / cancel_membership: membership checked before the plan lock, re-checked
--     after; approvals require a plan that hasn't started.
--  9. Plan rows are locked FOR NO KEY UPDATE (still serialises membership changes, but doesn't
--     block FK KEY SHARE locks taken by inserts into child tables).

-- =============================================================================================
-- 1. Active caller
-- =============================================================================================
create function private.is_active_caller()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.status = 'active' and p.deleted_at is null
       from public.profiles p
      where p.id = (select auth.uid())),
    false);
$$;

create or replace function private.is_plan_host(p_plan_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_caller()
     and exists (
       select 1 from public.plans p
       where p.id = p_plan_id and p.host_id = (select auth.uid())
     );
$$;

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
       where m.plan_id = p_plan_id
         and m.user_id = (select auth.uid())
         and m.status = 'approved'
         and private.audience_allows(p.audience, private.current_profile_gender())
     );
$$;

alter policy plans_select_visible on public.plans
  using (
    (select private.is_active_caller())
    and (
      host_id = (select auth.uid())
      or (select private.is_admin())
      or (status <> 'draft' and private.audience_allows(audience, (select private.current_profile_gender())))
    )
  );

alter policy plans_update_host_or_admin on public.plans
  using (
    (select private.is_active_caller())
    and (host_id = (select auth.uid()) or (select private.is_admin()))
  )
  with check (
    (select private.is_active_caller())
    and (
      (select private.is_admin())
      or (host_id = (select auth.uid())
          and private.audience_allows(audience, (select private.current_profile_gender())))
    )
  );

alter policy plans_delete_draft_host_or_admin on public.plans
  using (
    (select private.is_active_caller())
    and ((host_id = (select auth.uid()) and status = 'draft') or (select private.is_admin()))
  );

alter policy plan_private_select_members on public.plan_private
  using (
    (select private.is_active_caller())
    and (private.is_plan_host(plan_id) or private.is_approved_member(plan_id) or (select private.is_admin()))
  );

alter policy plan_private_insert_host on public.plan_private
  with check ((select private.is_active_caller()) and private.is_plan_host(plan_id));

alter policy plan_private_update_host_or_admin on public.plan_private
  using ((select private.is_active_caller()) and (private.is_plan_host(plan_id) or (select private.is_admin())))
  with check ((select private.is_active_caller()) and (private.is_plan_host(plan_id) or (select private.is_admin())));

alter policy plan_private_delete_host_or_admin on public.plan_private
  using ((select private.is_active_caller()) and (private.is_plan_host(plan_id) or (select private.is_admin())));

alter policy plan_members_select_visible on public.plan_members
  using (
    (select private.is_active_caller())
    and (
      user_id = (select auth.uid())
      or (select private.is_admin())
      or private.is_plan_host(plan_id)
      or (status = 'approved' and private.is_approved_member(plan_id))
    )
  );

-- =============================================================================================
-- 3. public_profiles: active + onboarded viewers and rows (same columns as before)
-- =============================================================================================
create or replace view public.public_profiles
with (security_barrier = true, security_invoker = false)
as
with viewer as (
  -- No row (so no results) unless the viewer is active, not deleted and onboarded
  -- (gender + 18+ confirmed). Admins only need to be active.
  select vp.id, vp.gender, (vp.role = 'admin') as is_admin
  from public.profiles vp
  where vp.id = (select auth.uid())
    and vp.status = 'active'
    and vp.deleted_at is null
    and ((vp.gender is not null and vp.is_18_confirmed) or vp.role = 'admin')
)
select
  p.id,
  p.first_name,
  p.last_initial,
  p.city_id,
  p.bio,
  case
    when v.is_admin or p.id = v.id then p.avatar_path
    when p.photo_visibility = 'everyone' then p.avatar_path
    when p.photo_visibility = 'women' and v.gender = 'female' then p.avatar_path
    when p.photo_visibility = 'members' and private.shares_approved_plan(p.id, v.id) then p.avatar_path
    else null
  end as avatar_path,
  p.is_verified_host,
  p.reliability_score
from public.profiles p
cross join viewer v
where p.status = 'active'
  and p.deleted_at is null
  and p.first_name is not null
  and p.is_18_confirmed
  and (
    v.is_admin
    or p.id = v.id
    or not p.hide_from_men
    or v.gender = 'female'
  );

revoke all on public.public_profiles from anon, authenticated;
grant select on public.public_profiles to authenticated;

-- =============================================================================================
-- 6. crew_id is NULL for API writers (Phase 2 adds crews and the FK)
-- =============================================================================================
create or replace function private.plans_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.is_api_role() then
    if new.status not in ('draft', 'published') then
      raise exception 'invalid_status' using errcode = '22023';
    end if;
    if new.starts_at <= now() then
      raise exception 'starts_in_past' using errcode = '22023';
    end if;
    new.spots_taken := 0;
    new.waitlist_count := 0;
    new.crew_id := null;
  end if;
  if new.status in ('published', 'full') then
    new.status := case when new.spots_taken >= new.capacity then 'full' else 'published' end;
  end if;
  return new;
end;
$$;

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

-- =============================================================================================
-- 7. Public plan cards: anon sees the host's first name only (same columns as before)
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
  p.status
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

-- =============================================================================================
-- 8 + 9. RPCs: FOR NO KEY UPDATE on plan rows; membership checks around the lock
-- =============================================================================================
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
     or not private.audience_allows(v_plan.audience, v_profile.gender) then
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

create or replace function public.decide_request(p_member_id uuid, p_approve boolean)
returns public.plan_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_plan_id uuid;
  v_plan public.plans;
  v_member public.plan_members;
  v_candidate public.profiles;
begin
  v_caller := private.require_active_caller();
  if p_member_id is null or p_approve is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_member_id and p_approve are required';
  end if;

  -- Membership must exist before we take any lock.
  select m.plan_id into v_plan_id from public.plan_members m where m.id = p_member_id;
  if not found then
    raise exception 'member_not_found' using errcode = 'P0002';
  end if;

  select * into v_plan from public.plans p where p.id = v_plan_id for no key update;
  if not found or (v_plan.host_id <> v_caller.id and v_caller.role <> 'admin') then
    raise exception 'member_not_found' using errcode = 'P0002';
  end if;

  select * into v_member from public.plan_members m where m.id = p_member_id for update;
  if not found then
    raise exception 'member_not_found' using errcode = 'P0002';
  end if;
  if v_member.role <> 'member' or v_member.status <> 'requested' then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if v_plan.status not in ('published', 'full') then
    raise exception 'plan_not_joinable' using errcode = 'P0001';
  end if;

  if p_approve then
    if v_plan.starts_at <= now() then
      raise exception 'plan_started' using errcode = 'P0001';
    end if;
    select * into v_candidate from public.profiles pr where pr.id = v_member.user_id;
    if v_candidate.status <> 'active'
       or v_candidate.deleted_at is not null
       or not private.audience_allows(v_plan.audience, v_candidate.gender) then
      raise exception 'member_not_eligible' using errcode = 'P0001';
    end if;
    update public.plan_members
       set status = 'approved', decided_at = clock_timestamp()
     where id = p_member_id
    returning * into v_member;
  else
    update public.plan_members
       set status = 'declined', decided_at = clock_timestamp()
     where id = p_member_id
    returning * into v_member;
    perform private.promote_waitlist_locked(v_plan.id);
  end if;

  return v_member;
end;
$$;

create or replace function public.cancel_membership(p_plan_id uuid, p_reason text default null)
returns public.plan_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := nullif(btrim(p_reason), '');
  v_member public.plan_members;
  v_was_holding_spot boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_plan_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_plan_id is required';
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_reason must be at most 500 characters';
  end if;

  -- Membership must exist before we take any lock (non-members never lock the plan row).
  perform 1 from public.plan_members m where m.plan_id = p_plan_id and m.user_id = v_uid;
  if not found then
    raise exception 'membership_not_found' using errcode = 'P0002';
  end if;

  perform 1 from public.plans p where p.id = p_plan_id for no key update;
  if not found then
    raise exception 'membership_not_found' using errcode = 'P0002';
  end if;

  select * into v_member
  from public.plan_members m
  where m.plan_id = p_plan_id and m.user_id = v_uid
  for update;
  if not found then
    raise exception 'membership_not_found' using errcode = 'P0002';
  end if;
  if v_member.role = 'host' then
    raise exception 'host_cannot_leave' using errcode = 'P0001';
  end if;
  if v_member.status not in ('requested', 'approved', 'waitlisted') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;

  v_was_holding_spot := v_member.status in ('requested', 'approved');

  update public.plan_members
     set status = 'cancelled', cancel_reason = v_reason
   where id = v_member.id
  returning * into v_member;

  if v_was_holding_spot then
    perform private.promote_waitlist_locked(p_plan_id);
  end if;

  return v_member;
end;
$$;

create or replace function public.promote_waitlist(p_plan_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_plan public.plans;
begin
  v_caller := private.require_active_caller();
  if p_plan_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_plan_id is required';
  end if;

  select * into v_plan from public.plans p where p.id = p_plan_id for no key update;
  if not found then
    raise exception 'plan_not_found' using errcode = 'P0002';
  end if;
  if v_plan.host_id <> v_caller.id and v_caller.role <> 'admin' then
    if v_plan.status = 'draft' or not private.audience_allows(v_plan.audience, v_caller.gender) then
      raise exception 'plan_not_found' using errcode = 'P0002';
    end if;
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return private.promote_waitlist_locked(p_plan_id);
end;
$$;

-- =============================================================================================
-- 5. private schema: nothing for PUBLIC/anon; explicit grants for authenticated
-- =============================================================================================
revoke execute on all functions in schema private from public, anon;
revoke usage on schema private from anon;
alter default privileges in schema private revoke execute on functions from public, anon;

-- Helpers evaluated by RLS policies, views and guard triggers on behalf of signed-in users.
grant execute on function private.is_api_role() to authenticated, service_role;
grant execute on function private.is_active_caller() to authenticated, service_role;
grant execute on function private.is_admin() to authenticated, service_role;
grant execute on function private.current_profile_gender() to authenticated, service_role;
grant execute on function private.audience_allows(public.plan_audience, public.gender) to authenticated, service_role;
grant execute on function private.is_plan_host(uuid) to authenticated, service_role;
grant execute on function private.is_approved_member(uuid) to authenticated, service_role;
grant execute on function private.can_host_plan(public.plan_audience, uuid, uuid) to authenticated, service_role;
grant execute on function private.shares_approved_plan(uuid, uuid) to authenticated, service_role;
