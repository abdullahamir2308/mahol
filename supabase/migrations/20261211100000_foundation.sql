-- Mahol schema v1 (Phase 1, W1.2): extensions, internal schema, enums and shared trigger helpers.
-- Forward-only. See docs/ops.md §10.3 for the expand/contract rules.

create extension if not exists postgis with schema extensions;

-- Internal helpers for RLS policies, triggers and RPCs. Not in the Data API's exposed schemas, so
-- nothing here is callable over PostgREST. Callers still need USAGE + EXECUTE for policy evaluation.
create schema if not exists private;
comment on schema private is 'Mahol internal helpers (RLS, triggers, RPC internals). Not exposed via the Data API.';
revoke all on schema private from public;
grant usage on schema private to anon, authenticated, service_role;
alter default privileges in schema private revoke execute on functions from public;

-- Enums (values from docs/00-overview.md §3.4). Adding values later is an expand-only change.
create type public.gender as enum ('male', 'female');
create type public.photo_visibility as enum ('everyone', 'members', 'women', 'nobody');
create type public.user_role as enum ('user', 'ambassador', 'moderator', 'admin');
create type public.account_status as enum ('active', 'suspended', 'banned');
-- 'mixed' exists for the later flagged option; plans_mixed_audience_disabled blocks it for now.
create type public.plan_audience as enum ('men_only', 'women_only', 'family', 'mixed');
create type public.join_mode as enum ('open', 'approval');
create type public.skill_level as enum ('any', 'beginner', 'intermediate', 'advanced');
create type public.plan_status as enum ('draft', 'published', 'full', 'cancelled', 'completed');
create type public.member_role as enum ('host', 'member');
create type public.member_status as enum ('requested', 'approved', 'declined', 'waitlisted', 'cancelled', 'removed');

-- updated_at maintenance for every table.
create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- True when the statement comes straight from a Data API role (not from a SECURITY DEFINER
-- function, migration, seed or service_role). Guard triggers use it to protect system columns.
create function private.is_api_role()
returns boolean
language sql
stable
set search_path = ''
as $$
  select current_user in ('anon', 'authenticated');
$$;

grant execute on function private.is_api_role() to anon, authenticated, service_role;
