-- Phase 2 schema v2 (W2.1), part 1: extensions, enums, role/block helpers, the Postgres rate
-- limiter, audit_log, blocks and profiles.notification_prefs. Forward-only, additive (expand).
--
--  * pg_cron (scheduled jobs) and pg_net (async HTTP from the database: notification dispatch,
--    Storage API deletes). Vault is already installed by Supabase.
--  * private.is_moderator(): active moderator or admin.
--  * public.blocks + private.is_blocked_between(a, b) / private.blocked_user_ids(): blocks are
--    symmetric in visibility (docs/00-overview.md §3.5). Inserted only through block_user().
--  * private.check_rate_limit(key, limit, window): fixed-window counter (one row per key and
--    window, incremented atomically with INSERT ... ON CONFLICT). private.enforce_rate_limit raises
--    `rate_limited` (SQLSTATE PT429, so PostgREST answers HTTP 429). public.check_rate_limit is the
--    service-role-only entry point for the web layer (OTP per phone/IP, W2.5).
--  * public.audit_log: append-only record of admin and moderation actions (§3.5).
--  * profiles.notification_prefs: {chat, reminders, requests, social} booleans; a missing key = on.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
-- Note: Supabase's pg_net event trigger grants the API roles USAGE on `net` and EXECUTE on
-- http_*, and net's tables are granted to PUBLIC. Those objects belong to supabase_admin, so a
-- migration (role postgres) cannot revoke them. The control is that `net` is not an exposed API
-- schema (config api.schemas = public, graphql_public; PostgREST answers PGRST106), and no
-- API-callable function or view in public touches net (pgTAP 197). Only postgres-owned definer
-- functions in private call pg_net.

-- =============================================================================================
-- Enums (expand-only)
-- =============================================================================================
create type public.message_kind as enum ('user', 'system');
create type public.notification_delivery_status as enum ('pending', 'sent', 'failed', 'skipped', 'dead');
create type public.push_kind as enum ('webpush', 'expo');
create type public.report_target as enum ('user', 'plan', 'message');
create type public.report_status as enum ('open', 'actioned', 'dismissed');
create type public.verification_status as enum ('pending', 'approved', 'rejected');
create type public.crew_role as enum ('owner', 'member');

-- =============================================================================================
-- Roles
-- =============================================================================================
create function private.is_moderator()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.role in ('moderator', 'admin') and p.status = 'active' and p.deleted_at is null
       from public.profiles p
      where p.id = (select auth.uid())),
    false);
$$;

revoke all on function private.is_moderator() from public, anon;
grant execute on function private.is_moderator() to authenticated, service_role;

-- =============================================================================================
-- Blocks
-- =============================================================================================
create table public.blocks (
  id uuid primary key default gen_random_uuid(),
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint blocks_pair_key unique (blocker_id, blocked_id),
  constraint blocks_not_self check (blocker_id <> blocked_id)
);

create index blocks_blocked_id_idx on public.blocks (blocked_id, blocker_id);

create trigger blocks_set_updated_at before update on public.blocks
  for each row execute function private.set_updated_at();

-- True when either user blocked the other. False when either id is null.
create function private.is_blocked_between(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(exists (
    select 1 from public.blocks b
    where (b.blocker_id = p_a and b.blocked_id = p_b)
       or (b.blocker_id = p_b and b.blocked_id = p_a)
  ), false);
$$;

-- Everyone the signed-in user blocked or was blocked by. Policies call it as an initplan
-- (`col <> all ((select private.blocked_user_ids())::uuid[])`) so it runs once per query.
create function private.blocked_user_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(x.id), '{}'::uuid[])
  from (
    select b.blocked_id as id from public.blocks b where b.blocker_id = (select auth.uid())
    union
    select b.blocker_id from public.blocks b where b.blocked_id = (select auth.uid())
  ) x;
$$;

revoke all on function private.is_blocked_between(uuid, uuid) from public, anon;
revoke all on function private.blocked_user_ids() from public, anon;
grant execute on function private.is_blocked_between(uuid, uuid) to authenticated, service_role;
grant execute on function private.blocked_user_ids() to authenticated, service_role;

alter table public.blocks enable row level security;
revoke all on public.blocks from anon, authenticated;
-- Inserts go through public.block_user() (it also ends shared memberships); unblocking is a delete.
grant select, delete on public.blocks to authenticated;

-- Only the blocker sees the row: the blocked person is never told.
create policy blocks_select_own_or_moderator on public.blocks
  for select to authenticated
  using (
    (select private.is_active_caller())
    and (blocker_id = (select auth.uid()) or (select private.is_moderator()))
  );

create policy blocks_delete_own on public.blocks
  for delete to authenticated
  using (blocker_id = (select auth.uid()));

-- =============================================================================================
-- Rate limiter (fixed window)
-- =============================================================================================
create table private.rate_limits (
  key text not null check (char_length(key) between 1 and 200),
  window_start timestamptz not null,
  hits integer not null default 0 check (hits >= 0),
  primary key (key, window_start)
);

alter table private.rate_limits enable row level security;
revoke all on private.rate_limits from public, anon, authenticated;

-- Counts one hit for p_key in the current window and returns true while the count is within
-- p_limit. Windows are aligned to 2000-01-01 UTC (a 1-day window resets at 00:00 UTC). A hit made
-- inside a transaction that later fails is rolled back with it.
create function private.check_rate_limit(p_key text, p_limit integer, p_window interval)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start timestamptz;
  v_hits integer;
begin
  if p_key is null or char_length(p_key) not between 1 and 200
     or p_limit is null or p_limit < 1
     or p_window is null or p_window < interval '1 second' or p_window > interval '7 days' then
    raise exception 'invalid_input' using errcode = '22023', detail = 'rate limit arguments';
  end if;

  v_start := date_bin(p_window, now(), timestamptz '2000-01-01 00:00:00+00');
  insert into private.rate_limits as r (key, window_start, hits)
  values (p_key, v_start, 1)
  on conflict (key, window_start) do update set hits = r.hits + 1
  returning r.hits into v_hits;

  return v_hits <= p_limit;
end;
$$;

-- Admin-tunable overrides, keyed by the limit name (the key prefix before ':', e.g. plan_create,
-- join, msg, report, family_link, verification). '{}' = the defaults in code. An override applies
-- to everyone using that limit. Changes are audited (app_settings audit trigger, p2_safety).
-- seed.sql raises them for local/CI only, where e2e reuses a handful of seeded users.
alter table public.app_settings
  add column rate_limits jsonb not null default '{}'::jsonb
  constraint app_settings_rate_limits_shape check (jsonb_typeof(rate_limits) = 'object');

comment on column public.app_settings.rate_limits is
  'Rate limit overrides: { "<limit name>": <positive integer> }. Missing = default. Names: plan_create, join, msg, report, family_link, verification.';

-- The effective limit for a name: a positive integer override (capped at 1,000,000), else p_default.
create function private.rate_limit_for(p_name text, p_default integer)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select case when jsonb_typeof(s.rate_limits -> p_name) = 'number'
                       and (s.rate_limits ->> p_name)::numeric >= 1
                  then least((s.rate_limits ->> p_name)::numeric, 1000000)::integer end
       from public.app_settings s
      where s.id),
    p_default);
$$;

revoke all on function private.rate_limit_for(text, integer) from public, anon, authenticated;

create function private.enforce_rate_limit(p_key text, p_limit integer, p_window interval)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.check_rate_limit(p_key, private.rate_limit_for(split_part(p_key, ':', 1), p_limit), p_window) then
    raise exception 'rate_limited' using errcode = 'PT429',
      detail = split_part(p_key, ':', 1);
  end if;
end;
$$;

revoke all on function private.check_rate_limit(text, integer, interval) from public, anon, authenticated;
revoke all on function private.enforce_rate_limit(text, integer, interval) from public, anon;
-- Guard triggers run as the API caller (they rely on private.is_api_role()), so authenticated
-- needs EXECUTE. private is not exposed through the Data API, so this is not callable directly.
grant execute on function private.enforce_rate_limit(text, integer, interval) to authenticated, service_role;

-- Server-side limiter for the web layer (W2.5: OTP requests per phone and per IP). Service role
-- only: anon/authenticated could otherwise burn other people's budgets. Keys are namespaced
-- under "ext:" so they can never collide with the database's own limits.
create function public.check_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns table (allowed boolean, hits integer, reset_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_window interval;
  v_key text;
  v_allowed boolean;
  v_start timestamptz;
begin
  if p_key is null or char_length(p_key) not between 1 and 190 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_key must be 1..190 characters';
  end if;
  if p_window_seconds is null or p_window_seconds not between 1 and 604800 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_window_seconds must be 1..604800';
  end if;
  if p_limit is null or p_limit < 1 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_limit must be at least 1';
  end if;

  v_window := make_interval(secs => p_window_seconds);
  v_key := 'ext:' || p_key;
  v_allowed := private.check_rate_limit(v_key, p_limit, v_window);
  v_start := date_bin(v_window, now(), timestamptz '2000-01-01 00:00:00+00');

  return query
  select v_allowed, r.hits, v_start + v_window
  from private.rate_limits r
  where r.key = v_key and r.window_start = v_start;
end;
$$;

revoke all on function public.check_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, integer, integer) to service_role;

comment on function public.check_rate_limit(text, integer, integer) is
  'Service role only. Counts one hit for key in a fixed window; allowed = hits <= limit.';

-- =============================================================================================
-- audit_log
-- =============================================================================================
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null check (action ~ '^[a-z][a-z0-9_.]{2,63}$'),
  target_type text not null check (target_type ~ '^[a-z][a-z0-9_]{1,39}$'),
  target_id uuid,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object' and octet_length(metadata::text) <= 8192),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index audit_log_created_at_idx on public.audit_log (created_at desc, id desc);
create index audit_log_target_idx on public.audit_log (target_type, target_id, created_at desc);
create index audit_log_actor_idx on public.audit_log (actor_id, created_at desc);

create trigger audit_log_set_updated_at before update on public.audit_log
  for each row execute function private.set_updated_at();

-- Append-only. The one allowed change is the FK nulling actor_id when an account is deleted.
create function private.audit_log_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and new.actor_id is null
     and (new.id, new.action, new.target_type, new.target_id, new.metadata, new.created_at)
         is not distinct from (old.id, old.action, old.target_type, old.target_id, old.metadata, old.created_at) then
    return new;
  end if;
  raise exception 'audit_log_append_only' using errcode = '42501';
end;
$$;

create trigger audit_log_append_only before update or delete on public.audit_log
  for each row execute function private.audit_log_append_only();

create function private.write_audit(
  p_actor_id uuid,
  p_action text,
  p_target_type text,
  p_target_id uuid,
  p_metadata jsonb default '{}'::jsonb
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_log (actor_id, action, target_type, target_id, metadata)
  values (p_actor_id, p_action, p_target_type, p_target_id, coalesce(p_metadata, '{}'::jsonb))
  returning id;
$$;

revoke all on function private.write_audit(uuid, text, text, uuid, jsonb) from public, anon, authenticated;

alter table public.audit_log enable row level security;
revoke all on public.audit_log from anon, authenticated;
grant select on public.audit_log to authenticated;

create policy audit_log_select_moderator on public.audit_log
  for select to authenticated
  using ((select private.is_moderator()));

-- =============================================================================================
-- profiles.notification_prefs (constraint validated in 20261219100900)
-- =============================================================================================
alter table public.profiles
  add column notification_prefs jsonb not null default '{}'::jsonb;

alter table public.profiles
  add constraint profiles_notification_prefs_shape check (
    jsonb_typeof(notification_prefs) = 'object'
    and (notification_prefs - array['chat', 'reminders', 'requests', 'social']) = '{}'::jsonb
    and not jsonb_path_exists(notification_prefs, '$.* ? (@.type() != "boolean")')
  ) not valid;

comment on column public.profiles.notification_prefs is
  'Notification switches {chat, reminders, requests, social}: booleans; a missing key means on.';
