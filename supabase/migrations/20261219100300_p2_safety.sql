-- Phase 2 schema v2 (W2.1), part 4: blocking, reports and moderation, the keyword filter list,
-- host verification (table, private storage bucket, RPCs) and auditing of admin writes.
-- Forward-only, additive (expand).
--
--  * block_user(user_id) / unblock_user(user_id). Blocking also removes the pair from each
--    other's plans that haven't ended (status `removed`, so neither can re-join) and refills the
--    spots from the waitlist, under the plan row lock.
--  * reports + report_content(target_type, target_id, reason, details): only things the reporter
--    can see (or a user they blocked); one open report per reporter and target; 10 per day.
--    Keyword-filter flags arrive as reports with reporter_id NULL and reason `keyword_filter`.
--  * Moderators/admins: moderate_report (dismiss, warn, hide_content, suspend, ban),
--    set_user_status, hide_message, decide_host_verification; admins: set_user_role. Every one
--    writes audit_log. Direct admin writes through the Data API (profiles, plans, plan_private,
--    reference data, settings, invites, phone countries, moderation terms, crews) are audited by
--    trigger.
--  * moderation_terms: configurable keyword list (moderators manage it). Matching messages are
--    flagged for review, never blocked.
--  * host_verifications + bucket `host-verifications` (private, 5 MB, JPEG/WebP). Owners upload to
--    <user_id>/<random>-{front,back,selfie}.{jpg,webp}; moderators can read (signed URLs, which
--    the admin console must create with expiresIn <= 300); nobody else; no public URL.
--    submit_host_verification checks the three files exist; files are purged 30 days after the
--    decision (20261219100800_p2_jobs).

-- =============================================================================================
-- Blocking
-- =============================================================================================
create function public.block_user(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_plan_id uuid;
begin
  v_caller := private.require_active_caller();
  if p_user_id is null or p_user_id = v_caller.id then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_user_id';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;

  insert into public.blocks (blocker_id, blocked_id)
  values (v_caller.id, p_user_id)
  on conflict (blocker_id, blocked_id) do nothing;

  -- End the pair's shared memberships on plans either of them hosts that haven't ended.
  for v_plan_id in
    select distinct p.id
    from public.plans p
    join public.plan_members m on m.plan_id = p.id
    where p.status in ('draft', 'published', 'full')
      and coalesce(p.ends_at, p.starts_at) > now()
      and m.role = 'member'
      and m.status in ('requested', 'approved', 'waitlisted')
      and ((p.host_id = v_caller.id and m.user_id = p_user_id)
        or (p.host_id = p_user_id and m.user_id = v_caller.id))
    order by p.id
  loop
    perform 1 from public.plans p where p.id = v_plan_id for no key update;
    -- The caller leaving someone else's plan is their own cancellation, so a late one still
    -- counts against reliability (plan_members_track_cancel); the other person is removed.
    update public.plan_members m
       set status = case when m.user_id = v_caller.id then 'cancelled' else 'removed' end::public.member_status,
           decided_at = case when m.user_id = v_caller.id then m.decided_at else clock_timestamp() end,
           cancel_reason = case when m.user_id = v_caller.id then null else m.cancel_reason end
     where m.plan_id = v_plan_id
       and m.role = 'member'
       and m.status in ('requested', 'approved', 'waitlisted')
       and m.user_id in (v_caller.id, p_user_id);
    perform private.promote_waitlist_locked(v_plan_id);
  end loop;

  return true;
end;
$$;

create function public.unblock_user(p_user_id uuid)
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
  if p_user_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_user_id is required';
  end if;
  delete from public.blocks b where b.blocker_id = v_uid and b.blocked_id = p_user_id;
  return found;
end;
$$;

revoke all on function public.block_user(uuid) from public, anon;
revoke all on function public.unblock_user(uuid) from public, anon;
grant execute on function public.block_user(uuid) to authenticated, service_role;
grant execute on function public.unblock_user(uuid) to authenticated, service_role;

-- =============================================================================================
-- Reports
-- =============================================================================================
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references public.profiles (id) on delete set null,
  target_type public.report_target not null,
  target_id uuid not null,
  reason text not null check (reason in (
    'harassment', 'spam', 'inappropriate', 'dating_or_solicitation', 'safety', 'fake_profile',
    'other', 'keyword_filter')),
  details text check (details is null or char_length(details) <= 1000),
  status public.report_status not null default 'open',
  handled_by uuid references public.profiles (id) on delete set null,
  handled_at timestamptz,
  resolution_action text check (resolution_action is null or resolution_action in (
    'dismiss', 'warn', 'hide_content', 'suspend', 'ban')),
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint reports_handled_shape check (
    (status = 'open') = (handled_at is null and resolution_action is null))
);

create index reports_queue_idx on public.reports (status, created_at, id);
create index reports_target_idx on public.reports (target_type, target_id);
create index reports_reporter_idx on public.reports (reporter_id, created_at desc);
create unique index reports_one_open_per_reporter_idx
  on public.reports (reporter_id, target_type, target_id)
  where status = 'open' and reporter_id is not null;
create unique index reports_one_open_keyword_flag_idx
  on public.reports (target_type, target_id)
  where status = 'open' and reason = 'keyword_filter';

create trigger reports_set_updated_at before update on public.reports
  for each row execute function private.set_updated_at();

alter table public.reports enable row level security;
revoke all on public.reports from anon, authenticated;
-- Column grants: reporters never see who handled their report or the moderator's note. The
-- moderation queue reads those through public.list_reports (moderators only). Clients must name
-- columns (select=* fails).
grant select (id, reporter_id, target_type, target_id, reason, details, status, handled_at,
              resolution_action, created_at, updated_at) on public.reports to authenticated;

create policy reports_select_own_or_moderator on public.reports
  for select to authenticated
  using (
    ((select private.is_active_caller()) and reporter_id = (select auth.uid()))
    or (select private.is_moderator())
  );

create function public.report_content(
  p_target_type public.report_target,
  p_target_id uuid,
  p_reason text,
  p_details text default null
)
returns public.reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_details text := nullif(btrim(p_details), '');
  v_visible boolean;
  v_report public.reports;
begin
  v_caller := private.require_active_caller();
  if p_target_type is null or p_target_id is null or p_reason is null
     or p_reason = 'keyword_filter'
     or p_reason not in ('harassment', 'spam', 'inappropriate', 'dating_or_solicitation', 'safety', 'fake_profile', 'other') then
    raise exception 'invalid_input' using errcode = '22023', detail = 'target and reason';
  end if;
  if v_details is not null and char_length(v_details) > 1000 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_details must be at most 1000 characters';
  end if;

  -- Only what the reporter can see may be reported (nothing reveals hidden content).
  if p_target_type = 'user' then
    if p_target_id = v_caller.id then
      raise exception 'invalid_input' using errcode = '22023', detail = 'cannot report yourself';
    end if;
    v_visible := exists (select 1 from public.get_public_profiles(array[p_target_id]))
      or exists (select 1 from public.blocks b where b.blocker_id = v_caller.id and b.blocked_id = p_target_id);
  elsif p_target_type = 'plan' then
    v_visible := exists (
      select 1 from public.plans p
      where p.id = p_target_id
        and p.status <> 'draft'
        and (p.host_id = v_caller.id or private.audience_allows(p.audience, v_caller.gender)));
  else
    v_visible := exists (
      select 1 from public.messages msg
      where msg.id = p_target_id
        and msg.hidden_at is null
        and (msg.sender_id is null or msg.sender_id <> v_caller.id)
        and private.can_read_chat(msg.plan_id));
  end if;
  if not coalesce(v_visible, false) then
    raise exception 'target_not_found' using errcode = 'P0002';
  end if;

  select * into v_report from public.reports r
  where r.reporter_id = v_caller.id and r.target_type = p_target_type
    and r.target_id = p_target_id and r.status = 'open';
  if found then
    return v_report;
  end if;

  perform private.enforce_rate_limit('report:' || v_caller.id::text, 10, interval '1 day');

  insert into public.reports (reporter_id, target_type, target_id, reason, details)
  values (v_caller.id, p_target_type, p_target_id, p_reason, v_details)
  returning * into v_report;
  return v_report;
end;
$$;

revoke all on function public.report_content(public.report_target, uuid, text, text) from public, anon;
grant execute on function public.report_content(public.report_target, uuid, text, text) to authenticated, service_role;

-- =============================================================================================
-- Moderator helpers and actions
-- =============================================================================================
-- The signed-in caller, required to be an active moderator or admin.
create function private.require_moderator()
returns public.profiles
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
begin
  v_caller := private.require_active_caller();
  if v_caller.role not in ('moderator', 'admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_caller;
end;
$$;

revoke all on function private.require_moderator() from public, anon, authenticated;

-- Suspend/ban/reinstate. Moderators can't act on staff accounts; admins can (not on themselves).
create function private.apply_user_status(
  p_caller public.profiles,
  p_user_id uuid,
  p_status public.account_status
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.profiles;
begin
  select * into v_target from public.profiles p where p.id = p_user_id for update;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  if v_target.id = p_caller.id then
    raise exception 'forbidden' using errcode = '42501', detail = 'cannot change your own status';
  end if;
  if v_target.role in ('moderator', 'admin') and p_caller.role <> 'admin' then
    raise exception 'forbidden' using errcode = '42501', detail = 'staff accounts need an admin';
  end if;
  update public.profiles set status = p_status where id = p_user_id;
end;
$$;

revoke all on function private.apply_user_status(public.profiles, uuid, public.account_status) from public, anon, authenticated;

create function public.set_user_status(p_user_id uuid, p_status public.account_status, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_reason text := nullif(btrim(p_reason), '');
  v_old public.account_status;
begin
  v_caller := private.require_moderator();
  if p_user_id is null or p_status is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_user_id and p_status are required';
  end if;
  if v_reason is not null and char_length(v_reason) > 1000 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_reason must be at most 1000 characters';
  end if;
  select p.status into v_old from public.profiles p where p.id = p_user_id;
  perform private.apply_user_status(v_caller, p_user_id, p_status);
  perform private.write_audit(v_caller.id, 'user.set_status', 'user', p_user_id,
    jsonb_strip_nulls(jsonb_build_object('from', v_old, 'to', p_status, 'reason', v_reason)));
end;
$$;

create function public.set_user_role(p_user_id uuid, p_role public.user_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_old public.user_role;
begin
  v_caller := private.require_active_caller();
  if v_caller.role <> 'admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user_id is null or p_role is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_user_id and p_role are required';
  end if;
  if p_user_id = v_caller.id then
    raise exception 'forbidden' using errcode = '42501', detail = 'cannot change your own role';
  end if;
  select p.role into v_old from public.profiles p where p.id = p_user_id for update;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;
  update public.profiles set role = p_role where id = p_user_id;
  perform private.write_audit(v_caller.id, 'user.set_role', 'user', p_user_id,
    jsonb_build_object('from', v_old, 'to', p_role));
end;
$$;

revoke all on function public.set_user_status(uuid, public.account_status, text) from public, anon;
revoke all on function public.set_user_role(uuid, public.user_role) from public, anon;
grant execute on function public.set_user_status(uuid, public.account_status, text) to authenticated, service_role;
grant execute on function public.set_user_role(uuid, public.user_role) to authenticated, service_role;

create function public.moderate_report(p_report_id uuid, p_action text, p_note text default null)
returns public.reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_report public.reports;
  v_note text := nullif(btrim(p_note), '');
  v_offender uuid;
begin
  v_caller := private.require_moderator();
  if p_report_id is null or p_action is null
     or p_action not in ('dismiss', 'warn', 'hide_content', 'suspend', 'ban') then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_report_id and p_action';
  end if;
  if v_note is not null and char_length(v_note) > 1000 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_note must be at most 1000 characters';
  end if;

  select * into v_report from public.reports r where r.id = p_report_id for update;
  if not found then
    raise exception 'report_not_found' using errcode = 'P0002';
  end if;
  if v_report.status <> 'open' then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;

  v_offender := case v_report.target_type
    when 'user' then v_report.target_id
    when 'message' then (select msg.sender_id from public.messages msg where msg.id = v_report.target_id)
    when 'plan' then (select p.host_id from public.plans p where p.id = v_report.target_id)
  end;

  if p_action = 'hide_content' then
    if v_report.target_type = 'message' then
      update public.messages
         set hidden_at = coalesce(hidden_at, now()), hidden_by = v_caller.id
       where id = v_report.target_id;
    elsif v_report.target_type = 'plan' then
      update public.plans set status = 'cancelled'
       where id = v_report.target_id and status in ('draft', 'published', 'full');
    else
      raise exception 'invalid_input' using errcode = '22023', detail = 'hide_content needs a message or plan';
    end if;
  elsif p_action in ('suspend', 'ban') then
    if v_offender is null then
      raise exception 'user_not_found' using errcode = 'P0002';
    end if;
    perform private.apply_user_status(v_caller, v_offender,
      (case when p_action = 'ban' then 'banned' else 'suspended' end)::public.account_status);
  end if;

  update public.reports
     set status = (case when p_action = 'dismiss' then 'dismissed' else 'actioned' end)::public.report_status,
         handled_by = v_caller.id,
         handled_at = now(),
         resolution_action = p_action,
         resolution_note = v_note
   where id = p_report_id
  returning * into v_report;

  perform private.write_audit(v_caller.id, 'report.' || p_action, 'report', p_report_id,
    jsonb_strip_nulls(jsonb_build_object(
      'target_type', v_report.target_type, 'target_id', v_report.target_id,
      'offender_id', v_offender, 'note', v_note)));
  return v_report;
end;
$$;

create function public.hide_message(p_message_id uuid, p_hidden boolean default true, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_reason text := nullif(btrim(p_reason), '');
begin
  v_caller := private.require_moderator();
  if p_message_id is null or p_hidden is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_message_id and p_hidden are required';
  end if;
  if v_reason is not null and char_length(v_reason) > 1000 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_reason must be at most 1000 characters';
  end if;
  update public.messages
     set hidden_at = case when p_hidden then coalesce(hidden_at, now()) end,
         hidden_by = case when p_hidden then v_caller.id end
   where id = p_message_id;
  if not found then
    raise exception 'message_not_found' using errcode = 'P0002';
  end if;
  perform private.write_audit(v_caller.id, case when p_hidden then 'message.hide' else 'message.unhide' end,
    'message', p_message_id, jsonb_strip_nulls(jsonb_build_object('reason', v_reason)));
end;
$$;

-- Moderation queue with the handling columns (moderators only), newest first within a status.
create function public.list_reports(
  p_status public.report_status default 'open',
  p_limit integer default 50,
  p_before timestamptz default null
)
returns setof public.reports
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_moderator();
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_limit must be 1..200';
  end if;
  return query
  select r.* from public.reports r
  where (p_status is null or r.status = p_status)
    and (p_before is null or r.created_at < p_before)
  order by r.created_at desc, r.id desc
  limit p_limit;
end;
$$;

revoke all on function public.list_reports(public.report_status, integer, timestamptz) from public, anon;
grant execute on function public.list_reports(public.report_status, integer, timestamptz) to authenticated, service_role;

revoke all on function public.moderate_report(uuid, text, text) from public, anon;
revoke all on function public.hide_message(uuid, boolean, text) from public, anon;
grant execute on function public.moderate_report(uuid, text, text) to authenticated, service_role;
grant execute on function public.hide_message(uuid, boolean, text) to authenticated, service_role;

-- =============================================================================================
-- Keyword filter list
-- =============================================================================================
create table public.moderation_terms (
  id uuid primary key default gen_random_uuid(),
  term text not null unique check (char_length(btrim(term)) between 2 and 64 and term = lower(btrim(term))),
  is_active boolean not null default true,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger moderation_terms_set_updated_at before update on public.moderation_terms
  for each row execute function private.set_updated_at();

alter table public.moderation_terms enable row level security;
revoke all on public.moderation_terms from anon, authenticated;
grant select, insert, update, delete on public.moderation_terms to authenticated;

create policy moderation_terms_select_moderator on public.moderation_terms
  for select to authenticated using ((select private.is_moderator()));
create policy moderation_terms_insert_moderator on public.moderation_terms
  for insert to authenticated with check ((select private.is_moderator()));
create policy moderation_terms_update_moderator on public.moderation_terms
  for update to authenticated using ((select private.is_moderator())) with check ((select private.is_moderator()));
create policy moderation_terms_delete_moderator on public.moderation_terms
  for delete to authenticated using ((select private.is_moderator()));

-- First active term found in the text as a whole word/phrase (case-insensitive), or NULL.
create function private.match_moderation_term(p_text text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select t.term
  from public.moderation_terms t
  where t.is_active
    and p_text ~* ('(^|[^[:alnum:]_])'
                   || regexp_replace(t.term, '([.*+?^${}()|\[\]\\])', '\\\1', 'g')
                   || '($|[^[:alnum:]_])')
  order by char_length(t.term) desc, t.term
  limit 1;
$$;

revoke all on function private.match_moderation_term(text) from public, anon;
grant execute on function private.match_moderation_term(text) to authenticated, service_role;

-- =============================================================================================
-- Host verification
-- =============================================================================================
create table public.host_verifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  cnic_front_path text,
  cnic_back_path text,
  selfie_path text,
  status public.verification_status not null default 'pending',
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  reject_reason text check (reject_reason is null or char_length(reject_reason) between 1 and 500),
  files_purged_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint host_verifications_front_path check (cnic_front_path is null or (
    cnic_front_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]{8,64}-front\.(jpg|webp)$'
    and split_part(cnic_front_path, '/', 1) = user_id::text)),
  constraint host_verifications_back_path check (cnic_back_path is null or (
    cnic_back_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]{8,64}-back\.(jpg|webp)$'
    and split_part(cnic_back_path, '/', 1) = user_id::text)),
  constraint host_verifications_selfie_path check (selfie_path is null or (
    selfie_path ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]{8,64}-selfie\.(jpg|webp)$'
    and split_part(selfie_path, '/', 1) = user_id::text)),
  constraint host_verifications_files_present check (
    files_purged_at is not null
    or (cnic_front_path is not null and cnic_back_path is not null and selfie_path is not null)),
  constraint host_verifications_decided_shape check (
    (status = 'pending') = (reviewed_at is null)),
  constraint host_verifications_reject_reason check (status <> 'rejected' or reject_reason is not null)
);

create unique index host_verifications_one_pending_idx on public.host_verifications (user_id) where status = 'pending';
create index host_verifications_queue_idx on public.host_verifications (status, created_at);
create index host_verifications_purge_idx on public.host_verifications (reviewed_at)
  where status <> 'pending' and files_purged_at is null;

create trigger host_verifications_set_updated_at before update on public.host_verifications
  for each row execute function private.set_updated_at();

alter table public.host_verifications enable row level security;
revoke all on public.host_verifications from anon, authenticated;
grant select on public.host_verifications to authenticated;

create policy host_verifications_select_own_or_moderator on public.host_verifications
  for select to authenticated
  using (
    ((select private.is_active_caller()) and user_id = (select auth.uid()))
    or (select private.is_moderator())
  );

-- Storage ------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('host-verifications', 'host-verifications', false, 5242880, array['image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- <user_id>/<random>-front|back|selfie.jpg|webp (nothing else is accepted).
create function private.is_verification_object_name(p_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-]{8,64}-(front|back|selfie)\.(jpg|webp)$', false);
$$;

revoke all on function private.is_verification_object_name(text) from public, anon;
grant execute on function private.is_verification_object_name(text) to authenticated, service_role;

create policy host_verifications_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'host-verifications'
    and private.is_verification_object_name(name)
    and split_part(name, '/', 1) = (select auth.uid())::text
    and (select private.is_active_caller())
  );

-- The owner (the Storage API reads the row back after an upload) and moderators (signed URLs).
-- No update or delete policies: files are replaced by new uploads and purged by the job.
create policy host_verifications_select_own_or_moderator on storage.objects
  for select to authenticated
  using (
    bucket_id = 'host-verifications'
    and (select private.is_active_caller())
    and (split_part(name, '/', 1) = (select auth.uid())::text or (select private.is_moderator()))
  );

-- RPCs ---------------------------------------------------------------------------------------
create function public.submit_host_verification(
  p_cnic_front_path text,
  p_cnic_back_path text,
  p_selfie_path text
)
returns public.host_verifications
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_row public.host_verifications;
  v_prefix text;
begin
  v_caller := private.require_active_caller();
  if v_caller.gender is null or not v_caller.is_18_confirmed then
    raise exception 'profile_incomplete' using errcode = 'P0001';
  end if;
  if v_caller.is_verified_host then
    raise exception 'already_verified' using errcode = 'P0001';
  end if;

  v_prefix := v_caller.id::text || '/';
  if p_cnic_front_path is null or p_cnic_back_path is null or p_selfie_path is null
     or left(p_cnic_front_path, char_length(v_prefix)) <> v_prefix
     or left(p_cnic_back_path, char_length(v_prefix)) <> v_prefix
     or left(p_selfie_path, char_length(v_prefix)) <> v_prefix
     or p_cnic_front_path !~ '-front\.(jpg|webp)$'
     or p_cnic_back_path !~ '-back\.(jpg|webp)$'
     or p_selfie_path !~ '-selfie\.(jpg|webp)$'
     or not private.is_verification_object_name(p_cnic_front_path)
     or not private.is_verification_object_name(p_cnic_back_path)
     or not private.is_verification_object_name(p_selfie_path) then
    raise exception 'invalid_input' using errcode = '22023', detail = 'paths';
  end if;
  if (select count(*) from storage.objects o
       where o.bucket_id = 'host-verifications'
         and o.name in (p_cnic_front_path, p_cnic_back_path, p_selfie_path)) <> 3 then
    raise exception 'file_not_found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.host_verifications h where h.user_id = v_caller.id and h.status = 'pending') then
    raise exception 'verification_pending' using errcode = 'P0001';
  end if;

  perform private.enforce_rate_limit('verification:' || v_caller.id::text, 5, interval '1 day');

  insert into public.host_verifications (user_id, cnic_front_path, cnic_back_path, selfie_path)
  values (v_caller.id, p_cnic_front_path, p_cnic_back_path, p_selfie_path)
  returning * into v_row;
  return v_row;
end;
$$;

create function public.decide_host_verification(p_verification_id uuid, p_approve boolean, p_reason text default null)
returns public.host_verifications
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_row public.host_verifications;
  v_reason text := nullif(btrim(p_reason), '');
begin
  v_caller := private.require_moderator();
  if p_verification_id is null or p_approve is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_verification_id and p_approve are required';
  end if;
  if not p_approve and (v_reason is null or char_length(v_reason) > 500) then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_reason (1..500) is required to reject';
  end if;

  select * into v_row from public.host_verifications h where h.id = p_verification_id for update;
  if not found then
    raise exception 'verification_not_found' using errcode = 'P0002';
  end if;
  if v_row.user_id = v_caller.id then
    raise exception 'forbidden' using errcode = '42501', detail = 'cannot decide your own verification';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;

  update public.host_verifications
     set status = (case when p_approve then 'approved' else 'rejected' end)::public.verification_status,
         reviewed_by = v_caller.id,
         reviewed_at = now(),
         reject_reason = case when p_approve then null else v_reason end
   where id = p_verification_id
  returning * into v_row;

  if p_approve then
    update public.profiles set is_verified_host = true where id = v_row.user_id;
  end if;

  perform private.write_audit(v_caller.id,
    case when p_approve then 'verification.approve' else 'verification.reject' end,
    'host_verification', p_verification_id,
    jsonb_strip_nulls(jsonb_build_object('user_id', v_row.user_id, 'reason', v_reason)));
  return v_row;
end;
$$;

revoke all on function public.submit_host_verification(text, text, text) from public, anon;
revoke all on function public.decide_host_verification(uuid, boolean, text) from public, anon;
grant execute on function public.submit_host_verification(text, text, text) to authenticated, service_role;
grant execute on function public.decide_host_verification(uuid, boolean, text) to authenticated, service_role;

-- =============================================================================================
-- Audit of direct admin/moderator writes through the Data API
-- =============================================================================================
-- Writes the audit row. Callable by API roles (the trigger below runs as the caller), but it only
-- records anything for an active moderator/admin, always as auth.uid(), and skips their own rows.
create function private.audit_admin_row(p_table text, p_op text, p_old jsonb, p_new jsonb)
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
        'is_active', p_new -> 'is_active')), '{}'::jsonb))));
end;
$$;

revoke all on function private.audit_admin_row(text, text, jsonb, jsonb) from public, anon;
grant execute on function private.audit_admin_row(text, text, jsonb, jsonb) to authenticated, service_role;

-- Invoker: is_api_role() must see the API role (definer RPCs write their own audit rows).
create function private.audit_api_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.is_api_role() then
    perform private.audit_admin_row(
      tg_table_name, tg_op,
      case when tg_op <> 'INSERT' then to_jsonb(old) end,
      case when tg_op <> 'DELETE' then to_jsonb(new) end);
  end if;
  return null;
end;
$$;

grant execute on function private.audit_api_write() to authenticated, service_role;

create trigger profiles_audit_api_write after update or delete on public.profiles
  for each row execute function private.audit_api_write();
create trigger plans_audit_api_write after insert or update or delete on public.plans
  for each row execute function private.audit_api_write();
create trigger plan_private_audit_api_write after insert or update or delete on public.plan_private
  for each row execute function private.audit_api_write();
create trigger cities_audit_api_write after insert or update or delete on public.cities
  for each row execute function private.audit_api_write();
create trigger categories_audit_api_write after insert or update or delete on public.categories
  for each row execute function private.audit_api_write();
create trigger interests_audit_api_write after insert or update or delete on public.interests
  for each row execute function private.audit_api_write();
create trigger app_settings_audit_api_write after update on public.app_settings
  for each row execute function private.audit_api_write();
create trigger signup_invites_audit_api_write after insert or update or delete on public.signup_invites
  for each row execute function private.audit_api_write();
create trigger allowed_phone_countries_audit_api_write after insert or update or delete on public.allowed_phone_countries
  for each row execute function private.audit_api_write();
create trigger moderation_terms_audit_api_write after insert or update or delete on public.moderation_terms
  for each row execute function private.audit_api_write();
create trigger crews_audit_api_write after delete on public.crews
  for each row execute function private.audit_api_write();
