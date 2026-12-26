-- Phase 2.5, G5 review fixes 3 and 4. Forward-only (expand).
--
-- 3. enqueue_notification dropped every notice about a plan whose host isn't active. So when the host was
--    suspended or banned before their plan was hidden, the members never got plan_removed, and the sender
--    of a hidden message in it never got moderation_message_hidden. Those two types skip the host check
--    now. Everything else in the function is unchanged: the recipient must be active, the audience must
--    fit, and nothing goes to someone in a block with the host.
-- 4. A version named draft... can't be marked as reviewed text, which would unlock public sign-up.
set local lock_timeout = '3s';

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

-- =============================================================================================
-- Legal text: a draft is always a placeholder
-- =============================================================================================
-- The function's callers get a clear error; the check holds for a direct update as well.
alter table public.legal_document_sets
  add constraint legal_document_sets_draft_is_placeholder
  check (is_placeholder or version !~ '^draft') not valid;
alter table public.legal_document_sets validate constraint legal_document_sets_draft_is_placeholder;

create or replace function private.publish_legal_version(p_version text, p_is_placeholder boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_version is null or p_is_placeholder is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_version and p_is_placeholder are required';
  end if;
  if not p_is_placeholder and p_version ~* '^\s*draft' then
    raise exception 'legal_draft_version' using errcode = '22023',
      detail = 'a version that starts with "draft" is a placeholder; give the reviewed text a version of its own, such as 2027-01';
  end if;
  insert into public.legal_document_sets (version, is_placeholder) values (p_version, p_is_placeholder)
  on conflict (version) do update set is_placeholder = excluded.is_placeholder;
  update public.app_settings set legal_version = p_version where id;
end;
$$;
