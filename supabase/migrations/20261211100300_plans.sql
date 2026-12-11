-- Plans, private meeting point, memberships. Audience rules are enforced here in SQL (§3.5):
-- a women_only plan is never returned to a male user (and men_only never to a female user).
--
-- Capacity model: `capacity` = spots for joiners (the host does not use a spot). A member with
-- status requested or approved holds a spot; waitlisted members do not. `spots_taken` and
-- `waitlist_count` are maintained by trigger and are read-only for clients; status flips between
-- published and full automatically.

create table public.plans (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles (id) on delete cascade,
  category_id uuid not null references public.categories (id) on delete restrict,
  city_id uuid not null references public.cities (id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 3 and 80),
  description text check (description is null or char_length(description) <= 2000),
  starts_at timestamptz not null,
  ends_at timestamptz,
  is_multi_day boolean not null default false,
  area_name text check (area_name is null or char_length(area_name) <= 100),
  -- Approximate, public location. The exact meeting point lives in plan_private.
  location extensions.geography(Point, 4326),
  capacity integer not null check (capacity between 1 and 200),
  cost_per_person_pkr integer not null default 0 check (cost_per_person_pkr between 0 and 10000000),
  cost_note text check (cost_note is null or char_length(cost_note) <= 200),
  audience public.plan_audience not null,
  join_mode public.join_mode not null default 'approval',
  skill_level public.skill_level not null default 'any',
  status public.plan_status not null default 'draft',
  crew_id uuid, -- FK to crews is added in Phase 2 (expand).
  cover_path text check (cover_path is null or char_length(cover_path) <= 512),
  spots_taken integer not null default 0 check (spots_taken >= 0),
  waitlist_count integer not null default 0 check (waitlist_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plans_ends_after_starts check (ends_at is null or ends_at > starts_at),
  -- Sanity check for sequential paths only. Concurrency safety comes from the plan row lock
  -- (SELECT ... FOR UPDATE) taken by every membership RPC; counts read without it are stale.
  constraint plans_spots_within_capacity check (spots_taken <= capacity),
  -- 'mixed' audience ships later behind a flag (§1.3).
  constraint plans_mixed_audience_disabled check (audience <> 'mixed')
);

-- Discover: city + status + time window, optionally category; keyset order (starts_at, id).
create index plans_discover_idx on public.plans (city_id, status, starts_at, id);
create index plans_discover_category_idx on public.plans (city_id, category_id, status, starts_at, id);
create index plans_audience_idx on public.plans (city_id, audience, status, starts_at);
create index plans_category_id_idx on public.plans (category_id);
create index plans_host_id_idx on public.plans (host_id, starts_at desc);
create index plans_location_gix on public.plans using gist (location);

create table public.plan_private (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null unique references public.plans (id) on delete cascade,
  meeting_point_text text check (meeting_point_text is null or char_length(meeting_point_text) <= 500),
  maps_url text check (maps_url is null or (char_length(maps_url) <= 2048 and maps_url ~* '^https://')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.plan_members (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.plans (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role public.member_role not null default 'member',
  status public.member_status not null,
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  confirmed_at timestamptz,
  attended boolean,
  cancel_reason text check (cancel_reason is null or char_length(cancel_reason) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plan_members_plan_user_key unique (plan_id, user_id),
  constraint plan_members_host_is_approved check (role <> 'host' or status = 'approved')
);

create unique index plan_members_one_host_idx on public.plan_members (plan_id) where role = 'host';
create index plan_members_plan_status_idx on public.plan_members (plan_id, status, requested_at, id);
create index plan_members_user_status_idx on public.plan_members (user_id, status);

create trigger plans_set_updated_at before update on public.plans
  for each row execute function private.set_updated_at();
create trigger plan_private_set_updated_at before update on public.plan_private
  for each row execute function private.set_updated_at();
create trigger plan_members_set_updated_at before update on public.plan_members
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------

create function private.is_plan_host(p_plan_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.plans p
    where p.id = p_plan_id and p.host_id = (select auth.uid())
  );
$$;

-- Approved member of the plan (the host's own membership row is also 'approved') whose gender
-- still matches the audience. The audience re-check is defence in depth: a stray or stale row
-- (e.g. after an admin corrects someone's gender) must never expose a women_only/men_only plan.
create function private.is_approved_member(p_plan_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.plan_members m
    join public.plans p on p.id = m.plan_id
    where m.plan_id = p_plan_id
      and m.user_id = (select auth.uid())
      and m.status = 'approved'
      and private.audience_allows(p.audience, private.current_profile_gender())
  );
$$;

-- Can the signed-in user create a plan with this audience in this city/category?
create function private.can_host_plan(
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
    select 1
    from public.profiles pr
    where pr.id = (select auth.uid())
      and pr.deleted_at is null
      and pr.status = 'active'
      and pr.is_18_confirmed
      and pr.gender is not null
      and private.audience_allows(p_audience, pr.gender)
  )
  and exists (select 1 from public.cities c where c.id = p_city_id and c.is_live)
  and exists (select 1 from public.categories c where c.id = p_category_id and c.is_live);
$$;

grant execute on function private.is_plan_host(uuid) to authenticated, service_role;
grant execute on function private.is_approved_member(uuid) to authenticated, service_role;
grant execute on function private.can_host_plan(public.plan_audience, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Plan triggers
-- ---------------------------------------------------------------------------------------------

create function private.plans_before_insert()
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
  end if;
  if new.status in ('published', 'full') then
    new.status := case when new.spots_taken >= new.capacity then 'full' else 'published' end;
  end if;
  return new;
end;
$$;

create function private.plans_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id or new.host_id is distinct from old.host_id then
    raise exception 'protected_column' using errcode = '42501';
  end if;

  if private.is_api_role() and not private.is_admin() then
    if new.spots_taken is distinct from old.spots_taken
       or new.waitlist_count is distinct from old.waitlist_count
       or new.created_at is distinct from old.created_at then
      raise exception 'protected_column' using errcode = '42501';
    end if;
    -- Members joined under the published audience; it cannot change afterwards.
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

  -- published <-> full is derived from occupancy, never set by hand.
  if new.status in ('published', 'full') then
    new.status := case when new.spots_taken >= new.capacity then 'full' else 'published' end;
  end if;
  return new;
end;
$$;

-- The host is the first member of every plan.
create function private.plans_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.plan_members (plan_id, user_id, role, status, requested_at, decided_at)
  values (new.id, new.host_id, 'host', 'approved', now(), now());
  return null;
end;
$$;

create trigger plans_before_insert before insert on public.plans
  for each row execute function private.plans_before_insert();
create trigger plans_before_update before update on public.plans
  for each row execute function private.plans_before_update();
create trigger plans_after_insert after insert on public.plans
  for each row execute function private.plans_after_insert();

-- plan_private.plan_id is fixed once written.
create function private.plan_private_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.plan_id is distinct from old.plan_id then
    raise exception 'protected_column' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger plan_private_before_update before update on public.plan_private
  for each row execute function private.plan_private_before_update();

-- Keep plans.spots_taken / waitlist_count (and therefore published/full) in sync.
create function private.refresh_plan_counts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan_id uuid := coalesce(new.plan_id, old.plan_id);
begin
  with counts as (
    select
      count(*) filter (where m.role = 'member' and m.status in ('requested', 'approved'))::int as taken,
      count(*) filter (where m.status = 'waitlisted')::int as waiting
    from public.plan_members m
    where m.plan_id = v_plan_id
  )
  update public.plans p
     set spots_taken = c.taken,
         waitlist_count = c.waiting
    from counts c
   where p.id = v_plan_id
     and (p.spots_taken, p.waitlist_count) is distinct from (c.taken, c.waiting);
  return null;
end;
$$;

create trigger plan_members_refresh_counts
  after insert or delete or update of status, role, plan_id on public.plan_members
  for each row execute function private.refresh_plan_counts();

-- ---------------------------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------------------------
alter table public.plans enable row level security;
alter table public.plan_private enable row level security;
alter table public.plan_members enable row level security;

revoke all on public.plans, public.plan_private, public.plan_members from anon, authenticated;
grant select, insert, update, delete on public.plans to authenticated;
grant select, insert, update, delete on public.plan_private to authenticated;
-- Memberships change only through join_plan / decide_request / cancel_membership / promote_waitlist.
grant select on public.plan_members to authenticated;

-- Plans: host and admin always; everyone else only non-draft plans whose audience matches their
-- gender. Anonymous users get nothing (no grant, no policy).
create policy plans_select_visible on public.plans
  for select to authenticated
  using (
    host_id = (select auth.uid())
    or (select private.is_admin())
    or (status <> 'draft' and private.audience_allows(audience, (select private.current_profile_gender())))
  );

create policy plans_insert_host on public.plans
  for insert to authenticated
  with check (
    host_id = (select auth.uid())
    and private.can_host_plan(audience, city_id, category_id)
  );

create policy plans_update_host_or_admin on public.plans
  for update to authenticated
  using (host_id = (select auth.uid()) or (select private.is_admin()))
  with check (
    (select private.is_admin())
    or (host_id = (select auth.uid())
        and private.audience_allows(audience, (select private.current_profile_gender())))
  );

create policy plans_delete_draft_host_or_admin on public.plans
  for delete to authenticated
  using ((host_id = (select auth.uid()) and status = 'draft') or (select private.is_admin()));

-- Exact meeting point: host + approved members (+ admin) only.
create policy plan_private_select_members on public.plan_private
  for select to authenticated
  using (private.is_plan_host(plan_id) or private.is_approved_member(plan_id) or (select private.is_admin()));

create policy plan_private_insert_host on public.plan_private
  for insert to authenticated
  with check (private.is_plan_host(plan_id));

create policy plan_private_update_host_or_admin on public.plan_private
  for update to authenticated
  using (private.is_plan_host(plan_id) or (select private.is_admin()))
  with check (private.is_plan_host(plan_id) or (select private.is_admin()));

create policy plan_private_delete_host_or_admin on public.plan_private
  for delete to authenticated
  using (private.is_plan_host(plan_id) or (select private.is_admin()));

-- Memberships: your own row; the host sees all rows of their plan; approved members see the
-- approved roster (including the host row).
create policy plan_members_select_visible on public.plan_members
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.is_admin())
    or private.is_plan_host(plan_id)
    or (status = 'approved' and private.is_approved_member(plan_id))
  );
