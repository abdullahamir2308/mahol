-- Phase 2 schema v2 (W2.1), part 8: database events -> private.enqueue_notification (Wave 1
-- contract) and chat system messages. Forward-only, additive (expand).
--
-- Payloads carry ids (plan_id, member_id, crew_id, report_id, verification_id, actor_id).
-- enqueue_notification adds plan_title, actor_name (first name + last initial) and crew_name per
-- recipient (W2.2 templates); the notify function loads anything else with the service role. enqueue_notification drops anything the recipient may not see (audience, blocks, inactive
-- host or recipient), so these triggers don't repeat those checks.
--
--  plan_members  requested (new or re-join)          -> host: request_received
--                requested -> approved               -> member: request_approved
--                requested -> declined               -> member: request_declined
--                waitlisted -> approved/requested    -> member: waitlist_promoted
--                becomes approved / leaves approved  -> chat system message member_joined / member_left
--  plans         -> cancelled                        -> members (requested/approved/waitlisted): plan_cancelled
--                -> completed                        -> approved members not marked no-show: rate_plan
--                title/time/area change (live plan)  -> approved members: plan_updated
--                crew plan published                 -> crew members: crew_invite (with plan_id)
--  plan_private  meeting point / maps link change    -> approved members: plan_updated
--  follows       insert                              -> followee: new_follower
--  crew_members  insert (member)                     -> member: crew_invite
--  messages      user message                        -> host + approved members except sender: chat_message
--  host_verifications pending -> decided             -> user: verification_decided
--  reports       -> actioned                         -> reporter: report_actioned

-- =============================================================================================
-- plan_members
-- =============================================================================================
create function private.plan_members_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.plans;
  v_old_status public.member_status := case when tg_op = 'UPDATE' then old.status end;
  v_payload jsonb;
begin
  if new.role <> 'member' or v_old_status is not distinct from new.status then
    return null;
  end if;
  select * into v_plan from public.plans p where p.id = new.plan_id;
  v_payload := jsonb_build_object('plan_id', new.plan_id, 'plan_title', v_plan.title,
                                  'member_id', new.id);

  if new.status = 'requested' and (v_old_status is null or v_old_status = 'cancelled') then
    perform private.enqueue_notification(v_plan.host_id, 'request_received',
      v_payload || jsonb_build_object('actor_id', new.user_id));
  elsif v_old_status = 'waitlisted' and new.status in ('approved', 'requested') then
    perform private.enqueue_notification(new.user_id, 'waitlist_promoted',
      v_payload || jsonb_build_object('status', new.status));
  elsif v_old_status = 'requested' and new.status = 'approved' then
    perform private.enqueue_notification(new.user_id, 'request_approved',
      v_payload || jsonb_build_object('actor_id', v_plan.host_id));
  elsif v_old_status = 'requested' and new.status = 'declined' then
    perform private.enqueue_notification(new.user_id, 'request_declined',
      v_payload || jsonb_build_object('actor_id', v_plan.host_id));
  end if;

  if new.status = 'approved' then
    perform private.post_system_message(new.plan_id, 'member_joined', jsonb_build_object('user_id', new.user_id));
  elsif v_old_status = 'approved' and new.status in ('cancelled', 'removed') then
    perform private.post_system_message(new.plan_id, 'member_left', jsonb_build_object('user_id', new.user_id));
  end if;
  return null;
end;
$$;

create trigger plan_members_notify after insert or update of status on public.plan_members
  for each row execute function private.plan_members_notify();

-- =============================================================================================
-- plans
-- =============================================================================================
create function private.plans_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payload jsonb := jsonb_build_object('plan_id', new.id, 'actor_id', new.host_id);
  v_changed text[];
  v_row record;
begin
  if tg_op = 'UPDATE' and new.status = 'cancelled' and old.status in ('published', 'full') then
    for v_row in
      select m.user_id from public.plan_members m
      where m.plan_id = new.id and m.role = 'member' and m.status in ('requested', 'approved', 'waitlisted')
    loop
      perform private.enqueue_notification(v_row.user_id, 'plan_cancelled', v_payload);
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

create trigger plans_notify after insert or update on public.plans
  for each row execute function private.plans_notify();

create function private.plan_private_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.plans;
  v_row record;
begin
  if new.meeting_point_text is not distinct from old.meeting_point_text
     and new.maps_url is not distinct from old.maps_url then
    return null;
  end if;
  select * into v_plan from public.plans p where p.id = new.plan_id;
  if v_plan.status not in ('published', 'full') then
    return null;
  end if;
  for v_row in
    select m.user_id from public.plan_members m
    where m.plan_id = new.plan_id and m.role = 'member' and m.status = 'approved'
  loop
    perform private.enqueue_notification(v_row.user_id, 'plan_updated',
      jsonb_build_object('plan_id', v_plan.id, 'plan_title', v_plan.title,
                         'changed', jsonb_build_array('meeting_point')));
  end loop;
  return null;
end;
$$;

create trigger plan_private_notify after update on public.plan_private
  for each row execute function private.plan_private_notify();

-- =============================================================================================
-- follows, crews
-- =============================================================================================
create function private.follows_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.enqueue_notification(new.followee_id, 'new_follower',
    jsonb_build_object('actor_id', new.follower_id));
  return null;
end;
$$;

create trigger follows_notify after insert on public.follows
  for each row execute function private.follows_notify();

create function private.crew_members_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_crew public.crews;
begin
  if new.role <> 'member' then
    return null;
  end if;
  select * into v_crew from public.crews c where c.id = new.crew_id;
  perform private.enqueue_notification(new.user_id, 'crew_invite',
    jsonb_strip_nulls(jsonb_build_object('crew_id', v_crew.id, 'crew_name', v_crew.name,
                                         'actor_id', v_crew.owner_id)));
  return null;
end;
$$;

create trigger crew_members_notify after insert on public.crew_members
  for each row execute function private.crew_members_notify();

-- =============================================================================================
-- messages
-- =============================================================================================
create function private.messages_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan public.plans;
  v_row record;
begin
  if new.kind <> 'user' or new.hidden_at is not null then
    return null;
  end if;
  select * into v_plan from public.plans p where p.id = new.plan_id;
  for v_row in
    select m.user_id from public.plan_members m
    where m.plan_id = new.plan_id and m.status = 'approved'
      and m.user_id is distinct from new.sender_id
  loop
    perform private.enqueue_notification(v_row.user_id, 'chat_message',
      jsonb_strip_nulls(jsonb_build_object('plan_id', v_plan.id, 'plan_title', v_plan.title,
                                           'message_id', new.id, 'actor_id', new.sender_id)));
  end loop;
  return null;
end;
$$;

create trigger messages_notify after insert on public.messages
  for each row execute function private.messages_notify();

-- =============================================================================================
-- verification, reports
-- =============================================================================================
create function private.host_verifications_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'pending' and new.status <> 'pending' then
    perform private.enqueue_notification(new.user_id, 'verification_decided',
      jsonb_build_object('verification_id', new.id, 'status', new.status));
  end if;
  return null;
end;
$$;

create trigger host_verifications_notify after update of status on public.host_verifications
  for each row execute function private.host_verifications_notify();

create function private.reports_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'open' and new.status = 'actioned' and new.reporter_id is not null then
    perform private.enqueue_notification(new.reporter_id, 'report_actioned',
      jsonb_build_object('report_id', new.id, 'target_type', new.target_type));
  end if;
  return null;
end;
$$;

create trigger reports_notify after update of status on public.reports
  for each row execute function private.reports_notify();
