-- Phase 2 admin console and ambassador tools (W2.6). Forward-only, additive (expand). Every
-- function here is SECURITY DEFINER, checks the caller's role itself (never trusts the client),
-- and the ones that change data write audit_log.
-- contract: widens the notifications.type check (drops and re-adds it with one more allowed value, plan_created_on_behalf); every existing row still passes and nothing is removed.
--
--  * create_plan_for_host: the ambassador/admin "create a plan on behalf of a verified host" tool.
--    One call writes the plan and its private meeting point, applies the audience rules to the
--    HOST (not to the ambassador), refuses duplicates (so a CSV re-upload is harmless; concurrent
--    identical calls are serialised by an advisory lock), counts against the caller's plan_create
--    limit, tells the host (notification plan_created_on_behalf) and is audited as
--    `plan.create_on_behalf`.
--  * ambassador_find_hosts: the host picker; verified, active hosts only, by name or by phone.
--    A host with hide_from_men has no name or gender in the result unless the caller is a woman
--    (name_hidden = true; the last 4 digits of the phone still identify them). Phone lookups are
--    rate limited (host_lookup, one hit per number).
--  * admin_view_verification: moderators open the ID documents of ONE pending request; writes the
--    audit row `verification.view` and returns the storage paths (the web layer signs them).
--  * admin_search_users / admin_search_plans: moderator/admin search. The raw profiles table is
--    admin-only and phones live in auth.users, so a moderator can only reach them through these
--    (phone shown as its last 4 digits).
--  * admin_weekend_plan_counts: live plan counts per city x category for a time window, across
--    every audience (an ambassador's own RLS view hides women_only/men_only plans, which would
--    under-count the "seed weekend" checklist). Counts only, no plan content.
--  * patch_rate_limit_overrides: admins edit app_settings.rate_limits; the column is not writable
--    through the Data API. The change is a patch merged inside the function under a row lock (no
--    read-merge-write race), each name has its own sane maximum, and old and new values are audited.

-- =============================================================================================
-- Notification type
-- =============================================================================================
-- The host is told when an ambassador creates a plan in their name. The type list lives in a check
-- constraint, so it is replaced with the same list plus the new value.
alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'request_received', 'request_approved', 'request_declined', 'waitlist_promoted',
  'plan_cancelled', 'plan_updated', 'chat_message', 'reminder_24h', 'reminder_2h',
  'confirm_request', 'rate_plan', 'crew_invite', 'new_follower', 'verification_decided',
  'report_actioned', 'plan_created_on_behalf'));

-- =============================================================================================
-- Role gates
-- =============================================================================================
-- The signed-in caller, required to be an active ambassador or admin.
create function private.require_ambassador()
returns public.profiles
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
begin
  v_caller := private.require_active_caller();
  if v_caller.role not in ('ambassador', 'admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_caller;
end;
$$;

-- The signed-in caller, required to be an active ambassador, moderator or admin.
create function private.require_staff()
returns public.profiles
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
begin
  v_caller := private.require_active_caller();
  if v_caller.role not in ('ambassador', 'moderator', 'admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_caller;
end;
$$;

revoke all on function private.require_ambassador() from public, anon, authenticated;
revoke all on function private.require_staff() from public, anon, authenticated;

-- Escapes LIKE wildcards so a search term is matched literally.
create function private.like_escape(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select replace(replace(replace(p_text, '\', '\\'), '%', '\%'), '_', '\_');
$$;

revoke all on function private.like_escape(text) from public, anon, authenticated;

-- =============================================================================================
-- Create a plan on behalf of a verified host
-- =============================================================================================
create function public.create_plan_for_host(
  p_host_id uuid,
  p_category_id uuid,
  p_city_id uuid,
  p_title text,
  p_starts_at timestamptz,
  p_audience public.plan_audience,
  p_capacity integer,
  p_description text default null,
  p_ends_at timestamptz default null,
  p_area_name text default null,
  p_meeting_point_text text default null,
  p_maps_url text default null,
  p_cost_per_person_pkr integer default 0,
  p_cost_note text default null,
  p_join_mode public.join_mode default 'approval',
  p_skill_level public.skill_level default 'any',
  p_publish boolean default true
)
returns public.plans
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_host public.profiles;
  v_plan public.plans;
  v_title text := btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g'));
  v_description text := nullif(btrim(p_description), '');
  v_area text := nullif(btrim(p_area_name), '');
  v_meeting text := nullif(btrim(p_meeting_point_text), '');
  v_maps text := nullif(btrim(p_maps_url), '');
  v_cost_note text := nullif(btrim(p_cost_note), '');
begin
  v_caller := private.require_ambassador();

  if p_host_id is null or p_category_id is null or p_city_id is null or p_starts_at is null
     or p_audience is null or p_capacity is null or p_cost_per_person_pkr is null
     or p_join_mode is null or p_skill_level is null or p_publish is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'required arguments';
  end if;
  if p_host_id = v_caller.id then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_host_id: use the normal create flow for your own plans';
  end if;
  if char_length(v_title) not between 3 and 80 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_title';
  end if;
  if p_audience = 'mixed' then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_audience';
  end if;
  if p_capacity not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_capacity';
  end if;
  if p_cost_per_person_pkr not between 0 and 10000000 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_cost_per_person_pkr';
  end if;
  if char_length(coalesce(v_description, '')) > 2000 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_description';
  end if;
  if char_length(coalesce(v_area, '')) > 100 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_area_name';
  end if;
  if char_length(coalesce(v_meeting, '')) > 500 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_meeting_point_text';
  end if;
  if v_maps is not null and (char_length(v_maps) > 2048 or v_maps !~* '^https://') then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_maps_url';
  end if;
  if char_length(coalesce(v_cost_note, '')) > 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_cost_note';
  end if;
  if p_starts_at <= now() then
    raise exception 'starts_in_past' using errcode = '22023';
  end if;
  if p_ends_at is not null and p_ends_at <= p_starts_at then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_ends_at';
  end if;
  -- A live plan needs the same things the create form asks for before publishing.
  if p_publish and (v_area is null or v_meeting is null) then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_area_name and p_meeting_point_text are required to publish';
  end if;
  if not exists (select 1 from public.cities c where c.id = p_city_id and c.is_live) then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_city_id';
  end if;
  if not exists (select 1 from public.categories c where c.id = p_category_id and c.is_live) then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_category_id';
  end if;

  select * into v_host from public.profiles h where h.id = p_host_id;
  if not found or v_host.deleted_at is not null then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  -- The host must be able to host this audience themselves: verified, active, 18+, with a
  -- gender that matches (a women_only plan needs a woman host, whoever the ambassador is).
  if not v_host.is_verified_host
     or v_host.status <> 'active'
     or not v_host.is_18_confirmed
     or v_host.gender is null then
    raise exception 'host_not_allowed' using errcode = '42501', detail = 'host';
  end if;
  if not private.audience_allows(p_audience, v_host.gender) then
    raise exception 'host_not_allowed' using errcode = '42501', detail = 'audience';
  end if;

  -- The same plan twice (same host, title and start) is a repeat of the same request. Two identical
  -- calls at the same moment (a double click, two uploads of one file) would both pass the check
  -- below, so they queue on a lock for that exact plan; the second then sees the first one's row.
  perform pg_advisory_xact_lock(hashtextextended(
    'create_plan_for_host|' || p_host_id::text || '|' || lower(v_title) || '|' || p_starts_at::text, 0));
  if exists (
    select 1 from public.plans p
    where p.host_id = p_host_id
      and p.starts_at = p_starts_at
      and lower(p.title) = lower(v_title)
      and p.status <> 'cancelled'
  ) then
    raise exception 'duplicate_plan' using errcode = '23505';
  end if;

  -- Counts against the caller's plan_create budget (ambassadors and admins: 200 a day).
  perform private.enforce_rate_limit('plan_create:' || v_caller.id::text, 200, interval '1 day');

  -- Triggers still apply to every writer: Women's circles stay women_only, multi-day plans need a
  -- verified host (this one is), the host's own membership row is added, counts are kept.
  insert into public.plans (
    host_id, category_id, city_id, title, description, starts_at, ends_at, area_name,
    capacity, cost_per_person_pkr, cost_note, audience, join_mode, skill_level, status
  ) values (
    p_host_id, p_category_id, p_city_id, v_title, v_description, p_starts_at, p_ends_at, v_area,
    p_capacity, p_cost_per_person_pkr, v_cost_note, p_audience, p_join_mode, p_skill_level,
    case when p_publish then 'published' else 'draft' end::public.plan_status
  )
  returning * into v_plan;

  if v_meeting is not null or v_maps is not null then
    insert into public.plan_private (plan_id, meeting_point_text, maps_url)
    values (v_plan.id, v_meeting, v_maps);
  end if;

  perform private.write_audit(v_caller.id, 'plan.create_on_behalf', 'plan', v_plan.id,
    jsonb_build_object('host_id', p_host_id, 'audience', p_audience, 'published', p_publish,
                       'via', 'create_plan_for_host'));

  -- The host learns about it: plan title and the ambassador's name are filled in by
  -- enqueue_notification itself, per recipient (it leaves the name out when hide_from_men hides it).
  perform private.enqueue_notification(p_host_id, 'plan_created_on_behalf',
    jsonb_build_object('plan_id', v_plan.id, 'actor_id', v_caller.id));

  select * into v_plan from public.plans p where p.id = v_plan.id;
  return v_plan;
end;
$$;

revoke all on function public.create_plan_for_host(uuid, uuid, uuid, text, timestamptz, public.plan_audience, integer, text, timestamptz, text, text, text, integer, text, public.join_mode, public.skill_level, boolean) from public, anon;
grant execute on function public.create_plan_for_host(uuid, uuid, uuid, text, timestamptz, public.plan_audience, integer, text, timestamptz, text, text, text, integer, text, public.join_mode, public.skill_level, boolean) to authenticated, service_role;

-- =============================================================================================
-- Host picker
-- =============================================================================================
-- Verified, active hosts an ambassador may create plans for, by first-name prefix, by phone (a list
-- of +923XXXXXXXXX values, at most 200) and/or by id (so the server can re-check the host an
-- ambassador picked). Only the last 4 digits of the phone come back, except that a lookup BY phone also
-- returns the number it matched (matched_phone, digits only): it is the number the caller typed, and it lets
-- one call for a whole file say which row belongs to which host.
--
-- hide_from_men: a host who hides from men has no first_name, last_initial or gender in the result
-- (name_hidden = true) unless the caller is a woman, the same rule the rest of the app applies. Such
-- a host is also left out of name searches, so a typed name cannot be confirmed by watching who
-- appears; she can still be found by her phone number or id.
--
-- Phone lookups are rate limited (host_lookup, one hit per number, 2000 a day) so the function cannot
-- be used to check long lists of numbers. It writes the counter, so it is not STABLE.
create function public.ambassador_find_hosts(
  p_query text default null,
  p_phones text[] default null,
  p_limit integer default 50,
  p_ids uuid[] default null
)
returns table (
  id uuid,
  first_name text,
  last_initial text,
  gender public.gender,
  city_id uuid,
  phone_last4 text,
  name_hidden boolean,
  matched_phone text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_query text := nullif(btrim(p_query), '');
  v_phones text[];
begin
  v_caller := private.require_ambassador();
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_limit must be 1..200';
  end if;
  if p_phones is not null then
    if cardinality(p_phones) > 200 then
      raise exception 'invalid_input' using errcode = '22023', detail = 'p_phones must have at most 200 entries';
    end if;
    select coalesce(array_agg(distinct regexp_replace(x, '[^0-9]', '', 'g')), '{}')
      into v_phones
      from unnest(p_phones) as x;
  end if;
  if p_ids is not null and cardinality(p_ids) > 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_ids must have at most 200 entries';
  end if;
  if v_query is not null and char_length(v_query) > 60 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_query';
  end if;

  -- One hit per distinct number: a dry run of a 200-row file costs at most 200, whatever the batching.
  for i in 1 .. coalesce(cardinality(v_phones), 0) loop
    perform private.enforce_rate_limit('host_lookup:' || v_caller.id::text, 2000, interval '1 day');
  end loop;

  return query
  select s.id,
         case when s.hidden then null else s.first_name end,
         case when s.hidden then null else s.last_initial end,
         case when s.hidden then null else s.gender end,
         s.city_id,
         s.last4,
         s.hidden,
         case when v_phones is not null then s.phone end
  from (
    select p.id, p.first_name, p.last_initial, p.gender, p.city_id, right(u.phone, 4) as last4, u.phone,
           (p.hide_from_men and v_caller.gender is distinct from 'female') as hidden
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.is_verified_host
      and p.status = 'active'
      and p.deleted_at is null
      and p.is_18_confirmed
      and p.gender is not null
      and (v_phones is null or u.phone = any (v_phones))
      and (p_ids is null or p.id = any (p_ids))
  ) s
  where v_query is null
     or (not s.hidden
         and (s.first_name ilike private.like_escape(v_query) || '%' escape '\'
              or (s.first_name || ' ' || coalesce(s.last_initial, '')) ilike private.like_escape(v_query) || '%' escape '\'))
  order by s.hidden,
           case when s.hidden then null else s.first_name end,
           case when s.hidden then null else s.last_initial end,
           s.id
  limit p_limit;
end;
$$;

revoke all on function public.ambassador_find_hosts(text, text[], integer, uuid[]) from public, anon;
grant execute on function public.ambassador_find_hosts(text, text[], integer, uuid[]) to authenticated, service_role;

-- =============================================================================================
-- Moderator search
-- =============================================================================================
-- Users by name, phone last 4 (a 4-digit query), id, role and status; or exactly the given ids
-- (used to label reports, verifications and the audit log). Moderators and admins.
create function public.admin_search_users(
  p_query text default null,
  p_role public.user_role default null,
  p_status public.account_status default null,
  p_ids uuid[] default null,
  p_limit integer default 50
)
returns table (
  id uuid,
  first_name text,
  last_initial text,
  gender public.gender,
  city_id uuid,
  role public.user_role,
  status public.account_status,
  is_verified_host boolean,
  phone_last4 text,
  deleted_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_query text := nullif(btrim(p_query), '');
begin
  perform private.require_moderator();
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_limit must be 1..200';
  end if;
  if p_ids is not null and cardinality(p_ids) > 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_ids must have at most 200 entries';
  end if;
  if v_query is not null and char_length(v_query) > 60 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_query';
  end if;

  return query
  select p.id, p.first_name, p.last_initial, p.gender, p.city_id, p.role, p.status,
         p.is_verified_host, right(u.phone, 4), p.deleted_at, p.created_at
  from public.profiles p
  left join auth.users u on u.id = p.id
  where (p_ids is null or p.id = any (p_ids))
    and (p_ids is not null or p.deleted_at is null)
    and (p_role is null or p.role = p_role)
    and (p_status is null or p.status = p_status)
    and (v_query is null
         or (v_query ~ '^[0-9]{4}$' and right(u.phone, 4) = v_query)
         or (v_query ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and p.id::text = lower(v_query))
         or (coalesce(p.first_name, '') || ' ' || coalesce(p.last_initial, '')) ilike '%' || private.like_escape(v_query) || '%' escape '\')
  order by p.created_at desc, p.id
  limit p_limit;
end;
$$;

-- Plans by title or id, status and city, with the host's name (moderators and admins). Plans of
-- every audience: a moderator must be able to find a women_only plan to review a report.
create function public.admin_search_plans(
  p_query text default null,
  p_status public.plan_status default null,
  p_city_id uuid default null,
  p_ids uuid[] default null,
  p_limit integer default 50
)
returns table (
  id uuid,
  title text,
  status public.plan_status,
  audience public.plan_audience,
  city_id uuid,
  category_id uuid,
  starts_at timestamptz,
  capacity integer,
  spots_taken integer,
  host_id uuid,
  host_first_name text,
  host_last_initial text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_query text := nullif(btrim(p_query), '');
begin
  perform private.require_moderator();
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_limit must be 1..200';
  end if;
  if p_ids is not null and cardinality(p_ids) > 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_ids must have at most 200 entries';
  end if;
  if v_query is not null and char_length(v_query) > 80 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_query';
  end if;

  return query
  select p.id, p.title, p.status, p.audience, p.city_id, p.category_id, p.starts_at, p.capacity,
         p.spots_taken, p.host_id, h.first_name, h.last_initial, p.created_at
  from public.plans p
  join public.profiles h on h.id = p.host_id
  where (p_ids is null or p.id = any (p_ids))
    and (p_status is null or p.status = p_status)
    and (p_city_id is null or p.city_id = p_city_id)
    and (v_query is null
         or (v_query ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and p.id::text = lower(v_query))
         or p.title ilike '%' || private.like_escape(v_query) || '%' escape '\')
  order by p.starts_at desc, p.id
  limit p_limit;
end;
$$;

revoke all on function public.admin_search_users(text, public.user_role, public.account_status, uuid[], integer) from public, anon;
revoke all on function public.admin_search_plans(text, public.plan_status, uuid, uuid[], integer) from public, anon;
grant execute on function public.admin_search_users(text, public.user_role, public.account_status, uuid[], integer) to authenticated, service_role;
grant execute on function public.admin_search_plans(text, public.plan_status, uuid, uuid[], integer) to authenticated, service_role;

-- =============================================================================================
-- Seed-weekend counts
-- =============================================================================================
-- Live (published or full, host still active) plans per city x category that start in
-- [p_from, p_to), whatever their audience. At most 14 days. Ambassadors, moderators, admins.
create function public.admin_weekend_plan_counts(p_from timestamptz, p_to timestamptz)
returns table (city_id uuid, category_id uuid, plans integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_staff();
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '14 days' then
    raise exception 'invalid_input' using errcode = '22023', detail = 'window must be 1 second to 14 days';
  end if;

  return query
  select p.city_id, p.category_id, count(*)::integer
  from public.plans p
  where p.status in ('published', 'full')
    and p.starts_at >= p_from
    and p.starts_at < p_to
    and private.is_active_user(p.host_id)
  group by p.city_id, p.category_id;
end;
$$;

revoke all on function public.admin_weekend_plan_counts(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_weekend_plan_counts(timestamptz, timestamptz) to authenticated, service_role;

-- =============================================================================================
-- Rate limit overrides
-- =============================================================================================
-- Changes app_settings.rate_limits ({ "<limit name>": <integer> }) by PATCH: each name in p_patch is
-- set to its value, or removed when the value is null; names not in the patch keep their value. The
-- merge happens here, under a lock on the settings row, so two admins saving at once cannot undo
-- each other (the web layer used to read, merge and write).
--
-- Only known limit names are accepted, each with its own sane maximum (a typo cannot switch a limit
-- off in practice). Admins only; the old value, the patch and the new value go to audit_log.
-- Values already stored (local and CI seeds raise every limit) are not re-checked: only the patch is.
create function public.patch_rate_limit_overrides(p_patch jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_old jsonb;
  v_new jsonb;
  v_entry record;
  v_max integer;
begin
  v_caller := private.require_active_caller();
  if v_caller.role <> 'admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object'
     or (select count(*) from jsonb_object_keys(p_patch)) not between 1 and 20 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_patch must be an object with 1 to 20 names';
  end if;
  for v_entry in select e.key, e.value from jsonb_each(p_patch) e loop
    v_max := case v_entry.key
      when 'plan_create' then 200
      when 'join' then 100
      when 'msg' then 60
      when 'report' then 50
      when 'family_link' then 100
      when 'verification' then 20
      when 'host_lookup' then 10000
      else null end;
    if v_max is null then
      raise exception 'invalid_input' using errcode = '22023', detail = 'p_patch: unknown limit ' || left(v_entry.key, 40);
    end if;
    if jsonb_typeof(v_entry.value) = 'null' then
      continue; -- remove the override
    end if;
    -- Separate checks: the integer cast must only run on a value that is already a short integer.
    if jsonb_typeof(v_entry.value) <> 'number' or v_entry.value::text !~ '^[0-9]{1,7}$' then
      raise exception 'invalid_input' using errcode = '22023', detail = 'p_patch.' || v_entry.key;
    end if;
    if (v_entry.value::text)::integer not between 1 and v_max then
      raise exception 'invalid_input' using errcode = '22023', detail = 'p_patch.' || v_entry.key || ' must be 1..' || v_max;
    end if;
  end loop;

  select s.rate_limits into v_old from public.app_settings s where s.id for update;
  v_new := coalesce(v_old, '{}'::jsonb);
  for v_entry in select e.key, e.value from jsonb_each(p_patch) e loop
    if jsonb_typeof(v_entry.value) = 'null' then
      v_new := v_new - v_entry.key;
    else
      v_new := v_new || jsonb_build_object(v_entry.key, v_entry.value);
    end if;
  end loop;
  update public.app_settings set rate_limits = v_new where id;

  perform private.write_audit(v_caller.id, 'settings.rate_limits', 'app_settings', null,
    jsonb_build_object('from', v_old, 'patch', p_patch, 'to', v_new));
  return v_new;
end;
$$;

revoke all on function public.patch_rate_limit_overrides(jsonb) from public, anon;
grant execute on function public.patch_rate_limit_overrides(jsonb) to authenticated, service_role;

-- =============================================================================================
-- Verification documents
-- =============================================================================================
-- A moderator opens the ID documents of one PENDING request. The audit row is written first, in the
-- same transaction that hands back the three storage paths, so no document is ever shown without a
-- trace of who opened it and when. The web layer signs the paths for five minutes, on this call only.
create function public.admin_view_verification(p_verification_id uuid)
returns table (front_path text, back_path text, selfie_path text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_row public.host_verifications;
begin
  v_caller := private.require_moderator();
  if p_verification_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_verification_id';
  end if;
  select * into v_row from public.host_verifications v where v.id = p_verification_id;
  if not found then
    raise exception 'verification_not_found' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' or v_row.files_purged_at is not null
     or v_row.cnic_front_path is null or v_row.cnic_back_path is null or v_row.selfie_path is null then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;

  perform private.write_audit(v_caller.id, 'verification.view', 'host_verification', v_row.id,
    jsonb_build_object('applicant_id', v_row.user_id));

  return query select v_row.cnic_front_path, v_row.cnic_back_path, v_row.selfie_path;
end;
$$;

revoke all on function public.admin_view_verification(uuid) from public, anon;
grant execute on function public.admin_view_verification(uuid) to authenticated, service_role;
