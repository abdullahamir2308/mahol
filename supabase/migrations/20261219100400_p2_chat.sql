-- Phase 2 schema v2 (W2.1), part 5: plan chat. Forward-only, additive (expand).
--
--  * public.messages: members-only chat (docs/00-overview.md §3.5). Readable and writable only by
--    the host and approved members (private.is_approved_member re-checks the audience and that the
--    host is active), from publication until 14 days after the plan ends (ends_at, or starts_at
--    when there is no end). Posting also needs a published, full or completed plan.
--  * Hidden messages (hidden_at) are invisible to everyone but moderators. Messages from (and
--    system messages about) someone in a block relationship with the viewer are invisible.
--  * Moderators read only messages that are flagged or reported (review context), never whole
--    chats.
--  * Inserts by API callers: sender_id, kind, created_at and the moderation columns are set by
--    the database; 10 messages per minute per user (`rate_limited`, HTTP 429). Clients may send
--    their own uuid as id, so a resend after a dropped connection is idempotent (23505 = sent).
--  * Keyword filter: a message matching an active moderation_terms entry is stored and delivered
--    as usual, with flagged_at/flag_reason set and an open `keyword_filter` report for review.
--  * System messages (kind = system, no sender): body is an event key (member_joined,
--    member_left, plan_starting_soon) and metadata carries ids; the app renders the text.
--  * Realtime: messages is added to the supabase_realtime publication. Realtime applies the
--    messages SELECT policy per subscriber, so the rules above hold for live updates too.

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.plans (id) on delete cascade,
  sender_id uuid references public.profiles (id) on delete set null,
  kind public.message_kind not null default 'user',
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object' and octet_length(metadata::text) <= 2048),
  hidden_at timestamptz,
  hidden_by uuid references public.profiles (id) on delete set null,
  flagged_at timestamptz,
  flag_reason text check (flag_reason is null or char_length(flag_reason) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index messages_plan_created_idx on public.messages (plan_id, created_at desc, id desc);
create index messages_sender_idx on public.messages (sender_id, created_at desc);
create index messages_flagged_idx on public.messages (flagged_at) where flagged_at is not null;

create trigger messages_set_updated_at before update on public.messages
  for each row execute function private.set_updated_at();

-- =============================================================================================
-- Access helpers
-- =============================================================================================
-- Host or approved member of a non-draft plan, within 14 days after its end.
create function private.can_read_chat(p_plan_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (private.is_plan_host(p_plan_id) or private.is_approved_member(p_plan_id))
     and exists (
       select 1 from public.plans p
       where p.id = p_plan_id
         and p.status <> 'draft'
         and now() <= coalesce(p.ends_at, p.starts_at) + interval '14 days');
$$;

create function private.can_post_chat(p_plan_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.can_read_chat(p_plan_id)
     and exists (
       select 1 from public.plans p
       where p.id = p_plan_id and p.status in ('published', 'full', 'completed'));
$$;

revoke all on function private.can_read_chat(uuid) from public, anon;
revoke all on function private.can_post_chat(uuid) from public, anon;
grant execute on function private.can_read_chat(uuid) to authenticated, service_role;
grant execute on function private.can_post_chat(uuid) to authenticated, service_role;

-- Flagged or reported: what a moderator may read.
create function private.message_under_review(p_message_id uuid, p_flagged_at timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_flagged_at is not null
      or exists (select 1 from public.reports r where r.target_type = 'message' and r.target_id = p_message_id);
$$;

revoke all on function private.message_under_review(uuid, timestamptz) from public, anon;
grant execute on function private.message_under_review(uuid, timestamptz) to authenticated, service_role;

-- =============================================================================================
-- Triggers
-- =============================================================================================
-- Invoker: private.is_api_role() must see the API role.
create function private.messages_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_term text;
begin
  if private.is_api_role() then
    new.sender_id := (select auth.uid());
    new.kind := 'user';
    new.metadata := '{}'::jsonb;
    new.hidden_at := null;
    new.hidden_by := null;
    new.created_at := now();
    new.body := btrim(new.body);
    -- Abuse limit: 10 messages per minute per user (§3.5, W2.3).
    perform private.enforce_rate_limit('msg:' || (select auth.uid())::text, 10, interval '1 minute');
  end if;
  new.flagged_at := null;
  new.flag_reason := null;
  if new.kind = 'user' then
    v_term := private.match_moderation_term(new.body);
    if v_term is not null then
      new.flagged_at := now();
      new.flag_reason := left('keyword:' || v_term, 100);
    end if;
  end if;
  return new;
end;
$$;

create trigger messages_before_insert before insert on public.messages
  for each row execute function private.messages_before_insert();

-- Clients have no UPDATE grant; moderation columns change only through hide_message /
-- moderate_report (definer). Nothing else about a message changes after it is sent.
create function private.messages_before_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- sender_id may only become NULL (the FK, when an account is deleted).
  if (new.id, new.plan_id, new.kind, new.body, new.metadata, new.created_at)
       is distinct from (old.id, old.plan_id, old.kind, old.body, old.metadata, old.created_at)
     or (new.sender_id is distinct from old.sender_id and new.sender_id is not null) then
    raise exception 'protected_column' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger messages_before_update before update on public.messages
  for each row execute function private.messages_before_update();

-- Flagged messages open a review report.
create function private.messages_after_insert_flag()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.flagged_at is not null then
    insert into public.reports (reporter_id, target_type, target_id, reason, details)
    values (null, 'message', new.id, 'keyword_filter', new.flag_reason)
    on conflict do nothing;
  end if;
  return null;
end;
$$;

create trigger messages_after_insert_flag after insert on public.messages
  for each row execute function private.messages_after_insert_flag();

create function private.post_system_message(p_plan_id uuid, p_event text, p_metadata jsonb default '{}'::jsonb)
returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into public.messages (plan_id, sender_id, kind, body, metadata)
  values (p_plan_id, null, 'system', p_event, coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('event', p_event))
  returning id;
$$;

revoke all on function private.post_system_message(uuid, text, jsonb) from public, anon, authenticated;

-- =============================================================================================
-- RLS
-- =============================================================================================
alter table public.messages enable row level security;
revoke all on public.messages from anon, authenticated;
grant select, insert on public.messages to authenticated;

create policy messages_select_members on public.messages
  for select to authenticated
  using (
    (
      private.can_read_chat(plan_id)
      and hidden_at is null
      and (sender_id is null or sender_id <> all ((select private.blocked_user_ids())::uuid[]))
      and (metadata ->> 'user_id' is null
           or (metadata ->> 'user_id')::uuid <> all ((select private.blocked_user_ids())::uuid[]))
    )
    or ((select private.is_moderator()) and private.message_under_review(id, flagged_at))
  );

create policy messages_insert_members on public.messages
  for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and kind = 'user'
    and private.can_post_chat(plan_id)
  );

-- =============================================================================================
-- Realtime (RLS-respecting)
-- =============================================================================================
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages') then
    alter publication supabase_realtime add table public.messages;
  end if;
end;
$$;
