-- Phase 2 schema v2 (W2.1), part 3: attendance, reliability, crews, follows, ratings and plan
-- rules. Forward-only, additive (expand). The plan trigger functions are recreated from their
-- latest definitions (plans_before_insert: 20261212090000_security_hardening; plans_before_update:
-- 20261212200000_security_review_fixes) with only the changes listed here.
--
--  * plan_members.late_cancel / cancelled_at: set when an approved member cancels less than 2 hours
--    before the start (or after it).
--  * Reliability (docs/DECISIONS.md 2026-12-19): start 100; per counted membership, in plan start
--    order: attended +2, no-show -15, late cancel -5; clamped to 0..100 after each step. No
--    counted membership = NULL ("New"). private.recalc_reliability runs whenever attended or
--    late_cancel changes; public.recalc_reliability(user_id) is for the user themself or admins.
--  * confirm_plan(plan_id): "Confirm you're coming" (plan_members.confirmed_at).
--  * mark_attendance(plan_id, user_ids[], attended): host or admin, from the start until 14 days
--    after the end; every id must be an approved member.
--  * crews / crew_members; create_crew_from_plan(plan_id, name): one crew per plan, members are
--    the active participants who attended (not marked no-show) and aren't blocked with the caller.
--    plans.crew_id may be set by members of that crew (FK validated in 20261219100900).
--  * follows: only people you were approved with in a plan you can see, or share a crew with;
--    never across a block or hide_from_men (for viewers who aren't women).
--  * ratings: one per participant per plan, from the end until 14 days after; owners and
--    moderators read rows, the host gets get_plan_rating_summary().
--  * Multi-day plans (is_multi_day, or longer than 24 hours, which sets the flag) require a
--    verified host (`verified_host_required`), for every writer.
--  * Plans created per user per day: 10 (ambassadors, moderators, admins: 200); `rate_limited`.
--  * Ambassadors and admins may create a plan on behalf of a verified host (W2.6); audited.

-- =============================================================================================
-- Late cancellations
-- =============================================================================================
alter table public.plan_members
  add column late_cancel boolean not null default false,
  add column cancelled_at timestamptz;

create function private.plan_members_track_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_starts timestamptz;
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    select p.starts_at into v_starts from public.plans p where p.id = new.plan_id;
    new.cancelled_at := now();
    new.late_cancel := old.status = 'approved' and new.role = 'member'
                       and now() >= v_starts - interval '2 hours';
  elsif new.status <> 'cancelled' and old.status = 'cancelled' then
    -- Re-joined: the earlier cancellation no longer counts.
    new.cancelled_at := null;
    new.late_cancel := false;
  end if;
  return new;
end;
$$;

create trigger plan_members_track_cancel before update of status on public.plan_members
  for each row execute function private.plan_members_track_cancel();

-- =============================================================================================
-- Reliability
-- =============================================================================================
create function private.recalc_reliability(p_user_id uuid)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_score numeric := 100;
  v_events integer := 0;
  v_row record;
  v_result numeric;
begin
  for v_row in
    select m.attended, m.late_cancel
    from public.plan_members m
    join public.plans p on p.id = m.plan_id
    where m.user_id = p_user_id
      and m.role = 'member'
      and (m.late_cancel or m.attended is not null)
    order by p.starts_at, m.id
  loop
    v_events := v_events + 1;
    if v_row.late_cancel then
      v_score := v_score - 5;
    elsif v_row.attended then
      v_score := v_score + 2;
    else
      v_score := v_score - 15;
    end if;
    v_score := least(100, greatest(0, v_score));
  end loop;

  v_result := case when v_events = 0 then null else v_score end;
  update public.profiles
     set reliability_score = v_result
   where id = p_user_id and reliability_score is distinct from v_result;
  return v_result;
end;
$$;

revoke all on function private.recalc_reliability(uuid) from public, anon, authenticated;

create function public.recalc_reliability(p_user_id uuid)
returns numeric
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
begin
  v_caller := private.require_active_caller();
  if p_user_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_user_id is required';
  end if;
  if p_user_id <> v_caller.id and v_caller.role <> 'admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return private.recalc_reliability(p_user_id);
end;
$$;

revoke all on function public.recalc_reliability(uuid) from public, anon;
grant execute on function public.recalc_reliability(uuid) to authenticated, service_role;

create function private.plan_members_after_reliability_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.recalc_reliability(new.user_id);
  return null;
end;
$$;

-- No column list: late_cancel is set by a BEFORE trigger, which UPDATE OF doesn't see.
create trigger plan_members_reliability after update on public.plan_members
  for each row
  when (old.attended is distinct from new.attended or old.late_cancel is distinct from new.late_cancel)
  execute function private.plan_members_after_reliability_change();

-- =============================================================================================
-- confirm_plan / mark_attendance
-- =============================================================================================
create function public.confirm_plan(p_plan_id uuid)
returns public.plan_members
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_plan public.plans;
  v_member public.plan_members;
begin
  v_caller := private.require_active_caller();
  if p_plan_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_plan_id is required';
  end if;

  select * into v_member from public.plan_members m
  where m.plan_id = p_plan_id and m.user_id = v_caller.id
  for update;
  if not found or not private.is_approved_member(p_plan_id) then
    raise exception 'membership_not_found' using errcode = 'P0002';
  end if;

  select * into v_plan from public.plans p where p.id = p_plan_id;
  if v_plan.status not in ('published', 'full') then
    raise exception 'plan_not_joinable' using errcode = 'P0001';
  end if;
  if v_plan.starts_at <= now() then
    raise exception 'plan_started' using errcode = 'P0001';
  end if;

  update public.plan_members
     set confirmed_at = coalesce(confirmed_at, clock_timestamp())
   where id = v_member.id
  returning * into v_member;
  return v_member;
end;
$$;

create function public.mark_attendance(p_plan_id uuid, p_user_ids uuid[], p_attended boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_plan public.plans;
  v_ids uuid[];
begin
  v_caller := private.require_active_caller();
  if p_plan_id is null or p_user_ids is null or p_attended is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_plan_id, p_user_ids and p_attended are required';
  end if;
  v_ids := array(select distinct x from unnest(p_user_ids) as x where x is not null);
  if cardinality(v_ids) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_user_ids must have 1..200 ids';
  end if;

  -- Same lock order as the membership RPCs: plan row, then membership rows.
  select * into v_plan from public.plans p where p.id = p_plan_id for no key update;
  if not found or (v_plan.host_id <> v_caller.id and v_caller.role <> 'admin') then
    raise exception 'plan_not_found' using errcode = 'P0002';
  end if;
  if v_plan.status not in ('published', 'full', 'completed') then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if v_plan.starts_at > now() then
    raise exception 'plan_not_started' using errcode = 'P0001';
  end if;
  if now() > coalesce(v_plan.ends_at, v_plan.starts_at) + interval '14 days' then
    raise exception 'attendance_closed' using errcode = 'P0001';
  end if;

  if (select count(*) from public.plan_members m
       where m.plan_id = p_plan_id and m.user_id = any (v_ids)
         and m.role = 'member' and m.status = 'approved') <> cardinality(v_ids) then
    raise exception 'member_not_found' using errcode = 'P0002';
  end if;

  update public.plan_members m
     set attended = p_attended
   where m.plan_id = p_plan_id and m.user_id = any (v_ids)
     and m.role = 'member' and m.status = 'approved'
     and m.attended is distinct from p_attended;

  -- An admin marking someone else's plan is an admin action (docs/00-overview.md §3.5).
  if v_plan.host_id <> v_caller.id then
    perform private.write_audit(v_caller.id, 'plan.mark_attendance', 'plan', p_plan_id,
      jsonb_build_object('user_ids', to_jsonb(v_ids), 'attended', p_attended));
  end if;

  return cardinality(v_ids);
end;
$$;

revoke all on function public.confirm_plan(uuid) from public, anon;
revoke all on function public.mark_attendance(uuid, uuid[], boolean) from public, anon;
grant execute on function public.confirm_plan(uuid) to authenticated, service_role;
grant execute on function public.mark_attendance(uuid, uuid[], boolean) to authenticated, service_role;

-- =============================================================================================
-- Crews
-- =============================================================================================
create table public.crews (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  category_id uuid not null references public.categories (id) on delete restrict,
  city_id uuid not null references public.cities (id) on delete restrict,
  created_from_plan_id uuid unique references public.plans (id) on delete set null,
  owner_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.crew_members (
  id uuid primary key default gen_random_uuid(),
  crew_id uuid not null references public.crews (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role public.crew_role not null default 'member',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crew_members_crew_user_key unique (crew_id, user_id)
);

create index crews_owner_idx on public.crews (owner_id);
create index crew_members_user_idx on public.crew_members (user_id, crew_id);
create unique index crew_members_one_owner_idx on public.crew_members (crew_id) where role = 'owner';

create trigger crews_set_updated_at before update on public.crews
  for each row execute function private.set_updated_at();
create trigger crew_members_set_updated_at before update on public.crew_members
  for each row execute function private.set_updated_at();

create function private.is_crew_member(p_crew_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_caller()
     and exists (
       select 1 from public.crew_members cm
       where cm.crew_id = p_crew_id and cm.user_id = (select auth.uid())
     );
$$;

create function private.is_crew_owner(p_crew_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_caller()
     and exists (
       select 1 from public.crews c
       where c.id = p_crew_id and c.owner_id = (select auth.uid())
     );
$$;

revoke all on function private.is_crew_member(uuid) from public, anon;
revoke all on function private.is_crew_owner(uuid) from public, anon;
grant execute on function private.is_crew_member(uuid) to authenticated, service_role;
grant execute on function private.is_crew_owner(uuid) to authenticated, service_role;

-- Removal tombstones: someone the owner (or an admin) removed can't re-add themselves through
-- "Play again" on the source plan. Leaving on your own leaves no tombstone.
create table private.crew_removals (
  crew_id uuid not null references public.crews (id) on delete cascade,
  user_id uuid not null,
  removed_by uuid,
  removed_at timestamptz not null default now(),
  primary key (crew_id, user_id)
);
alter table private.crew_removals enable row level security;
revoke all on private.crew_removals from public, anon, authenticated;

-- The owner left: the longest-standing member becomes the owner (or the crew has none).
create function private.crew_members_after_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next uuid;
  v_uid uuid := (select auth.uid());
begin
  if v_uid is not null and v_uid <> old.user_id
     and exists (select 1 from public.crews c where c.id = old.crew_id) then
    insert into private.crew_removals (crew_id, user_id, removed_by)
    values (old.crew_id, old.user_id, v_uid)
    on conflict (crew_id, user_id) do update set removed_by = excluded.removed_by, removed_at = now();
  end if;
  if old.role = 'owner' then
    select cm.id into v_next from public.crew_members cm
    where cm.crew_id = old.crew_id
    order by cm.created_at, cm.id
    limit 1;
    if v_next is not null then
      update public.crew_members set role = 'owner' where id = v_next;
      update public.crews c set owner_id = (select cm.user_id from public.crew_members cm where cm.id = v_next)
       where c.id = old.crew_id;
    else
      update public.crews c set owner_id = null where c.id = old.crew_id;
    end if;
  end if;
  return null;
end;
$$;

create trigger crew_members_after_delete after delete on public.crew_members
  for each row execute function private.crew_members_after_delete();

alter table public.crews enable row level security;
alter table public.crew_members enable row level security;
revoke all on public.crews, public.crew_members from anon, authenticated;
grant select, delete on public.crews to authenticated;
grant update (name) on public.crews to authenticated;
grant select, delete on public.crew_members to authenticated;

create policy crews_select_member on public.crews
  for select to authenticated
  using (private.is_crew_member(id) or (select private.is_moderator()));

create policy crews_update_owner on public.crews
  for update to authenticated
  using (private.is_crew_owner(id))
  with check (private.is_crew_owner(id));

create policy crews_delete_owner on public.crews
  for delete to authenticated
  using (private.is_crew_owner(id) or (select private.is_admin()));

-- Members see each other, except across a block.
create policy crew_members_select_member on public.crew_members
  for select to authenticated
  using (
    (private.is_crew_member(crew_id)
     and (user_id = (select auth.uid()) or user_id <> all ((select private.blocked_user_ids())::uuid[])))
    or (select private.is_moderator())
  );

-- Leave a crew, or (owner) remove someone.
create policy crew_members_delete_self_or_owner on public.crew_members
  for delete to authenticated
  using (
    ((select private.is_active_caller()) and user_id = (select auth.uid()))
    or private.is_crew_owner(crew_id)
  );

create function public.create_crew_from_plan(p_plan_id uuid, p_name text default null)
returns public.crews
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_plan public.plans;
  v_crew public.crews;
  v_name text := nullif(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), '');
begin
  v_caller := private.require_active_caller();
  if p_plan_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_plan_id is required';
  end if;
  if v_name is not null and char_length(v_name) > 60 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_name must be at most 60 characters';
  end if;

  -- Serialises concurrent "Play again" taps on the same plan (one crew per plan).
  select * into v_plan from public.plans p where p.id = p_plan_id for no key update;
  if not found or not (private.is_plan_host(p_plan_id) or private.is_approved_member(p_plan_id)) then
    raise exception 'plan_not_found' using errcode = 'P0002';
  end if;
  if v_plan.status in ('draft', 'cancelled') or v_plan.starts_at > now() then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.plan_members m
             where m.plan_id = p_plan_id and m.user_id = v_caller.id and m.attended is false) then
    raise exception 'not_eligible' using errcode = '42501';
  end if;

  select * into v_crew from public.crews c where c.created_from_plan_id = p_plan_id for update;
  if found then
    -- Joining an existing crew: not after being removed from it, not across a block with any
    -- member, and only if the plan's audience allows the caller (a stale row is no ticket in).
    if not exists (select 1 from public.crew_members cm where cm.crew_id = v_crew.id and cm.user_id = v_caller.id)
       and (exists (select 1 from private.crew_removals r where r.crew_id = v_crew.id and r.user_id = v_caller.id)
       or exists (select 1 from public.crew_members cm
                  where cm.crew_id = v_crew.id and cm.user_id <> v_caller.id
                    and private.is_blocked_between(v_caller.id, cm.user_id))
       or (v_plan.host_id <> v_caller.id and not private.audience_allows(v_plan.audience, v_caller.gender))) then
      raise exception 'not_eligible' using errcode = '42501';
    end if;
    insert into public.crew_members (crew_id, user_id, role)
    values (v_crew.id, v_caller.id, case when v_crew.owner_id is null then 'owner' else 'member' end::public.crew_role)
    on conflict (crew_id, user_id) do nothing;
    if v_crew.owner_id is null then
      update public.crews set owner_id = v_caller.id where id = v_crew.id returning * into v_crew;
    end if;
    return v_crew;
  end if;

  insert into public.crews (name, category_id, city_id, created_from_plan_id, owner_id)
  values (coalesce(v_name, left(v_plan.title, 60)), v_plan.category_id, v_plan.city_id, p_plan_id, v_caller.id)
  returning * into v_crew;

  insert into public.crew_members (crew_id, user_id, role)
  values (v_crew.id, v_caller.id, 'owner');

  insert into public.crew_members (crew_id, user_id, role)
  select v_crew.id, m.user_id, 'member'
  from public.plan_members m
  join public.profiles pr on pr.id = m.user_id
  where m.plan_id = p_plan_id
    and m.status = 'approved'
    and m.user_id <> v_caller.id
    and m.attended is distinct from false
    and pr.status = 'active' and pr.deleted_at is null
    and private.audience_allows(v_plan.audience, pr.gender)
    and not private.is_blocked_between(v_caller.id, m.user_id)
  order by m.requested_at, m.id
  on conflict (crew_id, user_id) do nothing;

  return v_crew;
end;
$$;

revoke all on function public.create_crew_from_plan(uuid, text) from public, anon;
grant execute on function public.create_crew_from_plan(uuid, text) to authenticated, service_role;

-- plans.crew_id now points at crews (validated in 20261219100900).
alter table public.plans
  add constraint plans_crew_id_fkey foreign key (crew_id) references public.crews (id) on delete set null not valid;
create index plans_crew_id_idx on public.plans (crew_id) where crew_id is not null;

-- =============================================================================================
-- Plan triggers: crew_id, per-day creation limit, on-behalf creation
-- =============================================================================================
-- Ambassadors and admins may create plans for a verified host whose profile passes the hosting
-- rules for that audience, city and category (the host's gender, not the caller's).
create function private.can_host_plan_for(
  p_host_id uuid,
  p_audience public.plan_audience,
  p_city_id uuid,
  p_category_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles me
    where me.id = (select auth.uid())
      and me.role in ('ambassador', 'admin')
      and me.status = 'active' and me.deleted_at is null
  )
  and exists (
    select 1 from public.profiles h
    where h.id = p_host_id
      and h.is_verified_host
      and h.status = 'active' and h.deleted_at is null
      and h.is_18_confirmed and h.gender is not null
      and private.audience_allows(p_audience, h.gender)
  )
  and exists (select 1 from public.cities c where c.id = p_city_id and c.is_live)
  and exists (select 1 from public.categories c where c.id = p_category_id and c.is_live);
$$;

revoke all on function private.can_host_plan_for(uuid, public.plan_audience, uuid, uuid) from public, anon;
grant execute on function private.can_host_plan_for(uuid, public.plan_audience, uuid, uuid) to authenticated, service_role;

alter policy plans_insert_host on public.plans
  with check (
    (host_id = (select auth.uid()) and private.can_host_plan(audience, city_id, category_id))
    or (host_id <> (select auth.uid()) and private.can_host_plan_for(host_id, audience, city_id, category_id))
  );

create or replace function private.plans_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_role public.user_role;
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
    -- A crew plan can only be created by a member of that crew.
    if new.crew_id is not null and not private.is_crew_member(new.crew_id) then
      raise exception 'crew_not_found' using errcode = 'P0002';
    end if;
    -- Abuse limit: plans created per user per day (docs/DECISIONS.md 2026-12-19).
    select p.role into v_role from public.profiles p where p.id = (select auth.uid());
    perform private.enforce_rate_limit(
      'plan_create:' || (select auth.uid())::text,
      case when v_role in ('ambassador', 'moderator', 'admin') then 200 else 10 end,
      interval '1 day');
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

  -- Moving a plan into a crew needs crew membership (admins excepted).
  if private.is_api_role()
     and new.crew_id is distinct from old.crew_id
     and new.crew_id is not null
     and not private.is_admin()
     and not private.is_crew_member(new.crew_id) then
    raise exception 'crew_not_found' using errcode = 'P0002';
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

-- Multi-day plans need a verified host (every writer). Longer than 24 hours = multi-day.
create function private.plans_multi_day_rule()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.is_multi_day := new.is_multi_day
    or (new.ends_at is not null and new.ends_at - new.starts_at > interval '24 hours');
  if new.is_multi_day
     and (tg_op = 'INSERT' or not old.is_multi_day)
     and not exists (select 1 from public.profiles h where h.id = new.host_id and h.is_verified_host) then
    raise exception 'verified_host_required' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger plans_multi_day_rule
  before insert or update of is_multi_day, starts_at, ends_at on public.plans
  for each row execute function private.plans_multi_day_rule();

-- On-behalf creation is an admin-type action: audited. The trigger runs as the caller (so
-- is_api_role() sees the API role); the definer helper re-checks the facts before writing.
create function private.audit_plan_on_behalf(p_plan_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_host uuid;
begin
  select p.host_id into v_host from public.plans p where p.id = p_plan_id;
  if v_host is not null and (select auth.uid()) is not null and v_host <> (select auth.uid()) then
    perform private.write_audit((select auth.uid()), 'plan.create_on_behalf', 'plan', p_plan_id,
      jsonb_build_object('host_id', v_host));
  end if;
end;
$$;

revoke all on function private.audit_plan_on_behalf(uuid) from public, anon;
grant execute on function private.audit_plan_on_behalf(uuid) to authenticated, service_role;

create function private.plans_audit_on_behalf()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.is_api_role() and new.host_id <> (select auth.uid()) then
    perform private.audit_plan_on_behalf(new.id);
  end if;
  return null;
end;
$$;

create trigger plans_audit_on_behalf after insert on public.plans
  for each row execute function private.plans_audit_on_behalf();

-- =============================================================================================
-- Follows
-- =============================================================================================
create table public.follows (
  id uuid primary key default gen_random_uuid(),
  follower_id uuid not null references public.profiles (id) on delete cascade,
  followee_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint follows_pair_key unique (follower_id, followee_id),
  constraint follows_not_self check (follower_id <> followee_id)
);

create index follows_followee_idx on public.follows (followee_id, follower_id);

create trigger follows_set_updated_at before update on public.follows
  for each row execute function private.set_updated_at();

-- "Follow people met": approved together in a plan the caller can still see, or crew-mates.
create function private.can_follow(p_followee uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_caller()
     and p_followee is not null
     and p_followee <> (select auth.uid())
     and private.is_active_user(p_followee)
     and not private.is_blocked_between((select auth.uid()), p_followee)
     and exists (
       select 1 from public.profiles f
       where f.id = p_followee
         and (not f.hide_from_men or private.current_profile_gender() = 'female'))
     and (
       exists (
         select 1
         from public.plan_members a
         join public.plan_members b on b.plan_id = a.plan_id
         join public.plans p on p.id = a.plan_id
         join public.profiles bp on bp.id = b.user_id
         where a.user_id = (select auth.uid()) and a.status = 'approved'
           and b.user_id = p_followee and b.status = 'approved'
           and private.audience_allows(p.audience, private.current_profile_gender())
           and private.audience_allows(p.audience, bp.gender))
       or exists (
         select 1
         from public.crew_members a
         join public.crew_members b on b.crew_id = a.crew_id
         where a.user_id = (select auth.uid()) and b.user_id = p_followee)
     );
$$;

revoke all on function private.can_follow(uuid) from public, anon;
grant execute on function private.can_follow(uuid) to authenticated, service_role;

alter table public.follows enable row level security;
revoke all on public.follows from anon, authenticated;
grant select, insert, delete on public.follows to authenticated;

create policy follows_select_own on public.follows
  for select to authenticated
  using (
    ((select private.is_active_caller())
     and (
       (follower_id = (select auth.uid()) and followee_id <> all ((select private.blocked_user_ids())::uuid[]))
       or (followee_id = (select auth.uid()) and follower_id <> all ((select private.blocked_user_ids())::uuid[]))))
    or (select private.is_moderator())
  );

create policy follows_insert_own on public.follows
  for insert to authenticated
  with check (follower_id = (select auth.uid()) and private.can_follow(followee_id));

-- Unfollow, or remove a follower.
create policy follows_delete_own on public.follows
  for delete to authenticated
  using (follower_id = (select auth.uid()) or followee_id = (select auth.uid()));

-- =============================================================================================
-- Ratings
-- =============================================================================================
create table public.ratings (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.plans (id) on delete cascade,
  rater_id uuid not null references public.profiles (id) on delete cascade,
  score smallint not null check (score between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ratings_plan_rater_key unique (plan_id, rater_id)
);

create index ratings_rater_idx on public.ratings (rater_id);

create trigger ratings_set_updated_at before update on public.ratings
  for each row execute function private.set_updated_at();

-- Participants (approved members, not marked no-show) of a plan that has ended, for 14 days.
create function private.can_rate_plan(p_plan_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_approved_member(p_plan_id)
     and exists (
       select 1
       from public.plans p
       join public.plan_members m on m.plan_id = p.id
       where p.id = p_plan_id
         and m.user_id = (select auth.uid())
         and m.role = 'member'
         and m.status = 'approved'
         and m.attended is distinct from false
         and p.status in ('published', 'full', 'completed')
         and now() >= coalesce(p.ends_at, p.starts_at)
         and now() <= coalesce(p.ends_at, p.starts_at) + interval '14 days');
$$;

revoke all on function private.can_rate_plan(uuid) from public, anon;
grant execute on function private.can_rate_plan(uuid) to authenticated, service_role;

create function private.ratings_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.plan_id is distinct from old.plan_id or new.rater_id is distinct from old.rater_id) then
    raise exception 'protected_column' using errcode = '42501';
  end if;
  if private.is_api_role() then
    new.comment := nullif(btrim(new.comment), '');
  end if;
  return new;
end;
$$;

create trigger ratings_guard before insert or update on public.ratings
  for each row execute function private.ratings_guard();

alter table public.ratings enable row level security;
revoke all on public.ratings from anon, authenticated;
grant select, insert on public.ratings to authenticated;
grant update (score, comment) on public.ratings to authenticated;

create policy ratings_select_own_or_moderator on public.ratings
  for select to authenticated
  using (
    ((select private.is_active_caller()) and rater_id = (select auth.uid()))
    or (select private.is_moderator())
  );

create policy ratings_insert_participant on public.ratings
  for insert to authenticated
  with check (rater_id = (select auth.uid()) and private.can_rate_plan(plan_id));

create policy ratings_update_own on public.ratings
  for update to authenticated
  using (rater_id = (select auth.uid()) and private.can_rate_plan(plan_id))
  with check (rater_id = (select auth.uid()) and private.can_rate_plan(plan_id));

-- Host (or moderator) view of a plan's ratings: count, average and comments, without raters.
create function public.get_plan_rating_summary(p_plan_id uuid)
returns table (ratings_count integer, average_score numeric, comments text[])
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_plan_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_plan_id is required';
  end if;
  if not (private.is_plan_host(p_plan_id) or private.is_moderator()) then
    raise exception 'plan_not_found' using errcode = 'P0002';
  end if;

  return query
  select count(*)::integer,
         round(avg(r.score), 2),
         coalesce(array_agg(r.comment order by r.created_at) filter (where r.comment is not null), '{}'::text[])
  from public.ratings r
  where r.plan_id = p_plan_id;
end;
$$;

revoke all on function public.get_plan_rating_summary(uuid) from public, anon;
grant execute on function public.get_plan_rating_summary(uuid) to authenticated, service_role;
