-- Phase 2.5, G1 part B, tasks 3 and 4: moderation notices, and "ban" on a deleted account.
--
--  * New types (§5A.3): moderation_warning {} , moderation_message_hidden {plan_id},
--    moderation_plan_hidden {plan_id} (host), plan_removed {plan_id} (members, instead of plan_cancelled
--    when Mahol takes a plan down). enqueue_notification adds plan_title. Payloads never hold the
--    reporter, the moderator, their note, or that there was a report.
--  * OFF by default: app_settings.moderation_notices. While it is off everything is exactly as before.
--    G4 turns it on in a migration, together with the templates:
--      update public.app_settings set moderation_notices = true;
--  * Suspended and banned people get no notification (enqueue_notification drops inactive people):
--    the web app shows them a screen from get_my_account_status (next migration).
--  * moderate_report(..., 'ban') works when the account is gone: it blocks the number from the hash
--    kept with the evidence. If the person has already joined again with that number, the new account is
--    banned too (app_settings.ban_linked_accounts, on by default; see moderate_report below).
-- The notifications.type check gets the new types in its own file, 20261226110150.

-- Rather fail (and be run again) than queue behind a long transaction. One transaction per file.
set local lock_timeout = '3s';

alter table public.app_settings add column moderation_notices boolean not null default false;
comment on column public.app_settings.moderation_notices is
  'Send moderation_* and plan_removed notifications. Off until the notify templates exist (Phase 2.5 G4). Not writable through the API.';

-- A working default chosen by Claude, not a decision by Abdullah (docs/DECISIONS.md, 2026-12-26). Admins
-- change it through the API (the existing admin-only policies; changes are audited), without a migration.
alter table public.app_settings add column ban_linked_accounts boolean not null default true;
comment on column public.app_settings.ban_linked_accounts is
  'Banning a person whose account was deleted also bans the live account that now uses the same number. Off: only the number is blocked.';
grant update (ban_linked_accounts) on public.app_settings to authenticated;

create function private.moderation_notices_on()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.moderation_notices from public.app_settings s where s.id), false);
$$;

revoke all on function private.moderation_notices_on() from public, anon, authenticated;

-- =============================================================================================
-- Message hidden -> its sender (moderate_report and hide_message both set hidden_at)
-- =============================================================================================
create function private.messages_hidden_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.moderation_notices_on() then
    perform private.enqueue_notification(new.sender_id, 'moderation_message_hidden',
      jsonb_build_object('plan_id', new.plan_id));
  end if;
  return null;
end;
$$;

revoke all on function private.messages_hidden_notify() from public, anon, authenticated;

create trigger messages_hidden_notify after update of hidden_at on public.messages
  for each row
  when (old.hidden_at is null and new.hidden_at is not null and new.kind = 'user' and new.sender_id is not null)
  execute function private.messages_hidden_notify();

-- =============================================================================================
-- plans_notify: plan_removed instead of plan_cancelled when Mahol cancels (the rest is unchanged)
-- =============================================================================================
create or replace function private.plans_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb := jsonb_build_object('plan_id', new.id, 'actor_id', new.host_id);
  v_changed text[];
  v_row record;
  v_type text := 'plan_cancelled';
begin
  if tg_op = 'UPDATE' and new.status = 'cancelled' and old.status in ('published', 'full') then
    -- Taken down by Mahol (moderate_report, or an admin's direct update of someone else's plan):
    -- members must not read "The host cancelled". No actor in the payload.
    if private.moderation_notices_on()
       and (select auth.uid()) is distinct from new.host_id and private.is_moderator() then
      v_type := 'plan_removed';
      v_payload := jsonb_build_object('plan_id', new.id);
    end if;
    for v_row in
      select m.user_id from public.plan_members m
      where m.plan_id = new.id and m.role = 'member' and m.status in ('requested', 'approved', 'waitlisted')
    loop
      perform private.enqueue_notification(v_row.user_id, v_type, v_payload);
    end loop;
    return null;
  end if;

  if tg_op = 'UPDATE' and new.status = 'completed' and old.status in ('published', 'full') then
    for v_row in
      select m.user_id from public.plan_members m
      where m.plan_id = new.id and m.role = 'member' and m.status = 'approved'
        and m.attended is distinct from false
    loop
      perform private.enqueue_notification(v_row.user_id, 'rate_plan', v_payload);
    end loop;
    return null;
  end if;

  if tg_op = 'UPDATE' and new.status in ('published', 'full') and old.status in ('published', 'full') then
    v_changed := array_remove(array[
      case when new.title is distinct from old.title then 'title' end,
      case when new.starts_at is distinct from old.starts_at then 'starts_at' end,
      case when new.ends_at is distinct from old.ends_at then 'ends_at' end,
      case when new.area_name is distinct from old.area_name then 'area_name' end,
      case when new.location is distinct from old.location then 'location' end], null);
    if cardinality(v_changed) > 0 then
      for v_row in
        select m.user_id from public.plan_members m
        where m.plan_id = new.id and m.role = 'member' and m.status = 'approved'
      loop
        perform private.enqueue_notification(v_row.user_id, 'plan_updated',
          v_payload || jsonb_build_object('changed', to_jsonb(v_changed)));
      end loop;
    end if;
  end if;

  -- A crew plan going live: invite the crew first.
  if new.crew_id is not null and new.status in ('published', 'full')
     and (tg_op = 'INSERT' or old.status = 'draft') then
    for v_row in
      select cm.user_id from public.crew_members cm
      where cm.crew_id = new.crew_id and cm.user_id <> new.host_id
    loop
      perform private.enqueue_notification(v_row.user_id, 'crew_invite',
        v_payload || jsonb_build_object('crew_id', new.crew_id, 'actor_id', new.host_id));
    end loop;
  end if;
  return null;
end;
$$;

-- =============================================================================================
-- Ban a person whose account is gone, from the hash kept with the evidence
-- =============================================================================================
-- Always blocks the number. With app_settings.ban_linked_accounts it also bans the live account that uses
-- the number now, through apply_user_status like any other ban, so an admin undoes it the usual way:
-- set_user_status(<linked account>, 'active') restores the account and lifts the block. Staff accounts and
-- the acting moderator are never banned this way. Returns what happened, for the audit row of the report:
-- banned | already_banned | none | off | skipped_staff | skipped_self | unavailable (no hash key).
-- Callers check the moderator. Reads every auth.users phone once: fine for a rare moderator action.
create function private.ban_deleted_account(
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

revoke all on function private.ban_deleted_account(public.profiles, bytea, uuid, uuid) from public, anon, authenticated;

-- =============================================================================================
-- moderate_report: warn and hide notices, ban from kept evidence (the rest is unchanged)
-- =============================================================================================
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
   where e.target_type = v_report.target_type and e.target_id = v_report.target_id and e.expires_at > now();
  v_offender := coalesce(v_offender, v_evidence.offender_id);

  if p_action = 'hide_content' then
    if v_report.target_type = 'message' then
      update public.messages
         set hidden_at = coalesce(hidden_at, now()), hidden_by = v_caller.id
       where id = v_report.target_id;
    elsif v_report.target_type = 'plan' then
      update public.plans set status = 'cancelled'
       where id = v_report.target_id and status in ('draft', 'published', 'full')
      returning host_id into v_hidden_host;
      -- Members are told by plans_notify (plan_removed). A plan of the moderator's own is theirs to cancel.
      if v_hidden_host <> v_caller.id and private.moderation_notices_on() then
        perform private.enqueue_notification(v_hidden_host, 'moderation_plan_hidden',
          jsonb_build_object('plan_id', v_report.target_id));
      end if;
    else
      raise exception 'invalid_input' using errcode = '22023', detail = 'hide_content needs a message or plan';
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
