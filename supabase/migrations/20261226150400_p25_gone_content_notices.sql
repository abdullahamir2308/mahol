-- Phase 2.5, G5: found by the journey tests. Forward-only, additive (expand).
--
-- 1. "Hide content" on a message or plan that is gone (the host deleted their account, and with it the
--    chat) closed the report but told nobody: the notice came from a trigger on a row that no longer
--    exists. moderate_report now tells the author itself, when their account is active, with the plan's
--    title from the kept copy. The payload has no plan_id, so the notice links to no missing page.
--    For that a message's copy keeps the title of its plan, and whether it was already hidden.
--    Warn, suspend and ban already use the author named in the copy.
-- 2. admin_evidence_status: is there still a copy? So the console can stop offering one that was removed.
set local lock_timeout = '3s';

alter table private.moderation_evidence add column content_hidden_at timestamptz;
comment on column private.moderation_evidence.content_hidden_at is
  'When a moderator hid it, before or after it was gone (for a plan also: it was already cancelled). The author is told once.';

-- As in 20261226110000, plus the plan title and hidden state of a message.
create or replace function private.keep_evidence(p_target_type public.report_target, p_target_id uuid)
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
  v_hidden_at timestamptz;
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
    v_hidden_at := v_message.hidden_at;
    select p.title into v_plan.title from public.plans p where p.id = v_message.plan_id;
  elsif p_target_type = 'plan' then
    select * into v_plan from public.plans p where p.id = p_target_id;
    if not found then
      return;
    end if;
    v_offender := v_plan.host_id;
    -- Cancelled already: like the live plan, taking it down again tells nobody.
    v_hidden_at := case when v_plan.status = 'cancelled' then now() end;
  else
    v_offender := p_target_id;
  end if;
  select * into v_profile from public.profiles p where p.id = v_offender;

  insert into private.moderation_evidence (
    target_type, target_id, offender_id, offender_phone_hash, offender_was_staff, first_name,
    message_body, plan_title, plan_description, content_created_at, plan_starts_at, content_hidden_at)
  values (
    p_target_type, p_target_id, v_offender,
    private.phone_hash((select u.phone from auth.users u where u.id = v_offender)),
    coalesce(v_profile.role in ('moderator', 'admin'), false), v_profile.first_name,
    v_message.body, v_plan.title, v_plan.description,
    case p_target_type when 'message' then v_message.created_at
                       when 'plan' then v_plan.created_at
                       else v_profile.created_at end,
    v_plan.starts_at, v_hidden_at)
  on conflict (target_type, target_id) do nothing;
end;
$$;

create or replace function private.keep_evidence_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_message_id uuid;
begin
  if tg_op = 'DELETE' and tg_argv[0] = 'user' then
    perform private.keep_user_evidence(old.id);
  else
    perform private.keep_evidence(tg_argv[0]::public.report_target, old.id);
    -- A plan deleted by itself: its reported messages go with it, after the title can still be read here.
    if tg_op = 'DELETE' and tg_argv[0] = 'plan' then
      for v_message_id in
        select m.id from public.messages m
          join public.reports r on r.target_type = 'message' and r.target_id = m.id and r.status = 'open'
         where m.plan_id = old.id
      loop
        perform private.keep_evidence('message', v_message_id);
      end loop;
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- As in 20261226150300, plus the plan title of a notice without a plan, and no link to a hidden plan.
create or replace function private.enqueue_notification(p_user_id uuid, p_type text, p_payload jsonb default '{}'::jsonb)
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

  -- Never tell someone about a plan they may not see (audience, blocks, inactive host). Except: Mahol took
  -- the plan or their message down. They must hear that also when the host was suspended or banned first.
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
      or (not private.is_active_user(v_plan.host_id)
          and p_type not in ('plan_removed', 'moderation_message_hidden'))) then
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
  -- One exception: a notice about content whose plan is gone names it from the kept copy (moderate_report).
  v_payload := case
    when v_plan_id is null and p_type in ('moderation_message_hidden', 'moderation_plan_hidden')
      then v_payload - 'actor_name' - 'crew_name'
    else v_payload - 'plan_title' - 'actor_name' - 'crew_name' end;
  if v_plan_id is not null then
    v_payload := v_payload || jsonb_build_object('plan_title', v_plan.title);
    -- The plan of an inactive host is hidden from everyone else (plans_select_visible), and its chat with
    -- it: name it, but don't link to it.
    if p_type = 'moderation_message_hidden' and not private.is_active_user(v_plan.host_id) then
      v_payload := v_payload - 'plan_id';
    end if;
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

-- As in 20261226110100, plus the notice about content that is gone. The copy is locked after the report,
-- and nothing waits for a report while it holds a copy, so the order can't deadlock.
create or replace function public.moderate_report(p_report_id uuid, p_action text, p_note text default null)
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
  v_evidence private.moderation_evidence;
  v_hidden_host uuid;
  v_linked_ban text;
  v_gone boolean := false;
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
  -- The original (or its author) may be gone: the kept copy says who it was.
  select * into v_evidence from private.moderation_evidence e
   where e.target_type = v_report.target_type and e.target_id = v_report.target_id and e.expires_at > now()
     for update;
  v_offender := coalesce(v_offender, v_evidence.offender_id);

  if p_action = 'hide_content' then
    if v_report.target_type = 'message' then
      update public.messages
         set hidden_at = coalesce(hidden_at, now()), hidden_by = v_caller.id
       where id = v_report.target_id;
      v_gone := not found;
    elsif v_report.target_type = 'plan' then
      update public.plans set status = 'cancelled'
       where id = v_report.target_id and status in ('draft', 'published', 'full')
      returning host_id into v_hidden_host;
      -- Members are told by plans_notify (plan_removed). A plan of the moderator's own is theirs to cancel.
      if v_hidden_host <> v_caller.id and private.moderation_notices_on() then
        perform private.enqueue_notification(v_hidden_host, 'moderation_plan_hidden',
          jsonb_build_object('plan_id', v_report.target_id));
      end if;
      v_gone := not exists (select 1 from public.plans p where p.id = v_report.target_id);
    else
      raise exception 'invalid_input' using errcode = '22023', detail = 'hide_content needs a message or plan';
    end if;
    -- The message or plan is gone, so no trigger tells its author. No plan_id: there is nothing to link to.
    -- Once per copy, and not when it was already taken down while it was there.
    if v_gone and v_evidence.id is not null and v_evidence.content_hidden_at is null then
      update private.moderation_evidence e set content_hidden_at = now() where e.id = v_evidence.id;
      if v_offender <> v_caller.id and private.moderation_notices_on() then
        perform private.enqueue_notification(v_offender,
          case v_report.target_type when 'message' then 'moderation_message_hidden' else 'moderation_plan_hidden' end,
          jsonb_strip_nulls(jsonb_build_object('plan_title', v_evidence.plan_title)));
      end if;
    end if;
  elsif p_action in ('suspend', 'ban') then
    if v_offender is null then
      raise exception 'user_not_found' using errcode = 'P0002';
    end if;
    if p_action = 'ban' and v_evidence.offender_phone_hash is not null
       and not exists (select 1 from public.profiles p where p.id = v_offender) then
      -- The account is gone: ban from the kept hash (same staff rule as apply_user_status).
      if v_evidence.offender_was_staff and v_caller.role <> 'admin' then
        raise exception 'forbidden' using errcode = '42501', detail = 'staff accounts need an admin';
      end if;
      v_linked_ban := private.ban_deleted_account(
        v_caller, v_evidence.offender_phone_hash, p_report_id, v_offender);
    else
      perform private.apply_user_status(v_caller, v_offender,
        (case when p_action = 'ban' then 'banned' else 'suspended' end)::public.account_status);
    end if;
  elsif p_action = 'warn' and v_offender is not null and private.moderation_notices_on() then
    perform private.enqueue_notification(v_offender, 'moderation_warning', '{}'::jsonb);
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
      'offender_id', v_offender, 'note', v_note, 'linked_ban', v_linked_ban)));
  return v_report;
end;
$$;

-- Moderators and admins only. For each of the given reports (1..200 ids): is a kept copy still there? No
-- content, so not audited; admin_view_evidence opens one and is.
create function public.admin_evidence_status(p_report_ids uuid[])
returns table (report_id uuid, kept boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_moderator();
  if p_report_ids is null or cardinality(p_report_ids) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_report_ids must have 1..200 ids';
  end if;
  return query
  select r.id,
         exists (select 1 from private.report_snapshots s where s.report_id = r.id and s.expires_at > now())
         or exists (select 1 from private.moderation_evidence e
                     where e.target_type = r.target_type and e.target_id = r.target_id and e.expires_at > now())
    from public.reports r
   where r.id = any (p_report_ids);
end;
$$;

revoke all on function public.admin_evidence_status(uuid[]) from public, anon;
grant execute on function public.admin_evidence_status(uuid[]) to authenticated, service_role;
