-- contract: replaces the storage policy host_verifications_select_own_or_moderator (moderators keep
-- object reads only for a request they opened through the audited admin_view_verification, for five
-- minutes). Everything else here is additive or a same-signature CREATE OR REPLACE.
--
-- Phase 2 security review fixes, database half (W2.8). Forward-only.
--
--  M2  storage: moderators can no longer list or sign any host-verifications object with their own
--      JWT (that skipped the audited admin_view_verification). admin_view_verification now records a
--      five-minute grant for (moderator, request); the storage policy lets that moderator read only
--      that request's three files while the grant lasts and the request is pending. The owner keeps
--      read access (the Storage API reads the row back after an upload). Transitional: once the web
--      signs with the service role (server side, after the RPC), a contract migration drops the
--      grant branch so the policy is owner-only.
--  L1  messages: messages from banned or suspended senders are hidden from members (realtime uses
--      the same policy). System messages (no sender) and deleted senders' anonymised rows stay.
--  L3  create_crew_from_plan: a creator who isn't a woman doesn't enrol members with hide_from_men
--      (so they get no crew_invite either).
--  L4  messages_notify: the 10-minute per-plan dedupe is a set-based pre-filter on the recipients
--      instead of up to 200 enqueue_notification calls that each bail out. Same result.
--  --  get_plan_rating_summary: comments are left out when the rater and the viewer, or the rater
--      and the plan host, are blocked either way. Count and average are unchanged.
--  M5  data rights: delete_my_account() and export_my_data() (caller only).
--  L7  staging: the seed's raised rate limits are reset once where they are still the seed value.
--
-- Future migrations (L2): add constraints NOT VALID then VALIDATE in a later migration; use CREATE
-- INDEX CONCURRENTLY (in its own migration, outside a transaction) for indexes on large tables.

-- =============================================================================================
-- M2. host-verifications storage reads: owner, or a moderator inside an audited view
-- =============================================================================================
-- One row per (moderator, request) opened through admin_view_verification. No API access at all.
create table private.verification_view_grants (
  moderator_id uuid not null references public.profiles (id) on delete cascade,
  verification_id uuid not null references public.host_verifications (id) on delete cascade,
  expires_at timestamptz not null,
  primary key (moderator_id, verification_id)
);
create index verification_view_grants_verification_idx on private.verification_view_grants (verification_id);

alter table private.verification_view_grants enable row level security;
revoke all on private.verification_view_grants from public, anon, authenticated;

-- True when the signed-in moderator opened, within the grant window, the PENDING request that this
-- object belongs to. Definer: grants and host_verifications are not readable by the caller here.
create function private.can_read_verification_object(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_moderator() and exists (
    select 1
    from private.verification_view_grants g
    join public.host_verifications v on v.id = g.verification_id
    where g.moderator_id = (select auth.uid())
      and g.expires_at > now()
      and v.status = 'pending' and v.files_purged_at is null
      and p_name in (v.cnic_front_path, v.cnic_back_path, v.selfie_path));
$$;

revoke all on function private.can_read_verification_object(text) from public, anon;
grant execute on function private.can_read_verification_object(text) to authenticated, service_role;

drop policy host_verifications_select_own_or_moderator on storage.objects;

create policy host_verifications_select_own_or_viewed on storage.objects
  for select to authenticated
  using (
    bucket_id = 'host-verifications'
    and (select private.is_active_caller())
    and (split_part(name, '/', 1) = (select auth.uid())::text
         or private.can_read_verification_object(name))
  );

-- Same contract as before (audit row first, then the paths), plus the five-minute grant above.
create or replace function public.admin_view_verification(p_verification_id uuid)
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

  delete from private.verification_view_grants g where g.expires_at < now() - interval '1 day';
  insert into private.verification_view_grants (moderator_id, verification_id, expires_at)
  values (v_caller.id, v_row.id, now() + interval '5 minutes')
  on conflict (moderator_id, verification_id) do update set expires_at = excluded.expires_at;

  return query select v_row.cnic_front_path, v_row.cnic_back_path, v_row.selfie_path;
end;
$$;

-- =============================================================================================
-- L1. Messages from banned or suspended senders are hidden
-- =============================================================================================
-- True for a banned or suspended account. A soft-deleted account is not "restricted": its messages
-- are anonymised by delete_my_account and stay in the thread. Definer: profiles is owner-only.
create function private.is_restricted_user(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.status in ('banned', 'suspended') from public.profiles p where p.id = p_user_id),
    false);
$$;

revoke all on function private.is_restricted_user(uuid) from public, anon;
grant execute on function private.is_restricted_user(uuid) to authenticated, service_role;

alter policy messages_select_members on public.messages
  using (
    (
      private.can_read_chat(plan_id)
      and hidden_at is null
      and (sender_id is null or sender_id <> all ((select private.blocked_user_ids())::uuid[]))
      and (sender_id is null or not private.is_restricted_user(sender_id))
      and (metadata ->> 'user_id' is null
           or (metadata ->> 'user_id')::uuid <> all ((select private.blocked_user_ids())::uuid[]))
    )
    or ((select private.is_moderator()) and private.message_under_review(id, flagged_at))
  );

-- =============================================================================================
-- L3. create_crew_from_plan honours hide_from_men
-- =============================================================================================
create or replace function public.create_crew_from_plan(p_plan_id uuid, p_name text default null)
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

  -- hide_from_men: a creator who isn't a woman doesn't enrol (or invite) those members. They can
  -- still join themselves later through "Play again" on the same plan.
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
    and (v_caller.gender = 'female' or not pr.hide_from_men)
    and not private.is_blocked_between(v_caller.id, m.user_id)
  order by m.requested_at, m.id
  on conflict (crew_id, user_id) do nothing;

  return v_crew;
end;
$$;

-- =============================================================================================
-- L4. messages_notify: dedupe as a set-based pre-filter
-- =============================================================================================
-- enqueue_notification still applies every rule (including this dedupe); the NOT EXISTS only skips
-- recipients it would turn away anyway, using notifications_throttle_idx.
create or replace function private.messages_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.plans;
  v_row record;
begin
  if new.kind <> 'user' or new.hidden_at is not null then
    return null;
  end if;
  select * into v_plan from public.plans p where p.id = new.plan_id;
  for v_row in
    select m.user_id from public.plan_members m
    where m.plan_id = new.plan_id and m.status = 'approved'
      and m.user_id is distinct from new.sender_id
      and not exists (
        select 1 from public.notifications n
        where n.user_id = m.user_id and n.type = 'chat_message'
          and n.payload ->> 'plan_id' = new.plan_id::text
          and n.created_at > now() - interval '10 minutes')
  loop
    perform private.enqueue_notification(v_row.user_id, 'chat_message',
      jsonb_strip_nulls(jsonb_build_object('plan_id', v_plan.id, 'plan_title', v_plan.title,
                                           'message_id', new.id, 'actor_id', new.sender_id)));
  end loop;
  return null;
end;
$$;

-- =============================================================================================
-- get_plan_rating_summary: no comments across a block
-- =============================================================================================
create or replace function public.get_plan_rating_summary(p_plan_id uuid)
returns table (ratings_count integer, average_score numeric, comments text[])
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_host_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_plan_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_plan_id is required';
  end if;
  if not (private.is_plan_host(p_plan_id) or private.is_moderator()) then
    raise exception 'plan_not_found' using errcode = 'P0002';
  end if;
  select p.host_id into v_host_id from public.plans p where p.id = p_plan_id;

  -- A comment is left out when the rater and the viewer, or the rater and the host, blocked each
  -- other (either way). Moderators who need everything read public.ratings directly.
  return query
  select count(*)::integer,
         round(avg(r.score), 2),
         coalesce(array_agg(r.comment order by r.created_at) filter (
           where r.comment is not null
             and not private.is_blocked_between(v_uid, r.rater_id)
             and not private.is_blocked_between(v_host_id, r.rater_id)), '{}'::text[])
  from public.ratings r
  where r.plan_id = p_plan_id;
end;
$$;

-- =============================================================================================
-- M5. Data rights: delete_my_account() and export_my_data()
-- =============================================================================================
-- Anonymised user messages: body becomes this marker and metadata {"anonymised": true}; the app
-- renders a localised "message deleted". API inserts always get metadata '{}', so the flag can only
-- come from here.
--
-- messages_before_update gains exactly one allowed change: user message -> anonymised. Still
-- invoker and still calling no private helper, because it also fires as supabase_auth_admin on the
-- auth.users delete cascade (sender_id -> NULL).
create or replace function private.messages_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.kind = 'user'
     and new.body = '[deleted]' and new.metadata = '{"anonymised": true}'::jsonb
     and (new.id, new.plan_id, new.kind, new.created_at) is not distinct from (old.id, old.plan_id, old.kind, old.created_at)
     and (new.sender_id is not distinct from old.sender_id or new.sender_id is null) then
    return new;
  end if;
  -- sender_id may only become NULL (the FK, when an account is deleted).
  if (new.id, new.plan_id, new.kind, new.body, new.metadata, new.created_at)
       is distinct from (old.id, old.plan_id, old.kind, old.body, old.metadata, old.created_at)
     or (new.sender_id is distinct from old.sender_id and new.sender_id is not null) then
    raise exception 'protected_column' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- delete_my_account: the caller's own account only. In one transaction:
--   1. lock the profile row (serialises concurrent calls).
--   2. leave every plan that hasn't ended through cancel_membership (waitlist promotion, member_left
--      message, host notice), then clear late_cancel on those rows: no reliability penalty.
--   3. cancel the caller's hosted plans that haven't started (members get plan_cancelled).
--   4. revoke the caller's family links and links on their plans; delete push subscriptions.
--   5. anonymise the caller's user messages (rows kept for thread integrity).
--   6. soft-delete the profile (deleted_at; bio and photo path cleared). Status is kept, so a ban
--      stays a ban. Every gate already treats deleted_at as inactive.
-- Idempotent: a second call (or a call after the auth user is gone) returns already_deleted = true
-- and changes nothing. The web server action then calls auth.admin.deleteUser(uid) with the service
-- role; that cascade removes the profile and the rest (messages keep sender_id = NULL).
create function public.delete_my_account()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles;
  v_now timestamptz := now();
  v_row record;
  v_left integer := 0;
  v_cancelled_plans integer := 0;
  v_links integer := 0;
  v_push integer := 0;
  v_messages integer := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  -- Serialises concurrent calls for the same account.
  select * into v_profile from public.profiles p where p.id = v_uid for update;
  if not found or v_profile.deleted_at is not null then
    return jsonb_build_object('already_deleted', true, 'deleted_at', v_profile.deleted_at);
  end if;

  -- Plans in id order, so two deletions sharing plans lock them in the same order.
  for v_row in
    select m.plan_id
    from public.plan_members m
    join public.plans p on p.id = m.plan_id
    where m.user_id = v_uid and m.role = 'member'
      and m.status in ('requested', 'approved', 'waitlisted')
      and p.status in ('published', 'full')
      and coalesce(p.ends_at, p.starts_at) > v_now
    order by m.plan_id
  loop
    perform public.cancel_membership(v_row.plan_id, 'account_deleted');
    v_left := v_left + 1;
  end loop;
  update public.plan_members m
     set late_cancel = false
   where m.user_id = v_uid and m.late_cancel and m.cancelled_at >= v_now;

  with cancelled as (
    update public.plans p
       set status = 'cancelled'
     where p.host_id = v_uid and p.status in ('draft', 'published', 'full') and p.starts_at > v_now
    returning 1)
  select count(*) into v_cancelled_plans from cancelled;

  with revoked as (
    update public.family_share_links l
       set revoked_at = v_now
     where l.revoked_at is null
       and (l.created_by = v_uid or exists (select 1 from public.plans p where p.id = l.plan_id and p.host_id = v_uid))
    returning 1)
  select count(*) into v_links from revoked;

  with removed as (
    delete from public.push_subscriptions s where s.user_id = v_uid returning 1)
  select count(*) into v_push from removed;

  with anonymised as (
    update public.messages msg
       set body = '[deleted]', metadata = '{"anonymised": true}'::jsonb
     where msg.sender_id = v_uid and msg.kind = 'user'
       and msg.metadata is distinct from '{"anonymised": true}'::jsonb
    returning 1)
  select count(*) into v_messages from anonymised;

  -- Last, so the notifications above still go out (enqueue_notification drops plans whose host is
  -- inactive).
  update public.profiles
     set deleted_at = v_now, bio = null, avatar_path = null
   where id = v_uid;

  return jsonb_build_object(
    'already_deleted', false,
    'deleted_at', v_now,
    'memberships_cancelled', v_left,
    'plans_cancelled', v_cancelled_plans,
    'family_links_revoked', v_links,
    'push_subscriptions_removed', v_push,
    'messages_anonymised', v_messages);
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- export_my_data: the caller's own data as one jsonb document. Only rows the caller wrote or owns:
-- reports they filed (never reports about them), blocks they made (never who blocked them), people
-- they follow (followers only as a count). Works for suspended or banned accounts too; not after
-- deletion.
create function public.export_my_data()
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
        'phone', (select u.phone from auth.users u where u.id = v_uid),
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
      from public.reports rp where rp.reporter_id = v_uid), '[]'::jsonb));
end;
$$;

revoke all on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;

-- =============================================================================================
-- L7. Staging: drop the seed's raised rate limits (one time)
-- =============================================================================================
-- seed.sql raises every limit for local/CI e2e; the first staging seed applied it too. Migrations
-- run before the seed on a fresh local/CI database (where this matches nothing), so only an
-- already-seeded database with exactly the seed value is reset to the defaults.
update public.app_settings
   set rate_limits = '{}'::jsonb
 where rate_limits = '{"plan_create": 100000, "join": 100000, "msg": 100000, "report": 100000, "family_link": 100000, "verification": 100000}'::jsonb;
