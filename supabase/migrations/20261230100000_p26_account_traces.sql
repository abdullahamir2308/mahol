-- contract: admin_list_email_invites gets one more column (expires_at), so it is dropped and made again. Callers of
-- before read the columns by name and keep working.
-- Phase 2.6, review of the whole phase: no plain address stays behind after an account is deleted.
--  1. An invite goes with the account that used it, and after 90 days when nobody used it.
--  2. Auth's own log (auth.audit_log_entries holds addresses and phone numbers): a person's rows go with the
--     account, all others after 30 days.
--  3. The data export lists the person's invite.
--  4. The admin log says the new limits on codes, not only that they changed.
--
-- Coming back: while sign-up is by invite, someone who deleted the account needs a new invite, and the sign-in
-- page says so. Remembering "was invited" would mean keeping something about a person who asked us not to.
-- Bans don't depend on any of this: private.phone_blocks holds hashes, written before the account goes.
set local lock_timeout = '3s';

-- =============================================================================================
-- 1. Invites
-- =============================================================================================
-- Existing invites get the full 90 days from now.
alter table private.signup_email_invites add column expires_at timestamptz not null default now() + interval '90 days';
comment on column private.signup_email_invites.expires_at is
  'An invite nobody used is deleted then (mahol-invite-cleanup, daily). Inviting the address again starts the 90 days anew. Once used, it stays until the account is deleted.';

-- As in 20261226170000, plus: inviting the same mailbox again starts its period anew.
create or replace function private.add_email_invite(p_email text, p_invited_by uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := private.clean_email(p_email);
  v_key text := private.email_normalised(v_email);
begin
  if v_key is null then
    return 'invalid';
  end if;
  if private.email_is_disposable(v_email) then
    return 'not_accepted';
  end if;
  insert into private.signup_email_invites (email, email_key, invited_by)
  values (v_email, v_key, p_invited_by)
  on conflict (email_key) do nothing;
  if found then
    return 'added';
  end if;
  update private.signup_email_invites i set expires_at = default where i.email_key = v_key;
  return 'already_invited';
end;
$$;

-- The mailboxes an account has proved: its confirmed address and its Google addresses.
create function private.account_mailboxes(p_user_id uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(x.key), '{}') from (
    select private.email_normalised(u.email) as key from auth.users u
     where u.id = p_user_id and u.email_confirmed_at is not null
    union
    select private.email_normalised(d.identity_data ->> 'email') from auth.identities d
     where d.user_id = p_user_id and d.provider = 'google' and d.identity_data ->> 'email_verified' = 'true') x
   where x.key is not null;
$$;
revoke all on function private.account_mailboxes(uuid) from public, anon, authenticated;

-- Deletes what nobody used in time. Returns how many.
create function private.cleanup_invites(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from private.signup_email_invites i
   where i.expires_at <= p_now
     -- The domain first: it is cheap and leaves few.
     and not exists (select 1 from auth.users u
                      where u.email_confirmed_at is not null and not u.is_sso_user
                        and lower(split_part(u.email, '@', 2)) = any (private.mailbox_domains(split_part(i.email_key, '@', 2)))
                        and private.email_normalised(u.email) = i.email_key);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.cleanup_invites(timestamptz) from public, anon, authenticated;

-- As in 20261226170000, plus expires_at: NULL once somebody joined with it.
drop function public.admin_list_email_invites(text, integer, timestamptz, uuid);
create function public.admin_list_email_invites(
  p_email text default null,
  p_limit integer default 50,
  p_before timestamptz default null,
  p_before_id uuid default null
)
returns table (id uuid, email_hint text, invited_by uuid, created_at timestamptz, joined boolean, expires_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_key text := private.email_normalised(private.clean_email(p_email));
begin
  perform private.require_admin();
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_limit must be 1..200';
  end if;
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_before and p_before_id go together';
  end if;
  if p_email is not null and v_key is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_email must be an e-mail address';
  end if;
  return query
  with page as materialized (
    select i.* from private.signup_email_invites i
     where (p_email is null or i.email_key = v_key)
       and (p_before is null or (i.created_at, i.id) < (p_before, p_before_id))
     order by i.created_at desc, i.id desc
     limit p_limit
  ), accounts as materialized (
    select private.email_normalised(u.email) as key from auth.users u
     where not u.is_sso_user and u.email_confirmed_at is not null
       and lower(split_part(u.email, '@', 2)) in (
         select d from page g cross join lateral unnest(private.mailbox_domains(split_part(g.email_key, '@', 2))) d)
  )
  select g.id, private.email_hint(g.email), g.invited_by, g.created_at, j.joined,
         case when not j.joined then g.expires_at end
    from page g
   cross join lateral (select g.email_key in (select a.key from accounts a where a.key is not null) as joined) j
   order by g.created_at desc, g.id desc;
end;
$$;
revoke all on function public.admin_list_email_invites(text, integer, timestamptz, uuid) from public, anon;
grant execute on function public.admin_list_email_invites(text, integer, timestamptz, uuid) to authenticated, service_role;

-- =============================================================================================
-- 2. Auth's own log
-- =============================================================================================
-- Older than 30 days, or about an account that is gone (deleted before this migration, or logged after the
-- deletion). The owner of the table is Auth's role; ours may delete from it. If that ever changes, the job
-- fails and the health job reports it (docs/runbooks/oncall.md).
create function private.cleanup_auth_log(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from auth.audit_log_entries e
   where e.created_at is null or e.created_at < p_now - interval '30 days'
      or exists (
        select 1 from unnest(array[e.payload ->> 'actor_id', e.payload -> 'traits' ->> 'user_id']) x
         where x ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
           -- Auth's name for our own server.
           and x <> '00000000-0000-0000-0000-000000000000'
           and not exists (select 1 from auth.users u where u.id = x::uuid));
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function private.cleanup_auth_log(timestamptz) from public, anon, authenticated;

-- =============================================================================================
-- 3. When an account goes, by any route (the app, an admin, the replay after a restore)
-- =============================================================================================
-- Before the delete, while the identities are still there. Only proved addresses: an unconfirmed account that
-- is cleaned up may hold somebody else's address, and that person's invite must stay.
create function private.forget_account_traces()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.signup_email_invites i where i.email_key = any (private.account_mailboxes(old.id));
  if old.phone <> '' and old.phone_confirmed_at is not null then
    delete from public.signup_invites i where i.phone = '+' || ltrim(old.phone, '+');
  end if;
  -- Auth writes its "user_deleted" row, with the address, before it deletes: it is included.
  begin
    delete from auth.audit_log_entries e
     where e.payload ->> 'actor_id' = old.id::text or e.payload -> 'traits' ->> 'user_id' = old.id::text;
  exception when insufficient_privilege or undefined_table then
    -- Never keep an account because of this. The daily job fails too then, and that is reported.
    raise warning 'auth_log_not_cleaned: no permission to delete from auth.audit_log_entries';
  end;
  return old;
end;
$$;
revoke all on function private.forget_account_traces() from public, anon, authenticated;

create trigger auth_users_forget_traces before delete on auth.users
  for each row execute function private.forget_account_traces();

select cron.schedule('mahol-invite-cleanup', '41 1 * * *', 'select private.cleanup_invites()');
select cron.schedule('mahol-auth-log-cleanup', '43 1 * * *', 'select private.cleanup_auth_log()');

-- =============================================================================================
-- 4. Data export: plus the invites (the rest is unchanged, from 20261228100200)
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
      from public.legal_acceptances la where la.user_id = v_uid), '[]'::jsonb),
    'city_request', (
      select jsonb_build_object('name', cr.name, 'nearest_city', c.slug,
                                'created_at', cr.created_at, 'updated_at', cr.updated_at)
      from public.city_requests cr left join public.cities c on c.id = cr.nearest_city_id
      where cr.user_id = v_uid),
    -- The invite this person joined with (or another one for the same mailbox or number).
    'invites', coalesce((
      select jsonb_agg(jsonb_build_object('kind', x.kind, 'value', x.value, 'created_at', x.created_at) order by x.created_at, x.value)
      from (
        select 'email' as kind, i.email as value, i.created_at from private.signup_email_invites i
         where i.email_key = any (private.account_mailboxes(v_uid))
        union all
        select 'phone', n.phone, n.created_at from public.signup_invites n
          join auth.users u on u.id = v_uid and u.phone <> '' and n.phone = '+' || ltrim(u.phone, '+')) x), '[]'::jsonb));
end;
$$;

-- =============================================================================================
-- 5. The admin log: plus the limits on text messages and on codes by e-mail (from 20261228100000)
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
      -- Which country, city, category or filter word.
      'key', coalesce(v_row ->> 'iso_code', v_row ->> 'slug', v_row ->> 'term'),
      'new', nullif(jsonb_strip_nulls(jsonb_build_object(
        'status', p_new -> 'status', 'role', p_new -> 'role',
        'is_verified_host', p_new -> 'is_verified_host', 'is_live', p_new -> 'is_live', 'is_focus', p_new -> 'is_focus',
        'enabled', p_new -> 'enabled', 'public_signup', p_new -> 'public_signup',
        'is_active', p_new -> 'is_active',
        'signups_per_hour', p_new -> 'signups_per_hour',
        'email_signups_per_hour', p_new -> 'email_signups_per_hour',
        'signups_per_connection_per_hour', p_new -> 'signups_per_connection_per_hour',
        'sms_sends_per_hour', p_new -> 'sms_sends_per_hour',
        'email_sends_per_day', p_new -> 'email_sends_per_day',
        'email_sends_kept_for_members', p_new -> 'email_sends_kept_for_members',
        'email_sends_per_month', p_new -> 'email_sends_per_month',
        'hosts_need_checked_id', p_new -> 'hosts_need_checked_id')), '{}'::jsonb))));
end;
$$;
