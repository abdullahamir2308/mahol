-- Phase 2 schema v2 (W2.1), part 9: scheduled jobs (pg_cron). Forward-only, additive (expand).
-- Every job is a private function that takes the current time as p_now (default now()), so pgTAP
-- can run it at a shifted time.
--
--  mahol-plan-reminders       */5 min  run_plan_reminders: for approved memberships of
--                                      published/full plans starting within 24 hours:
--                                      more than 2 hours away -> reminder_24h; within 2 hours ->
--                                      confirm_request (members who haven't confirmed) or
--                                      reminder_2h (host and confirmed members), one of the two
--                                      per person; plus one plan_starting_soon chat message.
--  mahol-auto-complete        */15 min auto_complete_plans: published/full plans 6 hours after
--                                      the end (ends_at, or starts_at + 3 hours) -> completed
--                                      (which sends rate_plan).
--  mahol-expire-family-links  hourly   expire_family_links: deletes expired and revoked links.
--  mahol-purge-verifications  hourly   purge_verification_files: 30 days after a verification is
--                                      decided, its paths are cleared (files_purged_at set) and
--                                      the files are queued for deletion; so is any other object
--                                      in the bucket older than 30 days that no pending or
--                                      recently decided verification uses. Queued files are
--                                      deleted through the Storage API (pg_net DELETE with the
--                                      service key from Vault `project_url` + `service_role_key`;
--                                      direct deletes from storage.objects are refused by Storage
--                                      and would orphan the files). A queue row is done once its
--                                      object is gone. Without the Vault values nothing is sent.
--  mahol-notifications-sweep  */5 min  sweep_notifications (20261219100100).
--  mahol-rate-limit-cleanup   hourly   cleanup_rate_limits: windows older than 8 days.

-- =============================================================================================
-- Reminders
-- =============================================================================================
create function private.run_plan_reminders(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer := 0;
  v_row record;
  v_type text;
begin
  for v_row in
    select p.id as plan_id, p.title, p.starts_at, m.user_id, m.role, m.confirmed_at
    from public.plans p
    join public.plan_members m on m.plan_id = p.id and m.status = 'approved'
    where p.status in ('published', 'full')
      and p.starts_at > p_now
      and p.starts_at <= p_now + interval '24 hours'
    order by p.starts_at, p.id, m.id
  loop
    if v_row.starts_at > p_now + interval '2 hours' then
      v_type := 'reminder_24h';
    else
      if exists (select 1 from public.notifications n
                 where n.user_id = v_row.user_id
                   and n.type in ('reminder_2h', 'confirm_request')
                   and n.payload ->> 'plan_id' = v_row.plan_id::text) then
        continue;
      end if;
      v_type := case when v_row.role = 'member' and v_row.confirmed_at is null
                     then 'confirm_request' else 'reminder_2h' end;
    end if;
    if private.enqueue_notification(v_row.user_id, v_type,
         jsonb_build_object('plan_id', v_row.plan_id, 'plan_title', v_row.title,
                            'starts_at', v_row.starts_at)) is not null then
      v_count := v_count + 1;
    end if;
  end loop;

  -- One "starting soon" line in each chat that enters the 2-hour window.
  insert into public.messages (plan_id, sender_id, kind, body, metadata)
  select p.id, null, 'system', 'plan_starting_soon', jsonb_build_object('event', 'plan_starting_soon')
  from public.plans p
  where p.status in ('published', 'full')
    and p.starts_at > p_now
    and p.starts_at <= p_now + interval '2 hours'
    and not exists (select 1 from public.messages msg
                    where msg.plan_id = p.id and msg.kind = 'system' and msg.body = 'plan_starting_soon');

  return v_count;
end;
$$;

-- =============================================================================================
-- Auto-complete
-- =============================================================================================
create function private.auto_complete_plans(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.plans p
     set status = 'completed'
   where p.status in ('published', 'full')
     and coalesce(p.ends_at, p.starts_at + interval '3 hours') + interval '6 hours' <= p_now;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- =============================================================================================
-- Family links
-- =============================================================================================
create function private.expire_family_links(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.family_share_links l
   where l.expires_at <= p_now or l.revoked_at <= p_now;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- =============================================================================================
-- Verification files
-- =============================================================================================
create table private.storage_deletions (
  id bigint generated always as identity primary key,
  bucket_id text not null,
  object_name text not null,
  requested_at timestamptz not null default now(),
  last_attempt_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  done_at timestamptz,
  constraint storage_deletions_object_key unique (bucket_id, object_name)
);

create index storage_deletions_pending_idx on private.storage_deletions (bucket_id, requested_at)
  where done_at is null;

alter table private.storage_deletions enable row level security;
revoke all on private.storage_deletions from public, anon, authenticated;

create function private.purge_verification_files(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purged integer;
  v_url text := private.vault_secret('project_url');
  v_key text := private.vault_secret('service_role_key');
  v_names jsonb;
  v_ids bigint[];
begin
  -- 1. Decisions older than 30 days: queue their files and clear the paths.
  insert into private.storage_deletions (bucket_id, object_name, requested_at)
  select 'host-verifications', x.path, p_now
  from public.host_verifications h
  cross join lateral unnest(array[h.cnic_front_path, h.cnic_back_path, h.selfie_path]) as x(path)
  where h.status <> 'pending'
    and h.files_purged_at is null
    and h.reviewed_at <= p_now - interval '30 days'
    and x.path is not null
  on conflict (bucket_id, object_name) do nothing;

  update public.host_verifications h
     set cnic_front_path = null, cnic_back_path = null, selfie_path = null,
         files_purged_at = p_now
   where h.status <> 'pending'
     and h.files_purged_at is null
     and h.reviewed_at <= p_now - interval '30 days';
  get diagnostics v_purged = row_count;

  -- 2. Any other object older than 30 days that no pending or recently decided verification uses
  --    (abandoned or replaced uploads).
  insert into private.storage_deletions (bucket_id, object_name, requested_at)
  select o.bucket_id, o.name, p_now
  from storage.objects o
  where o.bucket_id = 'host-verifications'
    and o.created_at <= p_now - interval '30 days'
    and not exists (
      select 1 from public.host_verifications h
      where o.name in (h.cnic_front_path, h.cnic_back_path, h.selfie_path)
        and (h.status = 'pending' or h.reviewed_at > p_now - interval '30 days'))
  on conflict (bucket_id, object_name) do nothing;

  -- 3. Queue rows whose object is gone are done.
  update private.storage_deletions d
     set done_at = p_now
   where d.done_at is null
     and not exists (select 1 from storage.objects o where o.bucket_id = d.bucket_id and o.name = d.object_name);

  -- 4. Ask the Storage API to delete what is left (in batches of 100; retried hourly, 24 tries).
  if v_url is null or v_key is null then
    return v_purged;
  end if;
  loop
    select jsonb_agg(d.object_name), array_agg(d.id) into v_names, v_ids
    from (
      select d.id, d.object_name
      from private.storage_deletions d
      where d.bucket_id = 'host-verifications'
        and d.done_at is null
        and d.attempts < 24
        and (d.last_attempt_at is null or d.last_attempt_at <= p_now - interval '50 minutes')
      order by d.id
      limit 100
    ) d;
    exit when v_ids is null;
    perform net.http_delete(
      url := rtrim(v_url, '/') || '/storage/v1/object/host-verifications',
      body := jsonb_build_object('prefixes', v_names),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_key,
        'apikey', v_key),
      timeout_milliseconds := 10000);
    update private.storage_deletions
       set attempts = attempts + 1, last_attempt_at = p_now
     where id = any (v_ids);
  end loop;

  return v_purged;
end;
$$;

-- =============================================================================================
-- Rate limit windows
-- =============================================================================================
create function private.cleanup_rate_limits(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from private.rate_limits r where r.window_start < p_now - interval '8 days';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.run_plan_reminders(timestamptz) from public, anon, authenticated;
revoke all on function private.auto_complete_plans(timestamptz) from public, anon, authenticated;
revoke all on function private.expire_family_links(timestamptz) from public, anon, authenticated;
revoke all on function private.purge_verification_files(timestamptz) from public, anon, authenticated;
revoke all on function private.cleanup_rate_limits(timestamptz) from public, anon, authenticated;

-- =============================================================================================
-- Schedules (cron.schedule with a name upserts, so re-running is harmless)
-- =============================================================================================
select cron.schedule('mahol-plan-reminders', '*/5 * * * *', 'select private.run_plan_reminders()');
select cron.schedule('mahol-auto-complete', '*/15 * * * *', 'select private.auto_complete_plans()');
select cron.schedule('mahol-expire-family-links', '7 * * * *', 'select private.expire_family_links()');
select cron.schedule('mahol-purge-verifications', '17 * * * *', 'select private.purge_verification_files()');
select cron.schedule('mahol-notifications-sweep', '*/5 * * * *', 'select private.sweep_notifications()');
select cron.schedule('mahol-rate-limit-cleanup', '37 * * * *', 'select private.cleanup_rate_limits()');
