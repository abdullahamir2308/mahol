-- Phase 2.6, R7: "My city isn't listed" (docs/phases/phase-2.6.md, R7 point 3). Additive.
--
-- The person types a name, picks the nearest listed city and goes on: sign-up never waits for this. One row per
-- person (a second request replaces the first), only admins read it. It is free text by users: short, no markup,
-- no phone numbers, never in a log or an audit row. It goes with the account and is part of the data export.
set local lock_timeout = '3s';

-- Same name, however it is typed: lower case, letters and digits only, Urdu letters in one form.
create function private.city_name_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
    translate(lower(normalize(coalesce(p_name, ''), nfkc)), 'يىكةهھأإآ', 'ییکہہہااا'),
    '[[:space:][:punct:]ـ،۔ًٌٍَُِّْٰ]', '', 'g');
$$;

create table public.city_requests (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  name text not null check (
    char_length(name) between 2 and 60
    and name = btrim(name)
    and name !~ '[[:cntrl:]<>@#$%^&*_=+|\\:;"!?{}~`]'
    -- Village names have numbers ("Chak 47 GB"); a phone number doesn't belong here.
    and name !~ '([0-9۰-۹٠-٩][^0-9۰-۹٠-٩]*){6}'
    and private.city_name_key(name) <> ''),
  name_key text not null generated always as (private.city_name_key(name)) stored,
  nearest_city_id uuid references public.cities (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.city_requests is
  'Cities people miss in the list. One per person, admins only, deleted with the account.';

create index city_requests_name_key_idx on public.city_requests (name_key);
create index city_requests_nearest_city_id_idx on public.city_requests (nearest_city_id);
create trigger city_requests_set_updated_at before update on public.city_requests
  for each row execute function private.set_updated_at();

alter table public.city_requests enable row level security;
revoke all on public.city_requests from anon, authenticated;
grant select on public.city_requests to authenticated;
create policy city_requests_select_admin on public.city_requests
  for select to authenticated using ((select private.is_admin()));

-- The check constraint calls it for the writer of the row, which is always one of the functions below.
revoke all on function private.city_name_key(text) from public, anon, authenticated;

-- Saves (or replaces) the caller's own request. Works during sign-up: it needs an active account, not a finished one.
create function public.request_city(p_name text, p_nearest_city_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_name text := regexp_replace(btrim(normalize(coalesce(p_name, ''), nfc)), '\s+', ' ', 'g');
begin
  v_caller := private.require_active_caller();
  if not exists (select 1 from public.cities c where c.id = p_nearest_city_id and c.is_live) then
    raise exception 'invalid_input' using errcode = '22023', detail = 'city';
  end if;
  perform private.enforce_rate_limit('city_request:' || v_caller.id::text, 10, interval '1 day');
  begin
    insert into public.city_requests (user_id, name, nearest_city_id)
    values (v_caller.id, v_name, p_nearest_city_id)
    on conflict (user_id) do update
      set name = excluded.name, nearest_city_id = excluded.nearest_city_id;
  exception when check_violation then
    raise exception 'invalid_input' using errcode = '22023', detail = 'name';
  end;
end;
$$;

-- For admins: one row per name, most wanted first.
create function public.admin_list_city_requests(p_limit integer default 100)
returns table (
  name_key text,
  name text,
  people integer,
  nearest_city_id uuid,
  last_requested_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform private.require_admin();
  return query
  select r.name_key,
         -- The spelling and the nearest city most people chose.
         mode() within group (order by r.name),
         count(*)::integer,
         mode() within group (order by r.nearest_city_id),
         max(r.updated_at)
  from public.city_requests r
  group by r.name_key
  order by count(*) desc, max(r.updated_at) desc
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

-- Removes the requests for one name (it was spam, or it is on the list under another name).
create function public.admin_dismiss_city_requests(p_name_key text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.profiles;
  v_count integer;
begin
  v_admin := private.require_admin();
  delete from public.city_requests r where r.name_key = p_name_key;
  get diagnostics v_count = row_count;
  if v_count > 0 then
    -- The count only: the name is something a user typed.
    perform private.write_audit(v_admin.id, 'city_requests.dismiss', 'city_requests', null,
      jsonb_build_object('people', v_count));
  end if;
  return v_count;
end;
$$;

-- Adds an open city and closes the requests it answers. People keep the nearest city they chose; the new one is in
-- the picker from now on.
create function public.admin_add_city(
  p_name_en text,
  p_name_ur text,
  p_region text,
  p_aliases text[] default '{}',
  p_request_key text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin public.profiles;
  v_en text := regexp_replace(btrim(coalesce(p_name_en, '')), '\s+', ' ', 'g');
  v_ur text := regexp_replace(btrim(coalesce(p_name_ur, '')), '\s+', ' ', 'g');
  v_slug text := btrim(regexp_replace(lower(v_en), '[^a-z0-9]+', '-', 'g'), '-');
  v_aliases text[] := array(select distinct btrim(a) from unnest(coalesce(p_aliases, '{}')) a where btrim(a) <> '');
  v_id uuid;
  v_requests integer := 0;
begin
  v_admin := private.require_admin();
  if v_slug = '' or char_length(v_slug) > 40 or char_length(v_en) > 80 or char_length(v_ur) not between 1 and 80
     or p_region is null or (v_en || v_ur || array_to_string(v_aliases, '')) ~ '[<>[:cntrl:]]' then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  begin
    insert into public.cities (slug, name_en, name_ur, region, aliases, is_live)
    values (v_slug, v_en, v_ur, p_region, v_aliases, true)
    returning id into v_id;
  exception
    when unique_violation then raise exception 'city_exists' using errcode = '23505';
    when check_violation then raise exception 'invalid_input' using errcode = '22023';
  end;
  if p_request_key is not null then
    delete from public.city_requests r where r.name_key = p_request_key;
    get diagnostics v_requests = row_count;
  end if;
  perform private.write_audit(v_admin.id, 'cities.insert', 'cities', v_id,
    jsonb_build_object('key', v_slug, 'people', v_requests));
  return v_id;
end;
$$;

revoke all on function public.request_city(text, uuid) from public, anon;
revoke all on function public.admin_list_city_requests(integer) from public, anon;
revoke all on function public.admin_dismiss_city_requests(text) from public, anon;
revoke all on function public.admin_add_city(text, text, text, text[], text) from public, anon;
grant execute on function public.request_city(text, uuid) to authenticated;
grant execute on function public.admin_list_city_requests(integer) to authenticated;
grant execute on function public.admin_dismiss_city_requests(text) to authenticated;
grant execute on function public.admin_add_city(text, text, text, text[], text) to authenticated;

-- An account is first marked as deleted (delete_my_account) and its row goes later: the request goes at once,
-- whichever way the mark is set.
create function private.profiles_forget_city_request()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.city_requests r where r.user_id = new.id;
  return null;
end;
$$;

revoke all on function private.profiles_forget_city_request() from public, anon, authenticated;

create trigger profiles_forget_city_request after update of deleted_at on public.profiles
  for each row when (new.deleted_at is not null and old.deleted_at is null)
  execute function private.profiles_forget_city_request();

-- Data export: plus the caller's city request (the rest is unchanged, from 20261226160300).
create or replace function public.export_my_data()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select * into v_profile from public.profiles p where p.id = v_uid;
  if not found or v_profile.deleted_at is not null then
    raise exception 'account_inactive' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'exported_at', now(),
    'profile', (
      select to_jsonb(p) - 'deleted_at' || jsonb_build_object(
        'phone', (select nullif(u.phone, '') from auth.users u where u.id = v_uid),
        'email', (select nullif(u.email, '') from auth.users u where u.id = v_uid),
        'sign_in_methods', coalesce((select jsonb_agg(jsonb_build_object(
                                              'provider', d.provider, 'email', d.email, 'created_at', d.created_at,
                                              'last_sign_in_at', d.last_sign_in_at) order by d.created_at, d.id)
                                       from auth.identities d where d.user_id = v_uid), '[]'::jsonb),
        'interests', coalesce((select jsonb_agg(i.slug order by i.slug)
                                 from public.user_interests ui
                                 join public.interests i on i.id = ui.interest_id
                                where ui.user_id = v_uid), '[]'::jsonb))
      from public.profiles p where p.id = v_uid),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
               'plan_id', m.plan_id, 'plan_title', p.title, 'plan_starts_at', p.starts_at,
               'role', m.role, 'status', m.status, 'requested_at', m.requested_at,
               'attended', m.attended, 'late_cancel', m.late_cancel, 'cancelled_at', m.cancelled_at,
               'cancel_reason', m.cancel_reason)
             order by m.requested_at, m.id)
      from public.plan_members m join public.plans p on p.id = m.plan_id
      where m.user_id = v_uid), '[]'::jsonb),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', msg.id, 'plan_id', msg.plan_id, 'body', msg.body,
               'created_at', msg.created_at, 'hidden', msg.hidden_at is not null)
             order by msg.created_at, msg.id)
      from public.messages msg
      where msg.sender_id = v_uid and msg.kind = 'user'), '[]'::jsonb),
    'ratings', coalesce((
      select jsonb_agg(jsonb_build_object(
               'plan_id', r.plan_id, 'score', r.score, 'comment', r.comment, 'created_at', r.created_at)
             order by r.created_at)
      from public.ratings r where r.rater_id = v_uid), '[]'::jsonb),
    'follows', jsonb_build_object(
      'following', coalesce((
        select jsonb_agg(jsonb_build_object('user_id', f.followee_id, 'created_at', f.created_at)
                         order by f.created_at)
        from public.follows f where f.follower_id = v_uid), '[]'::jsonb),
      'followers_count', (select count(*) from public.follows f where f.followee_id = v_uid)),
    'blocks', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', b.blocked_id, 'created_at', b.created_at)
                       order by b.created_at)
      from public.blocks b where b.blocker_id = v_uid), '[]'::jsonb),
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', rp.id, 'target_type', rp.target_type, 'target_id', rp.target_id,
               'reason', rp.reason, 'details', rp.details, 'status', rp.status,
               'created_at', rp.created_at)
             order by rp.created_at)
      from public.reports rp where rp.reporter_id = v_uid), '[]'::jsonb),
    'legal_acceptances', coalesce((
      select jsonb_agg(jsonb_build_object(
               'version', la.version, 'locale', la.locale, 'accepted_at', la.accepted_at)
             order by la.accepted_at)
      from public.legal_acceptances la where la.user_id = v_uid), '[]'::jsonb),
    'city_request', (
      select jsonb_build_object('name', cr.name, 'nearest_city', c.slug,
                                'created_at', cr.created_at, 'updated_at', cr.updated_at)
      from public.city_requests cr left join public.cities c on c.id = cr.nearest_city_id
      where cr.user_id = v_uid));
end;
$$;
