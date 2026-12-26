-- Phase 2.5, G5 review fix 2, second part: the cover photo of a reported plan, and the purge of the
-- snapshots of 20261226150100. Forward-only, additive (expand). A file of its own, because changing the
-- policies locks storage.objects.
--
-- What remains: a host who asked for an overwriting signed upload URL before the report can use it for up
-- to two hours, because Storage doesn't check the policies again for those (docs/DECISIONS.md, 2026-12-26).
set local lock_timeout = '3s';

-- =============================================================================================
-- Cover photos of reported plans
-- =============================================================================================
-- The snapshot holds the path; the file must stay too. While a snapshot names a cover, the plan's host
-- can't overwrite or delete its files (Storage then answers as if there was nothing to delete; the app
-- ignores that). Admins still can. When the last snapshot goes and no plan uses the cover any more, the
-- files are queued for the purge-verifications function, which also empties this bucket's queue now.
create function private.cover_is_reported(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.report_snapshots s
     where s.plan_cover_path = regexp_replace(regexp_replace(p_name, '-(800|1600)\.webp$', ''), '-(800|1600)\.jpg$', '.jpg')
       and s.expires_at > now());
$$;

revoke all on function private.cover_is_reported(text) from public, anon;
grant execute on function private.cover_is_reported(text) to authenticated, service_role;

alter policy plan_covers_update_host on storage.objects
  using (
    bucket_id = 'plan-covers'
    and private.can_write_plan_cover(private.plan_cover_plan_id(name))
    and not private.cover_is_reported(name)
  );

alter policy plan_covers_delete_host_or_admin on storage.objects
  using (
    bucket_id = 'plan-covers'
    and (
      (private.can_write_plan_cover(private.plan_cover_plan_id(name)) and not private.cover_is_reported(name))
      or ((select private.is_active_caller()) and (select private.is_admin()))
    )
  );

-- =============================================================================================
-- Purge, hourly
-- =============================================================================================
create function private.purge_report_snapshots(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_url text := private.vault_secret('purge_url');
  v_secret text := private.vault_secret('purge_secret');
begin
  with gone as (
    delete from private.report_snapshots s
     where s.expires_at <= p_now + interval '1 hour'
        or not exists (select 1 from public.reports r where r.id = s.report_id and r.status = 'open')
    returning s.report_id, s.plan_cover_path),
  covers as (
    select distinct g.plan_cover_path as base from gone g
     where g.plan_cover_path is not null
       and not exists (select 1 from public.plans p where p.cover_path = g.plan_cover_path)
       -- The rows deleted here are still visible to this statement: leave them out.
       and not exists (select 1 from private.report_snapshots s
                        where s.plan_cover_path = g.plan_cover_path
                          and s.report_id not in (select x.report_id from gone x))),
  queued as (
    insert into private.storage_deletions (bucket_id, object_name, requested_at)
    select 'plan-covers',
           case when c.base like '%.jpg' then regexp_replace(c.base, '\.jpg$', '') || '-' || w || '.jpg'
                else c.base || '-' || w || '.webp' end,
           p_now
      from covers c cross join unnest(array['800', '1600']) w
    -- A finished row is from an earlier file of the same name, uploaded again since: queue it afresh.
    on conflict (bucket_id, object_name) do update
      set requested_at = excluded.requested_at, done_at = null, attempts = 0, last_attempt_at = null
      where storage_deletions.done_at is not null)
  select count(*)::integer into v_count from gone;

  -- Files that are gone are done (as private.purge_verification_files does for its bucket).
  update private.storage_deletions d
     set done_at = p_now
   where d.bucket_id = 'plan-covers' and d.done_at is null
     and not exists (select 1 from storage.objects o where o.bucket_id = d.bucket_id and o.name = d.object_name);

  -- Wake the function when files are due (the same call the verification purge makes).
  if v_url is not null and v_secret is not null and exists (
    select 1 from private.storage_deletions d
     where d.bucket_id = 'plan-covers' and d.done_at is null and d.attempts < 24
       and (d.last_attempt_at is null or d.last_attempt_at <= p_now - interval '50 minutes')) then
    perform net.http_post(
      url := v_url,
      body := '{}'::jsonb,
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-purge-secret', v_secret),
      timeout_milliseconds := 30000);
  end if;
  return v_count;
end;
$$;

revoke all on function private.purge_report_snapshots(timestamptz) from public, anon, authenticated;

select cron.schedule('mahol-purge-report-snapshots', '52 * * * *', 'select private.purge_report_snapshots()');
