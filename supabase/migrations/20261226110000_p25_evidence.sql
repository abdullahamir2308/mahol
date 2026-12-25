-- Phase 2.5, G1 part B, task 3: evidence that outlives an account. Forward-only, additive (expand).
--
-- When a message, plan or profile with an OPEN report is anonymised or deleted, by any route, the
-- minimum a moderator needs is copied to private.moderation_evidence first: the message text, or the
-- plan title and description, the first name, times, and the hashed phone of the person reported.
--  * messages: anonymised (delete_my_account), sender cleared, or deleted (also the cascade when the
--    HOST deletes their account, which removes everyone's messages in their plans).
--  * plans: deleted (host cascade included). profiles: soft-deleted or deleted.
--  * auth.users BEFORE DELETE copies everything of that person first, because the cascade reaches the
--    other tables after the phone is gone.
-- The copying functions are SECURITY DEFINER triggers: the cascade runs as supabase_auth_admin, which
-- may not execute private helpers itself. The first copy wins (a later one could only be poorer).
-- Kept until the target has no open report, and never more than 30 days (§3.5). Moderators read it
-- only through admin_view_evidence, which is audited.

-- Rather fail (and be run again) than queue behind a long transaction. One transaction per file.
set local lock_timeout = '3s';

create table private.moderation_evidence (
  id uuid primary key default gen_random_uuid(),
  target_type public.report_target not null,
  target_id uuid not null,
  -- The person reported: a plain id (their profile may be gone), never a phone.
  offender_id uuid,
  offender_phone_hash bytea check (offender_phone_hash is null or octet_length(offender_phone_hash) = 32),
  offender_was_staff boolean not null default false,
  first_name text,
  message_body text,
  plan_title text,
  plan_description text,
  content_created_at timestamptz,
  plan_starts_at timestamptz,
  captured_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  constraint moderation_evidence_target_key unique (target_type, target_id),
  constraint moderation_evidence_max_30_days check (expires_at <= captured_at + interval '30 days')
);
create index moderation_evidence_expires_idx on private.moderation_evidence (expires_at);

alter table private.moderation_evidence enable row level security;
revoke all on private.moderation_evidence from public, anon, authenticated;

comment on table private.moderation_evidence is
  'Copy of reported content whose original was anonymised or deleted. Until its last open report closes, at most 30 days.';

-- Copies one target if it has an open report and no copy yet. Must run while the original still exists.
create function private.keep_evidence(p_target_type public.report_target, p_target_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message public.messages;
  v_plan public.plans;
  v_offender uuid;
  v_profile public.profiles;
begin
  if not exists (select 1 from public.reports r
                  where r.target_type = p_target_type and r.target_id = p_target_id and r.status = 'open')
     or exists (select 1 from private.moderation_evidence e
                 where e.target_type = p_target_type and e.target_id = p_target_id) then
    return;
  end if;

  if p_target_type = 'message' then
    select * into v_message from public.messages m where m.id = p_target_id;
    -- System lines have no author; an anonymised message has nothing left to keep.
    if not found or v_message.kind <> 'user' or v_message.metadata = '{"anonymised": true}'::jsonb then
      return;
    end if;
    v_offender := v_message.sender_id;
  elsif p_target_type = 'plan' then
    select * into v_plan from public.plans p where p.id = p_target_id;
    if not found then
      return;
    end if;
    v_offender := v_plan.host_id;
  else
    v_offender := p_target_id;
  end if;
  select * into v_profile from public.profiles p where p.id = v_offender;

  insert into private.moderation_evidence (
    target_type, target_id, offender_id, offender_phone_hash, offender_was_staff, first_name,
    message_body, plan_title, plan_description, content_created_at, plan_starts_at)
  values (
    p_target_type, p_target_id, v_offender,
    private.phone_hash((select u.phone from auth.users u where u.id = v_offender)),
    coalesce(v_profile.role in ('moderator', 'admin'), false), v_profile.first_name,
    v_message.body, v_plan.title, v_plan.description,
    case p_target_type when 'message' then v_message.created_at
                       when 'plan' then v_plan.created_at
                       else v_profile.created_at end,
    v_plan.starts_at)
  on conflict (target_type, target_id) do nothing;
end;
$$;

-- Everything with an open report that disappears, or loses its author, with this account.
create function private.keep_user_evidence(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
begin
  -- Lock everything the deletion will take, in the order the cascade takes it, BEFORE looking for reports.
  -- A report being filed right now holds a share lock on its target (reports_lock_target): it is waited
  -- for and then seen here, while the name and phone of this account can still be read. In the cascade
  -- itself it would be too late for those: the auth user is already gone.
  perform 1 from public.profiles p where p.id = p_user_id for update;
  perform 1 from public.plans p where p.host_id = p_user_id order by p.id for update;
  perform 1 from public.messages m
   where m.id in (select s.id from public.messages s where s.sender_id = p_user_id
                  union
                  select h.id from public.messages h join public.plans p on p.id = h.plan_id where p.host_id = p_user_id)
   order by m.id
     for update;
  for v_row in
    select distinct r.target_type, r.target_id
      from public.reports r
      left join public.messages m on r.target_type = 'message' and m.id = r.target_id
      left join public.plans p on p.id = case when r.target_type = 'plan' then r.target_id else m.plan_id end
     where r.status = 'open'
       and ((r.target_type = 'user' and r.target_id = p_user_id)
            or m.sender_id = p_user_id
            or p.host_id = p_user_id)
  loop
    perform private.keep_evidence(v_row.target_type, v_row.target_id);
  end loop;
end;
$$;

-- One trigger function for all four tables; the trigger argument says which target the row is.
create function private.keep_evidence_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and tg_argv[0] = 'user' then
    perform private.keep_user_evidence(old.id);
  else
    perform private.keep_evidence(tg_argv[0]::public.report_target, old.id);
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

revoke all on function private.keep_evidence(public.report_target, uuid) from public, anon, authenticated;
revoke all on function private.keep_user_evidence(uuid) from public, anon, authenticated;
revoke all on function private.keep_evidence_trigger() from public, anon, authenticated;

create trigger messages_keep_evidence_update before update of body, sender_id on public.messages
  for each row
  when (old.kind = 'user' and (new.body is distinct from old.body
                               or (old.sender_id is not null and new.sender_id is null)))
  execute function private.keep_evidence_trigger('message');
create trigger messages_keep_evidence_delete before delete on public.messages
  for each row when (old.kind = 'user') execute function private.keep_evidence_trigger('message');
create trigger plans_keep_evidence before delete on public.plans
  for each row execute function private.keep_evidence_trigger('plan');
create trigger profiles_keep_evidence_soft_delete before update of deleted_at on public.profiles
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function private.keep_evidence_trigger('user');
create trigger profiles_keep_evidence_delete before delete on public.profiles
  for each row execute function private.keep_evidence_trigger('user');
create trigger auth_users_keep_evidence before delete on auth.users
  for each row execute function private.keep_evidence_trigger('user');

-- A report being filed at the same moment as the deletion: the report takes a share lock on its
-- target first, so the deletion waits, then sees the report and keeps the copy. (KEY SHARE is enough
-- for plans, which are only ever deleted, and doesn't hold up join_plan.)
create function private.reports_lock_target()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.target_type = 'message' then
    perform 1 from public.messages m where m.id = new.target_id for share;
  elsif new.target_type = 'plan' then
    perform 1 from public.plans p where p.id = new.target_id for key share;
  else
    perform 1 from public.profiles p where p.id = new.target_id for share;
  end if;
  return new;
end;
$$;

revoke all on function private.reports_lock_target() from public, anon, authenticated;

create trigger reports_lock_target before insert on public.reports
  for each row execute function private.reports_lock_target();

-- Moderators and admins only. Kept copies for the given reports (1..100 ids; reports without a copy
-- are left out). Every copy returned writes an `evidence.view` audit row first. No phone hash comes back:
-- can_ban says whether moderate_report(..., 'ban') has something to act on.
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
  can_ban boolean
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
    join private.moderation_evidence e on e.target_type = r.target_type and e.target_id = r.target_id
   where r.id = any (p_report_ids) and e.expires_at > now();

  return query
  select r.id, e.target_type, e.target_id, e.offender_id, e.first_name, e.message_body, e.plan_title,
         e.plan_description, e.content_created_at, e.plan_starts_at, e.captured_at, e.expires_at,
         p.id is null or p.deleted_at is not null,
         p.id is not null or e.offender_phone_hash is not null
    from public.reports r
    join private.moderation_evidence e on e.target_type = r.target_type and e.target_id = r.target_id
    left join public.profiles p on p.id = e.offender_id
   where r.id = any (p_report_ids) and e.expires_at > now()
   order by r.created_at desc, r.id;
end;
$$;

revoke all on function public.admin_view_evidence(uuid[]) from public, anon;
grant execute on function public.admin_view_evidence(uuid[]) to authenticated, service_role;

-- Hourly. Deletes copies whose target has no open report left, and any copy that would pass its
-- 30 days before the next run (so it is never kept longer than that).
create function private.purge_evidence(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from private.moderation_evidence e
   where e.expires_at <= p_now + interval '1 hour'
      or not exists (select 1 from public.reports r
                      where r.target_type = e.target_type and r.target_id = e.target_id and r.status = 'open');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.purge_evidence(timestamptz) from public, anon, authenticated;

select cron.schedule('mahol-purge-evidence', '47 * * * *', 'select private.purge_evidence()');
