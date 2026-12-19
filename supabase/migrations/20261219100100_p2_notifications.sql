-- Phase 2 schema v2 (W2.1), part 2: notifications and push subscriptions, built to the Wave 1
-- contract in docs/phases/phase-2-plan.md (W2.2's `notify` Edge Function consumes it).
--
--  * public.notifications: one row per in-app notification and push attempt. Owner selects own
--    rows and may update only read_at. Inserted only by private.enqueue_notification (definer).
--  * public.push_subscriptions: owner inserts, selects and deletes own rows.
--    public.register_push_subscription() / claim_push_subscription() upsert by endpoint (move a
--    browser to the signed-in account only when its keys match).
--  * private.enqueue_notification(user_id, type, payload): the only writer. Drops a notification
--    (returns NULL) when the recipient is inactive, may not see the plan in payload.plan_id
--    (audience, blocks, inactive host), or is blocked with payload.actor_id. chat_message and
--    plan_updated: at most one per plan per user per 10 minutes. Reminders, confirm_request and
--    rate_plan: once per plan per user.
--  * Dispatch: AFTER INSERT -> pg_net POST {"notification_id"} to Vault `notify_url` with header
--    x-notify-secret = Vault `notify_secret`; nothing happens if either is missing.
--  * private.sweep_notifications(now): re-posts pending/failed rows (deliver_after <= now,
--    attempts < 5, untouched for 2 minutes); at 5 attempts the row becomes `dead`; rows still
--    undelivered 24 hours after deliver_after become `dead` with last_error = 'expired'.
--    Scheduled every 5 minutes in 20261219100800_p2_jobs.

-- =============================================================================================
-- notifications
-- =============================================================================================
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  type text not null check (type in (
    'request_received', 'request_approved', 'request_declined', 'waitlist_promoted',
    'plan_cancelled', 'plan_updated', 'chat_message', 'reminder_24h', 'reminder_2h',
    'confirm_request', 'rate_plan', 'crew_invite', 'new_follower', 'verification_decided',
    'report_actioned')),
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 4096),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deliver_after timestamptz not null default now(),
  delivery_status public.notification_delivery_status not null default 'pending',
  attempts integer not null default 0 check (attempts >= 0),
  last_error text check (last_error is null or char_length(last_error) <= 1000),
  sent_at timestamptz
);

create index notifications_user_created_idx on public.notifications (user_id, created_at desc, id desc);
create index notifications_user_unread_idx on public.notifications (user_id) where read_at is null;
create index notifications_delivery_idx on public.notifications (deliver_after)
  where delivery_status in ('pending', 'failed');
-- Once per plan per user for scheduled and one-off plan notifications (backstop for the
-- exists-check in enqueue_notification).
create unique index notifications_once_per_plan_idx
  on public.notifications (user_id, type, (payload ->> 'plan_id'))
  where type in ('reminder_24h', 'reminder_2h', 'confirm_request', 'rate_plan');
-- Throttle lookups (chat_message / plan_updated per plan).
create index notifications_throttle_idx
  on public.notifications (user_id, type, (payload ->> 'plan_id'), created_at desc);

create trigger notifications_set_updated_at before update on public.notifications
  for each row execute function private.set_updated_at();

alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

create policy notifications_select_own on public.notifications
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy notifications_update_own on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- =============================================================================================
-- push_subscriptions
-- =============================================================================================
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind public.push_kind not null default 'webpush',
  endpoint text not null unique check (char_length(endpoint) between 1 and 2048),
  p256dh text check (p256dh is null or char_length(p256dh) between 1 and 256),
  auth text check (auth is null or char_length(auth) between 1 and 128),
  user_agent text check (user_agent is null or char_length(user_agent) <= 512),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  failed_count integer not null default 0 check (failed_count >= 0),
  constraint push_subscriptions_webpush_shape check (
    kind <> 'webpush' or (
      -- Only the browser vendors' push services (Chrome/Edge via FCM or WNS, Firefox, Safari), so
      -- the notify function can't be pointed at arbitrary URLs (SSRF / data exfiltration).
      endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com|([a-z0-9-]+\.)?push\.apple\.com)/'
      and p256dh is not null and auth is not null)),
  constraint push_subscriptions_expo_shape check (
    kind <> 'expo' or endpoint ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,200}\]$')
);

create index push_subscriptions_user_idx on public.push_subscriptions (user_id);

create trigger push_subscriptions_set_updated_at before update on public.push_subscriptions
  for each row execute function private.set_updated_at();

-- API writers: system columns start fresh; at most 20 subscriptions per account.
-- Invoker on purpose: private.is_api_role() must see the API role. The count runs under RLS,
-- which already limits it to the caller's own rows (= new.user_id, per the insert policy).
create function private.push_subscriptions_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.is_api_role() then
    new.failed_count := 0;
    new.created_at := now();
    new.last_seen_at := now();
  end if;
  if (select count(*) from public.push_subscriptions s where s.user_id = new.user_id) >= 20 then
    raise exception 'too_many_subscriptions' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger push_subscriptions_before_insert before insert on public.push_subscriptions
  for each row execute function private.push_subscriptions_before_insert();

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant select, insert, delete on public.push_subscriptions to authenticated;

create policy push_subscriptions_select_own on public.push_subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy push_subscriptions_insert_own on public.push_subscriptions
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_active_caller()));

create policy push_subscriptions_delete_own on public.push_subscriptions
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- Upsert by endpoint for the signed-in user. An endpoint already registered to another account
-- moves only when p256dh/auth match (the same browser subscription, e.g. after switching
-- accounts on a shared device); otherwise `endpoint_taken`.
create function public.register_push_subscription(
  p_kind public.push_kind,
  p_endpoint text,
  p_p256dh text default null,
  p_auth text default null,
  p_user_agent text default null
)
returns public.push_subscriptions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
  v_existing public.push_subscriptions;
  v_row public.push_subscriptions;
begin
  v_profile := private.require_active_caller();
  if p_kind is null or p_endpoint is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_kind and p_endpoint are required';
  end if;
  if p_user_agent is not null and char_length(p_user_agent) > 512 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_user_agent must be at most 512 characters';
  end if;

  select * into v_existing from public.push_subscriptions s where s.endpoint = p_endpoint for update;
  if found then
    if v_existing.user_id <> v_profile.id
       and (v_existing.p256dh is distinct from p_p256dh or v_existing.auth is distinct from p_auth) then
      raise exception 'endpoint_taken' using errcode = '42501';
    end if;
    update public.push_subscriptions
       set user_id = v_profile.id, kind = p_kind, p256dh = p_p256dh, auth = p_auth,
           user_agent = p_user_agent, last_seen_at = now(), failed_count = 0
     where id = v_existing.id
    returning * into v_row;
    return v_row;
  end if;

  begin
    insert into public.push_subscriptions (user_id, kind, endpoint, p256dh, auth, user_agent)
    values (v_profile.id, p_kind, p_endpoint, p_p256dh, p_auth, p_user_agent)
    returning * into v_row;
  exception when check_violation then
    raise exception 'invalid_input' using errcode = '22023', detail = 'subscription shape';
  end;
  return v_row;
end;
$$;

revoke all on function public.register_push_subscription(public.push_kind, text, text, text, text) from public, anon;
grant execute on function public.register_push_subscription(public.push_kind, text, text, text, text) to authenticated, service_role;

-- Shared device takeover (W2.2): the same call without a kind, inferred from the endpoint (Expo
-- push tokens vs Web Push URLs). It reassigns an existing endpoint to the caller under the same
-- rule as register_push_subscription: a Web Push endpoint moves only with its own p256dh/auth
-- (only that browser has them); an Expo token is itself the device secret.
create function public.claim_push_subscription(
  p_endpoint text,
  p_p256dh text default null,
  p_auth text default null,
  p_user_agent text default null
)
returns public.push_subscriptions
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_endpoint is null or char_length(p_endpoint) not between 1 and 2048 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_endpoint';
  end if;
  return public.register_push_subscription(
    case when p_endpoint ~ '^Expo(nent)?PushToken\[' then 'expo' else 'webpush' end::public.push_kind,
    p_endpoint, p_p256dh, p_auth, p_user_agent);
end;
$$;

revoke all on function public.claim_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.claim_push_subscription(text, text, text, text) to authenticated;

-- =============================================================================================
-- enqueue_notification: the only writer
-- =============================================================================================
create function private.enqueue_notification(p_user_id uuid, p_type text, p_payload jsonb default '{}'::jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_recipient public.profiles;
  v_plan public.plans;
  v_plan_id uuid;
  v_actor_id uuid;
  v_actor public.profiles;
  v_crew_id uuid;
  v_id uuid;
begin
  if p_user_id is null or p_type is null or jsonb_typeof(v_payload) <> 'object' then
    raise exception 'invalid_input' using errcode = '22023', detail = 'enqueue_notification arguments';
  end if;

  select * into v_recipient from public.profiles p where p.id = p_user_id;
  if not found or v_recipient.status <> 'active' or v_recipient.deleted_at is not null then
    return null;
  end if;

  -- Never tell someone about a plan they may not see (audience, blocks, inactive host).
  if v_payload ? 'plan_id' then
    begin
      v_plan_id := (v_payload ->> 'plan_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'invalid_input' using errcode = '22023', detail = 'payload.plan_id';
    end;
    select * into v_plan from public.plans p where p.id = v_plan_id;
    if not found then
      return null;
    end if;
    if v_plan.host_id <> p_user_id and (
         v_plan.status = 'draft'
      or not private.audience_allows(v_plan.audience, v_recipient.gender)
      or private.is_blocked_between(p_user_id, v_plan.host_id)
      or not private.is_active_user(v_plan.host_id)) then
      return null;
    end if;
  end if;

  if v_payload ? 'actor_id' then
    begin
      v_actor_id := (v_payload ->> 'actor_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'invalid_input' using errcode = '22023', detail = 'payload.actor_id';
    end;
    if v_actor_id = p_user_id or private.is_blocked_between(p_user_id, v_actor_id) then
      return null;
    end if;
  end if;

  if p_type in ('chat_message', 'plan_updated') and exists (
       select 1 from public.notifications n
       where n.user_id = p_user_id and n.type = p_type
         and n.payload ->> 'plan_id' = v_payload ->> 'plan_id'
         and n.created_at > now() - interval '10 minutes') then
    return null;
  end if;

  if p_type in ('reminder_24h', 'reminder_2h', 'confirm_request', 'rate_plan') and exists (
       select 1 from public.notifications n
       where n.user_id = p_user_id and n.type = p_type
         and n.payload ->> 'plan_id' = v_payload ->> 'plan_id') then
    return null;
  end if;

  -- Display fields are filled here, per recipient, never trusted from the caller: plan_title only
  -- after the audience/block checks above passed; actor_name (first name + last initial) only if
  -- the actor is active and hide_from_men doesn't hide them from this recipient; crew_name only
  -- for a crew member.
  v_payload := v_payload - 'plan_title' - 'actor_name' - 'crew_name';
  if v_plan_id is not null then
    v_payload := v_payload || jsonb_build_object('plan_title', v_plan.title);
  end if;
  if v_actor_id is not null then
    select * into v_actor from public.profiles p where p.id = v_actor_id;
    if found and v_actor.status = 'active' and v_actor.deleted_at is null and v_actor.first_name is not null
       and (not v_actor.hide_from_men or v_recipient.gender = 'female') then
      v_payload := v_payload || jsonb_build_object('actor_name',
        v_actor.first_name || coalesce(' ' || v_actor.last_initial || '.', ''));
    end if;
  end if;
  if v_payload ? 'crew_id' then
    begin
      v_crew_id := (v_payload ->> 'crew_id')::uuid;
    exception when invalid_text_representation then
      raise exception 'invalid_input' using errcode = '22023', detail = 'payload.crew_id';
    end;
    v_payload := v_payload || coalesce(
      (select jsonb_build_object('crew_name', c.name)
         from public.crews c
         join public.crew_members cm on cm.crew_id = c.id and cm.user_id = p_user_id
        where c.id = v_crew_id),
      '{}'::jsonb);
  end if;

  insert into public.notifications (user_id, type, payload)
  values (p_user_id, p_type, v_payload)
  on conflict do nothing
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function private.enqueue_notification(uuid, text, jsonb) from public, anon, authenticated;

-- =============================================================================================
-- Dispatch (pg_net -> notify Edge Function)
-- =============================================================================================
create function private.vault_secret(p_name text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(btrim(s.decrypted_secret), '')
  from vault.decrypted_secrets s
  where s.name = p_name
  order by s.created_at desc
  limit 1;
$$;

revoke all on function private.vault_secret(text) from public, anon, authenticated;

-- POSTs one notification id to the notify function. Returns the pg_net request id, or NULL when
-- notify_url / notify_secret are not configured. pg_net sends after the transaction commits.
create function private.post_notification(p_notification_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text := private.vault_secret('notify_url');
  v_secret text := private.vault_secret('notify_secret');
begin
  if v_url is null or v_secret is null then
    return null;
  end if;
  return net.http_post(
    url := v_url,
    body := jsonb_build_object('notification_id', p_notification_id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', v_secret),
    timeout_milliseconds := 5000);
end;
$$;

revoke all on function private.post_notification(uuid) from public, anon, authenticated;

create function private.notifications_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.delivery_status = 'pending' and new.deliver_after <= now() then
    perform private.post_notification(new.id);
  end if;
  return null;
end;
$$;

create trigger notifications_after_insert after insert on public.notifications
  for each row execute function private.notifications_after_insert();

create function private.sweep_notifications(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
  v_row record;
begin
  update public.notifications
     set delivery_status = 'dead', last_error = coalesce(last_error, 'max_attempts')
   where delivery_status in ('pending', 'failed') and attempts >= 5;

  update public.notifications
     set delivery_status = 'dead', last_error = 'expired'
   where delivery_status in ('pending', 'failed') and deliver_after < p_now - interval '24 hours';

  if private.vault_secret('notify_url') is null or private.vault_secret('notify_secret') is null then
    return 0;
  end if;

  for v_row in
    select n.id
    from public.notifications n
    where n.delivery_status in ('pending', 'failed')
      and n.attempts < 5
      and n.deliver_after <= p_now
      and n.updated_at <= p_now - interval '2 minutes'
    order by n.deliver_after
    limit 500
    for update skip locked
  loop
    perform private.post_notification(v_row.id);
    -- Touch the row (updated_at) so the next sweep leaves it alone while notify works on it.
    update public.notifications set attempts = attempts where id = v_row.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function private.sweep_notifications(timestamptz) from public, anon, authenticated;
