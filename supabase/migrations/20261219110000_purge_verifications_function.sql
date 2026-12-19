-- Verification file purge through an Edge Function (Phase 2, W2.2). Forward-only, additive (expand):
-- two new functions, and a replaced function body. Nothing is dropped.
--
-- Before: private.purge_verification_files() asked the Storage API to delete queued files with the
-- project's service-role key read from Vault (`project_url` + `service_role_key`). That put the most
-- powerful key in the database.
-- After: the hourly job (mahol-purge-verifications, unchanged schedule) still queues the files in
-- private.storage_deletions (steps 1 to 3 below are the same), and then wakes the Edge Function
-- `purge-verifications` with pg_net, using only its own shared secret:
--
--     Vault purge_url     https://<ref>.supabase.co/functions/v1/purge-verifications
--     Vault purge_secret  sent as header x-purge-secret (same value as the function secret PURGE_SECRET)
--
-- The function claims queue rows through public.claim_storage_deletions, removes the objects with the
-- service key from its own environment, and marks the rows done through
-- public.complete_storage_deletions. Both are callable by service_role only. Vault `project_url` and
-- `service_role_key` are no longer read; they stay in place, unused (nothing is dropped).
-- Without purge_url and purge_secret nothing is sent and the queue waits (the bucket is private).

-- =============================================================================================
-- Queue access for the function (the `private` schema is not exposed by the Data API)
-- =============================================================================================

-- Hands out up to p_limit due rows of one bucket and counts the attempt in the same statement, so
-- two overlapping runs never get the same row. A row is due when it is not done, has had fewer than
-- 24 attempts, and was not handed out in the last 50 minutes (retries about hourly, for a day).
create function public.claim_storage_deletions(p_bucket text, p_limit integer default 100)
returns table (id bigint, object_name text)
language sql
volatile
security definer
set search_path = ''
as $$
  with picked as (
    select d.id
    from private.storage_deletions d
    where d.bucket_id = p_bucket
      and d.done_at is null
      and d.attempts < 24
      and (d.last_attempt_at is null or d.last_attempt_at <= now() - interval '50 minutes')
    order by d.id
    limit least(greatest(coalesce(p_limit, 100), 1), 500)
    for update skip locked
  )
  update private.storage_deletions d
     set attempts = d.attempts + 1,
         last_attempt_at = now()
    from picked
   where d.id = picked.id
  returning d.id, d.object_name;
$$;

-- Marks rows done once Storage confirmed the removal. Returns how many rows changed.
create function public.complete_storage_deletions(p_ids bigint[])
returns integer
language sql
volatile
security definer
set search_path = ''
as $$
  with done as (
    update private.storage_deletions d
       set done_at = now()
     where d.id = any (coalesce(p_ids, '{}'::bigint[]))
       and d.done_at is null
    returning 1
  )
  select count(*)::integer from done;
$$;

revoke all on function public.claim_storage_deletions(text, integer) from public, anon, authenticated;
grant execute on function public.claim_storage_deletions(text, integer) to service_role;
revoke all on function public.complete_storage_deletions(bigint[]) from public, anon, authenticated;
grant execute on function public.complete_storage_deletions(bigint[]) to service_role;

-- =============================================================================================
-- The job: same queueing, new delivery
-- =============================================================================================
create or replace function private.purge_verification_files(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_purged integer;
  v_url text := private.vault_secret('purge_url');
  v_secret text := private.vault_secret('purge_secret');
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

  -- 4. Wake the purge-verifications function when a batch is due. It claims the rows itself (which
  --    is what counts attempts), so this is a nudge: repeating it is harmless, and a function that
  --    is down just means the queue waits for the next hour. Nothing is sent without both secrets.
  if v_url is null or v_secret is null then
    return v_purged;
  end if;
  if exists (
    select 1 from private.storage_deletions d
    where d.bucket_id = 'host-verifications'
      and d.done_at is null
      and d.attempts < 24
      and (d.last_attempt_at is null or d.last_attempt_at <= p_now - interval '50 minutes')
  ) then
    perform net.http_post(
      url := v_url,
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-purge-secret', v_secret),
      timeout_milliseconds := 30000);
  end if;

  return v_purged;
end;
$$;

-- Same job name and schedule as before (cron.schedule with a name upserts); stated here so the
-- switch is visible in this migration.
select cron.schedule('mahol-purge-verifications', '17 * * * *', 'select private.purge_verification_files()');
