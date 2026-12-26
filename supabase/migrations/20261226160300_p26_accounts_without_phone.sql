-- Phase 2.6, R2: the functions that assumed every account has a phone, and the first admin. Forward-only.
-- contract: ambassador_find_hosts and admin_search_users are dropped and re-created in one transaction, because Postgres can't add columns to a function's result in place. Every existing argument and column keeps its name, type and meaning, so the deployed web app keeps working.
set local lock_timeout = '3s';

-- =============================================================================================
-- 1. Host picker: also by e-mail address
-- =============================================================================================
-- As in 20261220100000, plus p_emails (exact addresses, at most 200, counted in the same host_lookup limit),
-- email_hint (partly hidden) and matched_email: like matched_phone, the address the caller typed.
drop function public.ambassador_find_hosts(text, text[], integer, uuid[]);

create function public.ambassador_find_hosts(
  p_query text default null,
  p_phones text[] default null,
  p_limit integer default 50,
  p_ids uuid[] default null,
  p_emails text[] default null
)
returns table (
  id uuid,
  first_name text,
  last_initial text,
  gender public.gender,
  city_id uuid,
  phone_last4 text,
  name_hidden boolean,
  matched_phone text,
  email_hint text,
  matched_email text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_query text := nullif(btrim(p_query), '');
  v_phones text[];
  v_emails text[];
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
  if p_emails is not null then
    if cardinality(p_emails) > 200 then
      raise exception 'invalid_input' using errcode = '22023', detail = 'p_emails must have at most 200 entries';
    end if;
    select coalesce(array_agg(distinct lower(btrim(x))) filter (where private.email_normalised(x) is not null), '{}')
      into v_emails
      from unnest(p_emails) as x;
  end if;
  if p_ids is not null and cardinality(p_ids) > 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_ids must have at most 200 entries';
  end if;
  if v_query is not null and char_length(v_query) > 60 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_query';
  end if;

  -- One hit per distinct number or address: a dry run of a 200-row file costs at most 200, whatever the batching.
  for i in 1 .. coalesce(cardinality(v_phones), 0) + coalesce(cardinality(v_emails), 0) loop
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
         case when s.phone = any (v_phones) then s.phone end,
         private.email_hint(s.email),
         case when s.email = any (v_emails) then s.email end
  from (
    select p.id, p.first_name, p.last_initial, p.gender, p.city_id, right(nullif(u.phone, ''), 4) as last4, u.phone::text as phone,
           case when u.email_confirmed_at is not null then lower(nullif(u.email, ''))::text end as email,
           (p.hide_from_men and v_caller.gender is distinct from 'female') as hidden
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.is_verified_host
      and p.status = 'active'
      and p.deleted_at is null
      and p.is_18_confirmed
      and p.gender is not null
      and ((v_phones is null and v_emails is null) or u.phone = any (v_phones)
           or (u.email = any (v_emails) and u.email_confirmed_at is not null))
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

revoke all on function public.ambassador_find_hosts(text, text[], integer, uuid[], text[]) from public, anon;
grant execute on function public.ambassador_find_hosts(text, text[], integer, uuid[], text[]) to authenticated, service_role;

-- =============================================================================================
-- 2. Moderator search: also by e-mail address
-- =============================================================================================
-- As in 20261220100000, plus: a query that is an address finds the account that has it (any spelling of a
-- Gmail address); email_hint shows it partly hidden.
drop function public.admin_search_users(text, public.user_role, public.account_status, uuid[], integer);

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
  created_at timestamptz,
  email_hint text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_query text := nullif(btrim(p_query), '');
  v_email text := private.email_normalised(p_query);
begin
  perform private.require_moderator();
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_limit must be 1..200';
  end if;
  if p_ids is not null and cardinality(p_ids) > 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_ids must have at most 200 entries';
  end if;
  if v_query is not null and char_length(v_query) > (case when v_email is null then 60 else 254 end) then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_query';
  end if;

  return query
  select p.id, p.first_name, p.last_initial, p.gender, p.city_id, p.role, p.status,
         p.is_verified_host, right(nullif(u.phone, ''), 4), p.deleted_at, p.created_at,
         private.email_hint(lower(nullif(u.email, '')))
  from public.profiles p
  left join auth.users u on u.id = p.id
  where (p_ids is null or p.id = any (p_ids))
    and (p_ids is not null or p.deleted_at is null)
    and (p_role is null or p.role = p_role)
    and (p_status is null or p.status = p_status)
    and (v_query is null
         or (v_email is not null and private.email_normalised(u.email) = v_email)
         or (v_query ~ '^[0-9]{4}$' and right(u.phone, 4) = v_query)
         or (v_query ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' and p.id::text = lower(v_query))
         or (coalesce(p.first_name, '') || ' ' || coalesce(p.last_initial, '')) ilike '%' || private.like_escape(v_query) || '%' escape '\')
  order by p.created_at desc, p.id
  limit p_limit;
end;
$$;

revoke all on function public.admin_search_users(text, public.user_role, public.account_status, uuid[], integer) from public, anon;
grant execute on function public.admin_search_users(text, public.user_role, public.account_status, uuid[], integer) to authenticated, service_role;

-- =============================================================================================
-- 3. Data export: the address and the ways to sign in (the rest is unchanged)
-- =============================================================================================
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
      from public.legal_acceptances la where la.user_id = v_uid), '[]'::jsonb));
end;
$$;

-- =============================================================================================
-- 4. Audit: also the new values of the new settings (the rest is unchanged)
-- =============================================================================================
create or replace function private.audit_admin_row(p_table text, p_op text, p_old jsonb, p_new jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row jsonb := coalesce(p_new, p_old);
  v_changed jsonb;
  v_target uuid;
begin
  if v_uid is null or not private.is_moderator() then
    return;
  end if;
  -- A moderator's own profile, own plans and own meeting points are not admin actions.
  if (p_table = 'profiles' and v_row ->> 'id' = v_uid::text)
     or (p_table = 'plans' and v_row ->> 'host_id' = v_uid::text)
     or (p_table = 'plan_private' and exists (
           select 1 from public.plans p where p.id::text = v_row ->> 'plan_id' and p.host_id = v_uid)) then
    return;
  end if;

  if p_op = 'UPDATE' then
    select coalesce(jsonb_agg(n.key order by n.key), '[]'::jsonb) into v_changed
    from jsonb_each(p_new) n
    where n.key <> 'updated_at' and n.value is distinct from (p_old -> n.key);
    if jsonb_array_length(v_changed) = 0 then
      return;
    end if;
  end if;

  if (v_row ->> 'id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_target := (v_row ->> 'id')::uuid;
  end if;

  perform private.write_audit(v_uid, p_table || '.' || lower(p_op), p_table, v_target,
    jsonb_strip_nulls(jsonb_build_object(
      'changed', v_changed,
      'key', v_row ->> 'iso_code',
      'new', nullif(jsonb_strip_nulls(jsonb_build_object(
        'status', p_new -> 'status', 'role', p_new -> 'role',
        'is_verified_host', p_new -> 'is_verified_host', 'is_live', p_new -> 'is_live',
        'enabled', p_new -> 'enabled', 'public_signup', p_new -> 'public_signup',
        'is_active', p_new -> 'is_active',
        'signups_per_hour', p_new -> 'signups_per_hour',
        'email_signups_per_hour', p_new -> 'email_signups_per_hour',
        'signups_per_connection_per_hour', p_new -> 'signups_per_connection_per_hour',
        'hosts_need_checked_id', p_new -> 'hosts_need_checked_id')), '{}'::jsonb))));
end;
$$;

-- =============================================================================================
-- 5. First admin
-- =============================================================================================
-- For the SQL editor only (docs/runbooks/first-admin.md): no API role may run it. Makes the account with this
-- confirmed address an admin, when there is no admin at all, and leaves an audit row without the address.
create function private.make_first_admin(p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_profile public.profiles;
begin
  perform pg_advisory_xact_lock(hashtextextended('first_admin', 0));
  if exists (select 1 from public.profiles p where p.role = 'admin') then
    raise exception 'admin_exists' using errcode = 'P0001',
      detail = 'there is an admin already; an admin gives roles in the admin console';
  end if;
  select u.id into v_id from auth.users u
   where u.email = lower(btrim(p_email)) and not u.is_sso_user and u.email_confirmed_at is not null;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0002',
      detail = 'no account with this confirmed address: sign in to the app with it first';
  end if;
  select * into v_profile from public.profiles p where p.id = v_id for update;
  if not found or v_profile.status <> 'active' or v_profile.deleted_at is not null then
    raise exception 'account_inactive' using errcode = '42501';
  end if;
  if v_profile.gender is null or not v_profile.is_18_confirmed then
    raise exception 'profile_incomplete' using errcode = 'P0001', detail = 'finish the sign-up form in the app first';
  end if;
  update public.profiles set role = 'admin' where id = v_id;
  perform private.write_audit(null, 'user.first_admin', 'user', v_id, jsonb_build_object('from', v_profile.role, 'to', 'admin'));
  return 'done: this account is now an admin';
end;
$$;

revoke all on function private.make_first_admin(text) from public, anon, authenticated, service_role;
