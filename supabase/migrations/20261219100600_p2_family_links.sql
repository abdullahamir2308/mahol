-- Phase 2 schema v2 (W2.1), part 7: family share links (S15). Forward-only, additive (expand).
--
--  * create_family_link(plan_id): the host or an approved member of a published/full plan that
--    hasn't ended. Token = 32 random bytes, base64url without padding (43 characters), returned
--    once. Only its SHA-256 is stored (token_hash), so a database read can't open links.
--    Expires at the earlier of 7 days from now and 12 hours after the plan ends (ends_at, or
--    starts_at + 3 hours). 20 links per user per day.
--  * revoke_family_link(link_id): the creator.
--  * resolve_family_link(token): anyone, no sign-in. Safe fields only: plan title, status,
--    audience, times, city, area, venue (meeting point text), host first name + last initial,
--    approved members' first names. Nothing (no row) when the token is malformed, unknown,
--    expired or revoked; when the plan is a draft or cancelled; when the host or the creator is
--    no longer active; when the creator is no longer the host or an approved member (left,
--    removed, blocked, or no longer allowed by the audience). People with hide_from_men are
--    left out of the names (the viewer is anonymous), as on public plan cards.
--  * Expired and revoked links are deleted by a job (20261219100800_p2_jobs).

create table public.family_share_links (
  id uuid primary key default gen_random_uuid(),
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  plan_id uuid not null references public.plans (id) on delete cascade,
  created_by uuid not null references public.profiles (id) on delete cascade,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint family_share_links_expiry check (expires_at > created_at)
);

create index family_share_links_creator_idx on public.family_share_links (created_by, plan_id);
create index family_share_links_expiry_idx on public.family_share_links (expires_at);

create trigger family_share_links_set_updated_at before update on public.family_share_links
  for each row execute function private.set_updated_at();

alter table public.family_share_links enable row level security;
revoke all on public.family_share_links from anon, authenticated;
grant select on public.family_share_links to authenticated;

-- Creators list their own links (the hash is useless without the token).
create policy family_share_links_select_own on public.family_share_links
  for select to authenticated
  using ((select private.is_active_caller())
         and (created_by = (select auth.uid()) or private.is_plan_host(plan_id)));

create function public.create_family_link(p_plan_id uuid)
returns table (id uuid, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_caller public.profiles;
  v_plan public.plans;
  v_token text;
  v_expires timestamptz;
  v_id uuid;
begin
  v_caller := private.require_active_caller();
  if p_plan_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_plan_id is required';
  end if;

  select * into v_plan from public.plans p where p.id = p_plan_id;
  if not found or not (private.is_plan_host(p_plan_id) or private.is_approved_member(p_plan_id)) then
    raise exception 'plan_not_found' using errcode = 'P0002';
  end if;
  if v_plan.status not in ('published', 'full')
     or coalesce(v_plan.ends_at, v_plan.starts_at + interval '3 hours') <= now() then
    raise exception 'plan_not_joinable' using errcode = 'P0001';
  end if;

  perform private.enforce_rate_limit('family_link:' || v_caller.id::text, 20, interval '1 day');

  v_token := rtrim(translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/', '-_'), '=');
  v_expires := least(now() + interval '7 days',
                     coalesce(v_plan.ends_at, v_plan.starts_at + interval '3 hours') + interval '12 hours');

  insert into public.family_share_links (token_hash, plan_id, created_by, expires_at)
  values (extensions.digest(v_token, 'sha256'), p_plan_id, v_caller.id, v_expires)
  returning family_share_links.id into v_id;

  return query select v_id, v_token, v_expires;
end;
$$;

create function public.revoke_family_link(p_link_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_link_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_link_id is required';
  end if;
  update public.family_share_links l
     set revoked_at = coalesce(l.revoked_at, now())
   where l.id = p_link_id
     and (l.created_by = v_uid
          or exists (select 1 from public.plans p where p.id = l.plan_id and p.host_id = v_uid))
     and private.is_active_caller();
  if not found then
    raise exception 'link_not_found' using errcode = 'P0002';
  end if;
  return true;
end;
$$;

create function public.resolve_family_link(p_token text)
returns table (
  plan_title text,
  plan_status public.plan_status,
  audience public.plan_audience,
  starts_at timestamptz,
  ends_at timestamptz,
  city_name_en text,
  city_name_ur text,
  area_name text,
  venue text,
  host_first_name text,
  host_last_initial text,
  member_first_names text[],
  expires_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_link public.family_share_links;
  v_plan public.plans;
  v_creator public.profiles;
  v_host public.profiles;
begin
  -- Public on purpose (no sign-in). Malformed tokens never reach a lookup.
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    return;
  end if;

  select * into v_link from public.family_share_links l
  where l.token_hash = extensions.digest(p_token, 'sha256');
  if not found or v_link.revoked_at is not null or v_link.expires_at <= now() then
    return;
  end if;

  select * into v_plan from public.plans p where p.id = v_link.plan_id;
  select * into v_creator from public.profiles pr where pr.id = v_link.created_by;
  select * into v_host from public.profiles pr where pr.id = v_plan.host_id;
  if v_plan.status not in ('published', 'full', 'completed')
     or v_host.status <> 'active' or v_host.deleted_at is not null
     or v_creator.status <> 'active' or v_creator.deleted_at is not null then
    return;
  end if;
  -- The creator must still be the host or an approved member the audience allows.
  if v_creator.id <> v_host.id and not exists (
       select 1 from public.plan_members m
       where m.plan_id = v_plan.id and m.user_id = v_creator.id and m.status = 'approved'
         and private.audience_allows(v_plan.audience, v_creator.gender)
         and not private.is_blocked_between(v_creator.id, v_host.id)) then
    return;
  end if;

  return query
  select
    v_plan.title,
    v_plan.status,
    v_plan.audience,
    v_plan.starts_at,
    v_plan.ends_at,
    ci.name_en,
    ci.name_ur,
    v_plan.area_name,
    (select pp.meeting_point_text from public.plan_private pp where pp.plan_id = v_plan.id),
    case when v_host.hide_from_men then null else v_host.first_name end,
    case when v_host.hide_from_men then null else v_host.last_initial end,
    coalesce((
      select array_agg(pr.first_name order by pr.first_name)
      from public.plan_members m
      join public.profiles pr on pr.id = m.user_id
      where m.plan_id = v_plan.id
        and m.role = 'member'
        and m.status = 'approved'
        and pr.status = 'active' and pr.deleted_at is null
        and pr.first_name is not null
        and not pr.hide_from_men
        and private.audience_allows(v_plan.audience, pr.gender)
        and not private.is_blocked_between(m.user_id, v_creator.id)
        and not private.is_blocked_between(m.user_id, v_host.id)), '{}'::text[]),
    v_link.expires_at
  from public.cities ci
  where ci.id = v_plan.city_id;
end;
$$;

revoke all on function public.create_family_link(uuid) from public, anon;
revoke all on function public.revoke_family_link(uuid) from public, anon;
revoke all on function public.resolve_family_link(text) from public;
grant execute on function public.create_family_link(uuid) to authenticated, service_role;
grant execute on function public.revoke_family_link(uuid) to authenticated, service_role;
grant execute on function public.resolve_family_link(text) to anon, authenticated, service_role;
