-- Phase 2.5, G5 review fix 2: what a plan or profile looked like when it was reported.
-- contract: admin_view_evidence is dropped and re-created in one transaction with more columns in its result (Postgres can't change them in place); every existing column keeps its name, type and meaning, so the deployed web app keeps working.
--
-- 20261226110000 copies reported content when it is anonymised or deleted. A host or a person can also
-- EDIT it while the report is open, and the moderator then saw the new text. Now every report on a plan
-- or a profile stores what it was about in the same transaction:
--  * per report, not per target. One copy at the first report would let a friend report the harmless
--    version first, and hide what the next person reported.
--  * plan: title, description, area, cost note, cover. Profile: first name, bio. The exact meeting point
--    stays out (it says where people meet). Profile photos can't be uploaded (there is no bucket).
--  * messages need none: nobody can edit one (messages_before_update), and deleting is already covered.
--  * the cover's files are held and purged by the next migration, 20261226150200.
--  * kept until that report is closed, and at most 30 days after it was filed, whatever happens to the
--    content or the account. So also never more than 30 days after a deletion (§5A.2, decision 4).
-- Locks: writing a copy takes none besides its own new row, and nothing waits on this table. The order
-- everywhere stays profile, plan, message (keep_user_evidence, reports_lock_target).

set local lock_timeout = '3s';

create table private.report_snapshots (
  report_id uuid primary key references public.reports (id) on delete cascade,
  -- Plain ids: the plan or the person may be gone.
  target_type public.report_target not null check (target_type in ('plan', 'user')),
  target_id uuid not null,
  offender_id uuid not null,
  first_name text,
  profile_bio text,
  plan_title text,
  plan_description text,
  plan_area_name text,
  plan_cost_note text,
  plan_cover_path text,
  plan_cover_preset text,
  content_created_at timestamptz,
  plan_starts_at timestamptz,
  captured_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  constraint report_snapshots_max_30_days check (expires_at <= captured_at + interval '30 days')
);
create index report_snapshots_expires_idx on private.report_snapshots (expires_at);
create index report_snapshots_cover_idx on private.report_snapshots (plan_cover_path) where plan_cover_path is not null;

alter table private.report_snapshots enable row level security;
revoke all on private.report_snapshots from public, anon, authenticated;

comment on table private.report_snapshots is
  'A reported plan or profile as it was when the report was filed. Until the report closes, at most 30 days. Read only through admin_view_evidence (audited).';

create function private.snapshot_report(p_report_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.report_snapshots (
    report_id, target_type, target_id, offender_id, first_name, profile_bio, plan_title, plan_description,
    plan_area_name, plan_cost_note, plan_cover_path, plan_cover_preset, content_created_at, plan_starts_at)
  select r.id, r.target_type, r.target_id, h.id, h.first_name, case when pl.id is null then h.bio end,
         pl.title, pl.description, pl.area_name, pl.cost_note, pl.cover_path, pl.cover_preset,
         coalesce(pl.created_at, h.created_at), pl.starts_at
    from public.reports r
    left join public.plans pl on r.target_type = 'plan' and pl.id = r.target_id
    join public.profiles h on h.id = case r.target_type when 'plan' then pl.host_id when 'user' then r.target_id end
   where r.id = p_report_id
     and r.status = 'open'
     -- A soft-deleted profile has no bio left: the copy made at the deletion is the better one.
     and (r.target_type = 'plan' or h.deleted_at is null)
  on conflict (report_id) do nothing;
$$;

create function private.reports_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.snapshot_report(new.id);
  return null;
end;
$$;

revoke all on function private.snapshot_report(uuid) from public, anon, authenticated;
revoke all on function private.reports_snapshot() from public, anon, authenticated;

create trigger reports_snapshot after insert on public.reports
  for each row when (new.status = 'open' and new.target_type in ('plan', 'user'))
  execute function private.reports_snapshot();

-- Reports that are open now: as the content is now (the trigger's lock keeps new reports out until commit).
do $$ begin
  perform private.snapshot_report(r.id) from public.reports r
   where r.status = 'open' and r.target_type in ('plan', 'user');
end; $$;

-- =============================================================================================
-- Which key a kept phone hash was made with
-- =============================================================================================
-- If phone_hash_key is ever lost and made anew, a hash kept with older evidence matches nobody. A ban from
-- it would report success and block nothing. So each copy remembers a fingerprint of its key.
create function private.phone_key_fingerprint()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select left(encode(extensions.hmac(convert_to('phone_hash_key fingerprint', 'UTF8'),
                                     convert_to(private.vault_secret('phone_hash_key'), 'UTF8'), 'sha256'), 'hex'), 16);
$$;

alter table private.moderation_evidence add column offender_phone_key text;
comment on column private.moderation_evidence.offender_phone_key is
  'Fingerprint of the phone_hash_key that made offender_phone_hash. Not today''s fingerprint = the hash is useless.';

create function private.moderation_evidence_key()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.offender_phone_hash is not null then
    new.offender_phone_key := private.phone_key_fingerprint();
  end if;
  return new;
end;
$$;

-- False only when the key is there and is another one. A missing key may still be restored (then the
-- hash works again), so it is not "useless".
create function private.phone_key_is_current(p_fingerprint text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_fingerprint = private.phone_key_fingerprint(), true);
$$;

revoke all on function private.phone_key_fingerprint() from public, anon, authenticated;
revoke all on function private.moderation_evidence_key() from public, anon, authenticated;
revoke all on function private.phone_key_is_current(text) from public, anon, authenticated;

create trigger moderation_evidence_key before insert on private.moderation_evidence
  for each row execute function private.moderation_evidence_key();

-- Copies made since 20261226110000. The key has never been changed where these migrations ran.
update private.moderation_evidence set offender_phone_key = private.phone_key_fingerprint()
 where offender_phone_hash is not null;

-- As in 20261226110100, plus the first check: a hash made with another key is refused with
-- phone_hash_outdated, the report stays open, and nothing claims that a number was blocked.
create or replace function private.ban_deleted_account(
  p_caller public.profiles,
  p_hash bytea,
  p_report_id uuid,
  p_offender_id uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
  v_linked public.profiles;
  v_result text;
begin
  if exists (select 1 from public.reports r
               join private.moderation_evidence e on e.target_type = r.target_type and e.target_id = r.target_id
              where r.id = p_report_id and e.offender_phone_hash = p_hash
                and not private.phone_key_is_current(e.offender_phone_key)) then
    raise exception 'phone_hash_outdated' using errcode = 'P0001',
      detail = 'the kept number was hashed with a phone_hash_key that no longer exists';
  end if;

  if not coalesce((select s.ban_linked_accounts from public.app_settings s where s.id), false) then
    v_result := 'off';
  else
    v_key := private.vault_secret('phone_hash_key');
    if v_key is null then
      v_result := 'unavailable';
    else
      -- Same hash as private.phone_hash, with the key read once. The profile is locked before the number is
      -- blocked: the order every other status change uses, so the two can't deadlock.
      select p.* into v_linked
        from auth.users u join public.profiles p on p.id = u.id
       where p.deleted_at is null and u.phone <> ''
         and extensions.hmac(convert_to(regexp_replace(u.phone, '^\+', ''), 'UTF8'), convert_to(v_key, 'UTF8'), 'sha256') = p_hash
       limit 1
         for update of p;
      v_result := case
        when v_linked.id is null then 'none'
        when v_linked.id = p_caller.id then 'skipped_self'
        when v_linked.role in ('moderator', 'admin') then 'skipped_staff'
        when v_linked.status = 'banned' then 'already_banned'
        else 'banned' end;
    end if;
  end if;

  perform private.block_phone_hash(p_hash, 'banned');
  if v_result = 'banned' then
    perform private.apply_user_status(p_caller, v_linked.id, 'banned');
    perform private.write_audit(p_caller.id, 'user.linked_ban', 'user', v_linked.id,
      jsonb_strip_nulls(jsonb_build_object(
        'report_id', p_report_id, 'offender_id', p_offender_id, 'from', v_linked.status, 'to', 'banned',
        'source', 'evidence_phone_match')));
  end if;
  return v_result;
end;
$$;

-- =============================================================================================
-- admin_view_evidence: the version that was reported
-- =============================================================================================
-- Moderators and admins only, 1..100 report ids, one `evidence.view` audit row per copy returned, as before.
-- A report now has a row when there is a snapshot, a copy made at the deletion, or both:
--  * the content is the snapshot (as reported) when there is one, else the copy made at the deletion;
--  * reported_at: when the snapshot was taken, NULL without one;
--  * changed_since_report: the content now, or as it was when it was deleted, differs from the snapshot;
--  * captured_at / expires_at: of the deletion copy when there is one (so captured_at stays the deletion
--    date the console shows), else of the snapshot. After expires_at nothing of either is left.
drop function public.admin_view_evidence(uuid[]);

create function public.admin_view_evidence(p_report_ids uuid[])
returns table (
  report_id uuid,
  target_type public.report_target,
  target_id uuid,
  offender_id uuid,
  first_name text,
  message_body text,
  plan_title text,
  plan_description text,
  content_created_at timestamptz,
  plan_starts_at timestamptz,
  captured_at timestamptz,
  expires_at timestamptz,
  account_deleted boolean,
  can_ban boolean,
  reported_at timestamptz,
  changed_since_report boolean,
  profile_bio text,
  plan_area_name text,
  plan_cost_note text,
  plan_cover_path text,
  plan_cover_preset text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
begin
  v_caller := private.require_moderator();
  if p_report_ids is null or cardinality(p_report_ids) not between 1 and 100 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_report_ids must have 1..100 ids';
  end if;

  perform private.write_audit(v_caller.id, 'evidence.view', 'report', r.id,
      jsonb_build_object('target_type', r.target_type, 'target_id', r.target_id))
    from public.reports r
   where r.id = any (p_report_ids)
     and (exists (select 1 from private.report_snapshots s where s.report_id = r.id and s.expires_at > now())
       or exists (select 1 from private.moderation_evidence e
                   where e.target_type = r.target_type and e.target_id = r.target_id and e.expires_at > now()));

  return query
  select r.id, r.target_type, r.target_id, coalesce(s.offender_id, e.offender_id),
         case when s.report_id is null then e.first_name else s.first_name end,
         e.message_body,
         case when s.report_id is null then e.plan_title else s.plan_title end,
         case when s.report_id is null then e.plan_description else s.plan_description end,
         coalesce(s.content_created_at, e.content_created_at),
         coalesce(s.plan_starts_at, e.plan_starts_at),
         coalesce(e.captured_at, s.captured_at),
         coalesce(e.expires_at, s.expires_at),
         p.id is null or p.deleted_at is not null,
         p.id is not null
           or (e.offender_phone_hash is not null and private.phone_key_is_current(e.offender_phone_key)),
         s.captured_at,
         s.report_id is not null and case
           when r.target_type = 'plan' and pl.id is not null then
             (pl.title, pl.description, pl.area_name, pl.cost_note, pl.cover_path, pl.cover_preset) is distinct from
             (s.plan_title, s.plan_description, s.plan_area_name, s.plan_cost_note, s.plan_cover_path, s.plan_cover_preset)
           when r.target_type = 'plan' and e.id is not null then
             (e.plan_title, e.plan_description) is distinct from (s.plan_title, s.plan_description)
           when r.target_type = 'user' and p.id is not null and p.deleted_at is null then
             (p.first_name, p.bio) is distinct from (s.first_name, s.profile_bio)
           when r.target_type = 'user' and e.id is not null then
             e.first_name is distinct from s.first_name
           else false end,
         s.profile_bio, s.plan_area_name, s.plan_cost_note, s.plan_cover_path, s.plan_cover_preset
    from public.reports r
    left join private.report_snapshots s on s.report_id = r.id and s.expires_at > now()
    left join private.moderation_evidence e
      on e.target_type = r.target_type and e.target_id = r.target_id and e.expires_at > now()
    left join public.plans pl on r.target_type = 'plan' and pl.id = r.target_id
    left join public.profiles p on p.id = coalesce(s.offender_id, e.offender_id)
   where r.id = any (p_report_ids) and (s.report_id is not null or e.id is not null)
   order by r.created_at desc, r.id;
end;
$$;

revoke all on function public.admin_view_evidence(uuid[]) from public, anon;
grant execute on function public.admin_view_evidence(uuid[]) to authenticated, service_role;
