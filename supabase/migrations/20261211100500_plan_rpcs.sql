-- Membership RPCs: join_plan, decide_request, cancel_membership, promote_waitlist.
--
-- All are SECURITY DEFINER with an empty search_path, check auth.uid() and their inputs
-- explicitly, and take the plan row lock (SELECT ... FOR UPDATE) before reading occupancy, so
-- concurrent calls on one plan are serialised and capacity cannot be exceeded. Lock order is
-- always plan row -> plan_members rows, to avoid deadlocks.
--
-- Errors are raised with a stable machine-readable message (the client switches on it):
--   not_authenticated (42501)   invalid_input (22023)      account_inactive (42501)
--   profile_incomplete (P0001)  plan_not_found (P0002)     member_not_found (P0002)
--   membership_not_found (P0002) forbidden (42501)         already_host (P0001)
--   plan_not_joinable (P0001)   plan_started (P0001)       join_not_allowed (42501)
--   invalid_state (P0001)       member_not_eligible (P0001) host_cannot_leave (P0001)
-- plan_not_found is also returned when the plan exists but the caller may not see it (audience),
-- so the RPCs never reveal that a hidden plan exists.

-- Signed-in caller's profile; raises unless the account is usable.
create function private.require_active_caller()
returns public.profiles
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select * into v_profile from public.profiles p where p.id = v_uid;
  if not found or v_profile.deleted_at is not null or v_profile.status <> 'active' then
    raise exception 'account_inactive' using errcode = '42501';
  end if;
  return v_profile;
end;
$$;

-- Fill free spots from the waitlist (oldest first). The caller MUST already hold the plan row
-- lock. Skips waitlisted users who are no longer eligible. Returns the number promoted.
create function private.promote_waitlist_locked(p_plan_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.plans;
  v_taken integer;
  v_promoted integer := 0;
  v_next_status public.member_status;
  v_member record;
begin
  select * into v_plan from public.plans p where p.id = p_plan_id;
  if not found or v_plan.status not in ('published', 'full') or v_plan.starts_at <= now() then
    return 0;
  end if;

  select count(*) into v_taken
  from public.plan_members m
  where m.plan_id = p_plan_id
    and m.role = 'member'
    and m.status in ('requested', 'approved');

  v_next_status := (case when v_plan.join_mode = 'open' then 'approved' else 'requested' end)::public.member_status;

  for v_member in
    select m.id
    from public.plan_members m
    join public.profiles pr on pr.id = m.user_id
    where m.plan_id = p_plan_id
      and m.status = 'waitlisted'
      and pr.status = 'active'
      and pr.deleted_at is null
      and private.audience_allows(v_plan.audience, pr.gender)
    order by m.requested_at, m.id
    for update of m
  loop
    exit when v_taken >= v_plan.capacity;
    update public.plan_members
       set status = v_next_status,
           decided_at = case when v_next_status = 'approved' then clock_timestamp() end
     where id = v_member.id;
    v_taken := v_taken + 1;
    v_promoted := v_promoted + 1;
  end loop;

  return v_promoted;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- join_plan(plan_id): request a spot. open plans -> approved, approval plans -> requested,
-- no spot left -> waitlisted. Idempotent for an existing active membership.
-- ---------------------------------------------------------------------------------------------
create function public.join_plan(p_plan_id uuid)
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

  -- Serialise joins on this plan: occupancy is read and written under this row lock.
  select * into v_plan from public.plans p where p.id = p_plan_id for update;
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
    -- 'cancelled' may re-join; they go to the back of the queue.
  end if;

  -- Fairness: anyone already waiting gets a freed spot before a newcomer.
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

-- ---------------------------------------------------------------------------------------------
-- decide_request(member_id, approve): host (or admin) approves/declines a 'requested' member.
-- Declining frees the spot and promotes from the waitlist.
-- ---------------------------------------------------------------------------------------------
create function public.decide_request(p_member_id uuid, p_approve boolean)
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

  select m.plan_id into v_plan_id from public.plan_members m where m.id = p_member_id;
  if not found then
    raise exception 'member_not_found' using errcode = 'P0002';
  end if;

  select * into v_plan from public.plans p where p.id = v_plan_id for update;
  if v_plan.host_id <> v_caller.id and v_caller.role <> 'admin' then
    raise exception 'member_not_found' using errcode = 'P0002';
  end if;

  select * into v_member from public.plan_members m where m.id = p_member_id for update;
  if v_member.role <> 'member' or v_member.status <> 'requested' then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if v_plan.status not in ('published', 'full') then
    raise exception 'plan_not_joinable' using errcode = 'P0001';
  end if;

  if p_approve then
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

-- ---------------------------------------------------------------------------------------------
-- cancel_membership(plan_id, reason): the caller leaves a plan (requested/approved/waitlisted).
-- A freed spot is filled from the waitlist. The host cannot leave (cancel the plan instead).
-- ---------------------------------------------------------------------------------------------
create function public.cancel_membership(p_plan_id uuid, p_reason text default null)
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
  -- Suspended users may still leave plans, so only authentication is required here.
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_plan_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_plan_id is required';
  end if;
  if v_reason is not null and char_length(v_reason) > 500 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_reason must be at most 500 characters';
  end if;

  -- Plan row lock first (same lock order as join_plan), then the membership row.
  perform 1 from public.plans p where p.id = p_plan_id for update;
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

-- ---------------------------------------------------------------------------------------------
-- promote_waitlist(plan_id): host (or admin) fills free spots from the waitlist, e.g. after
-- raising capacity. Returns how many members were promoted.
-- ---------------------------------------------------------------------------------------------
create function public.promote_waitlist(p_plan_id uuid)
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

  select * into v_plan from public.plans p where p.id = p_plan_id for update;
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

-- Execute rights: RPCs for signed-in users only; internals for nobody but the owner.
revoke all on function public.join_plan(uuid) from public, anon;
revoke all on function public.decide_request(uuid, boolean) from public, anon;
revoke all on function public.cancel_membership(uuid, text) from public, anon;
revoke all on function public.promote_waitlist(uuid) from public, anon;
grant execute on function public.join_plan(uuid) to authenticated, service_role;
grant execute on function public.decide_request(uuid, boolean) to authenticated, service_role;
grant execute on function public.cancel_membership(uuid, text) to authenticated, service_role;
grant execute on function public.promote_waitlist(uuid) to authenticated, service_role;

revoke all on function private.require_active_caller() from public, anon, authenticated;
revoke all on function private.promote_waitlist_locked(uuid) from public, anon, authenticated;
