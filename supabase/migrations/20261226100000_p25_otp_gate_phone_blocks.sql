-- Phase 2.5, G1 part A (docs/phases/phase-2.5.md): one-time SMS send allowances and the phone ban
-- list. Forward-only, additive (expand): the running web app and private.hook_send_sms are unchanged.
--
--  1. Phone hashing. Phones are stored only as HMAC-SHA256 under a random key that this migration
--     generates inside Vault (`phone_hash_key`). A plain hash would not do: every Pakistani mobile
--     number can be tried in minutes. Nobody sees or handles the key. LOSING IT EMPTIES THE BAN LIST
--     (old hashes match nothing). Recovery: packages/db/README.md, "Phone hash key".
--  2. Send allowance. /auth/otp (service role) writes one allowance per phone after its own checks;
--     the Send SMS hook (service role, G3) uses it up. A direct call to Supabase Auth has none, so
--     nothing is sent. private.hook_send_sms stays for local and CI.
--  3. Phone ban list. A ban blocks the number until an admin lifts it; a suspended person who deletes
--     their account stays blocked for 90 days. private.hook_before_user_created answers phone_blocked.
--
-- Policy refusals are returned as jsonb ({"allowed": false, "reason": ...}), never raised. No error
-- message, audit row or table here contains a phone number.

-- This file adds triggers to profiles and auth.users. Rather fail (and be run again) than queue behind
-- a long transaction and hold up everyone after it. Effective: the runner puts a file in one transaction.
set local lock_timeout = '3s';

-- =============================================================================================
-- 1. Phone hash key and hashing
-- =============================================================================================
-- Creates the key only when there is none. Returns true when it created one. Never returns the key.
create function private.ensure_phone_hash_key()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('phone_hash_key', 0));
  if private.vault_secret('phone_hash_key') is not null then
    return false;
  end if;
  perform vault.create_secret(
    encode(extensions.gen_random_bytes(32), 'hex'),
    'phone_hash_key',
    'HMAC key for hashed phones (ban list, send allowances). Losing it empties the ban list.');
  return true;
end;
$$;

-- HMAC-SHA256 of the phone's digits ("+92..." and "92..." give the same hash). NULL when the input
-- is not an E.164 number or the key is missing; callers decide what NULL means (the gates refuse).
create function private.phone_hash(p_phone text)
returns bytea
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '^\+', '');
  v_key text;
begin
  if v_digits !~ '^[1-9][0-9]{7,14}$' then
    return null;
  end if;
  v_key := private.vault_secret('phone_hash_key');
  if v_key is null then
    return null;
  end if;
  return extensions.hmac(convert_to(v_digits, 'UTF8'), convert_to(v_key, 'UTF8'), 'sha256');
end;
$$;

revoke all on function private.ensure_phone_hash_key() from public, anon, authenticated;
revoke all on function private.phone_hash(text) from public, anon, authenticated;

do $$ begin perform private.ensure_phone_hash_key(); end; $$;

-- =============================================================================================
-- 2. One-time send allowance
-- =============================================================================================
-- At most one open allowance per phone; asking again replaces it. The hook deletes it (single use).
create table private.otp_send_allowances (
  phone_hash bytea primary key check (octet_length(phone_hash) = 32),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index otp_send_allowances_expires_idx on private.otp_send_allowances (expires_at);

comment on table private.otp_send_allowances is
  'One-time permission to send one sign-in code (2 minutes). Written by create_otp_send_allowance, used up by consume_otp_send_allowance.';

-- The answer given to each webhook id, so a repeated delivery gets the same one. Kept one day.
create table private.sms_hook_decisions (
  webhook_id text primary key check (char_length(webhook_id) between 1 and 200),
  phone_hash bytea,
  allowed boolean not null,
  reason text not null,
  country text,
  created_at timestamptz not null default now()
);
create index sms_hook_decisions_created_idx on private.sms_hook_decisions (created_at);

alter table private.otp_send_allowances enable row level security;
alter table private.sms_hook_decisions enable row level security;
revoke all on private.otp_send_allowances from public, anon, authenticated;
revoke all on private.sms_hook_decisions from public, anon, authenticated;

-- Service role only (/auth/otp), right before asking Supabase Auth for a code.
create function public.create_otp_send_allowance(p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash bytea;
  v_expires timestamptz := now() + interval '2 minutes';
begin
  if not private.phone_is_allowed(p_phone) then
    return jsonb_build_object('allowed', false, 'reason', 'invalid_phone');
  end if;
  v_hash := private.phone_hash(p_phone);
  if v_hash is null then
    return jsonb_build_object('allowed', false, 'reason', 'unavailable');
  end if;
  insert into private.otp_send_allowances as a (phone_hash, created_at, expires_at)
  values (v_hash, now(), v_expires)
  on conflict (phone_hash) do update
    set created_at = excluded.created_at, expires_at = excluded.expires_at;
  return jsonb_build_object('allowed', true, 'reason', 'ok', 'expires_at', v_expires);
end;
$$;

-- Service role only (the send-sms Edge Function), after it verified the webhook signature. p_user is the
-- event's `user` object as received: the phone and any pending phone change are read here, so a caller
-- can't forget to pass one on. One transaction: pending phone change -> refused; country -> refused; then
-- the allowance is deleted, which only one caller can do (the row lock serialises simultaneous sends).
-- The answer is stored under the webhook id; a repeat returns it with replayed = true and uses up
-- nothing. SEND ONLY WHEN allowed AND NOT replayed.
create function public.consume_otp_send_allowance(p_user jsonb, p_webhook_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_webhook_id text := btrim(coalesce(p_webhook_id, ''));
  v_phone text := btrim(coalesce(p_user ->> 'phone', ''));
  v_hash bytea := private.phone_hash(v_phone);
  v_seen private.sms_hook_decisions;
  v_allowed boolean := false;
  v_reason text;
  v_country text;
begin
  if char_length(v_webhook_id) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_webhook_id must be 1..200 characters';
  end if;
  if p_user is null or jsonb_typeof(p_user) <> 'object' then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_user must be the user object of the hook event';
  end if;

  -- Two deliveries of one webhook id wait for each other, so both see one decision.
  perform pg_advisory_xact_lock(hashtextextended('sms_hook|' || v_webhook_id, 0));
  select * into v_seen from private.sms_hook_decisions d where d.webhook_id = v_webhook_id;
  if found then
    -- An id belongs to one message: the same id for another number is never a repeat.
    if v_seen.phone_hash is distinct from v_hash then
      return jsonb_build_object('allowed', false, 'reason', 'webhook_mismatch', 'country', null, 'replayed', true);
    end if;
    return jsonb_build_object('allowed', v_seen.allowed, 'reason', v_seen.reason,
                              'country', v_seen.country, 'replayed', true);
  end if;

  -- GoTrue sends a pending change as "new_phone"; "phone_change" is accepted too (as private.hook_send_sms
  -- does). Each is checked by itself: an empty one must not hide the other.
  if btrim(coalesce(p_user ->> 'new_phone', '')) <> '' or btrim(coalesce(p_user ->> 'phone_change', '')) <> '' then
    v_reason := 'phone_change_not_supported';
  elsif not private.phone_is_allowed(v_phone) then
    v_reason := 'invalid_phone';
  elsif v_hash is null then
    v_reason := 'unavailable';
  else
    -- For the caller's log line (outcome and country, never the phone).
    select c.iso_code into v_country
      from public.allowed_phone_countries c
     where c.enabled
       and starts_with(regexp_replace(v_phone, '^\+', ''), c.calling_code)
     order by char_length(c.calling_code) desc, c.sort, c.iso_code
     limit 1;
    delete from private.otp_send_allowances a
     where a.phone_hash = v_hash and a.expires_at > now();
    v_allowed := found;
    v_reason := case when v_allowed then 'ok' else 'no_allowance' end;
  end if;

  insert into private.sms_hook_decisions (webhook_id, phone_hash, allowed, reason, country)
  values (v_webhook_id, v_hash, v_allowed, v_reason, v_country);
  return jsonb_build_object('allowed', v_allowed, 'reason', v_reason,
                            'country', v_country, 'replayed', false);
end;
$$;

revoke all on function public.create_otp_send_allowance(text) from public, anon, authenticated;
revoke all on function public.consume_otp_send_allowance(jsonb, text) from public, anon, authenticated;
grant execute on function public.create_otp_send_allowance(text) to service_role;
grant execute on function public.consume_otp_send_allowance(jsonb, text) to service_role;

comment on function public.create_otp_send_allowance(text) is
  'Service role only. Lets the Send SMS hook send one code to this phone within 2 minutes. {allowed, reason, expires_at?}.';
comment on function public.consume_otp_send_allowance(jsonb, text) is
  'Service role only, called by the Send SMS hook. Uses up the allowance. {allowed, reason, country, replayed}: send only when allowed and not replayed.';

-- =============================================================================================
-- 3. Phone ban list
-- =============================================================================================
create table private.phone_blocks (
  id uuid primary key default gen_random_uuid(),
  phone_hash bytea not null unique check (octet_length(phone_hash) = 32),
  reason text not null check (reason in ('banned', 'suspended')),
  -- NULL = until an admin lifts it (bans). Suspended and deleted: 90 days after the deletion.
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint phone_blocks_expiry_shape check ((reason = 'banned') = (expires_at is null))
);
create index phone_blocks_expires_idx on private.phone_blocks (expires_at) where expires_at is not null;

create trigger phone_blocks_set_updated_at before update on private.phone_blocks
  for each row execute function private.set_updated_at();

alter table private.phone_blocks enable row level security;
revoke all on private.phone_blocks from public, anon, authenticated;

comment on table private.phone_blocks is
  'Hashed phones that may not create an account. HMAC only (Vault phone_hash_key); no phone, no user id.';

-- Adds or strengthens a block. A ban always wins over a time-limited block. No-op for a NULL hash.
create function private.block_phone_hash(p_hash bytea, p_reason text, p_expires_at timestamptz default null)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.phone_blocks as b (phone_hash, reason, expires_at)
  select p_hash, p_reason, p_expires_at where p_hash is not null
  on conflict (phone_hash) do update
    set reason = excluded.reason, expires_at = excluded.expires_at
    where b.reason <> 'banned';
$$;

revoke all on function private.block_phone_hash(bytea, text, timestamptz) from public, anon, authenticated;

-- A number that should have been listed but could not be hashed (the Vault key is missing). The moderator's
-- action still goes through; this leaves the trace an admin needs to finish the job. Never the phone.
create function private.note_unlisted_phone(p_user_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.write_audit(
    (select p.id from public.profiles p where p.id = (select auth.uid())),
    'phone_block.failed', 'user', p_user_id,
    jsonb_build_object('block_reason', p_reason, 'cause', 'phone_hash_unavailable'));
  raise warning 'phone_block_failed: the number of account % (%) was not added to the ban list; check the Vault secret phone_hash_key', p_user_id, p_reason;
end;
$$;

revoke all on function private.note_unlisted_phone(uuid, text) from public, anon, authenticated;

-- Every status change, whatever the route (moderation RPCs or an admin's direct update): a ban adds
-- the number, leaving the ban (reinstated, or reduced to a suspension) removes it.
create function private.profiles_phone_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text;
  v_hash bytea;
begin
  if new.status is not distinct from old.status then
    return null;
  end if;
  select nullif(u.phone, '') into v_phone from auth.users u where u.id = new.id;
  v_hash := private.phone_hash(v_phone);
  if v_hash is null then
    -- No phone, or no key: the status change itself must still go through.
    if v_phone is not null and new.status = 'banned' then
      perform private.note_unlisted_phone(new.id, 'banned');
    end if;
    return null;
  end if;
  if new.status = 'banned' then
    perform private.block_phone_hash(v_hash, 'banned');
  else
    delete from private.phone_blocks b where b.phone_hash = v_hash;
  end if;
  return null;
end;
$$;

revoke all on function private.profiles_phone_block() from public, anon, authenticated;

create trigger profiles_phone_block after update of status on public.profiles
  for each row execute function private.profiles_phone_block();

-- A suspended person's account is deleted: block the number for 90 days. BEFORE DELETE on auth.users
-- because the cascade reaches profiles only after the phone is gone. Definer, so it works when
-- supabase_auth_admin deletes the user. A banned person's number is already listed (or was lifted by an
-- admin, which must hold).
create function private.auth_users_phone_block_on_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
  v_hash bytea;
begin
  -- FOR UPDATE: a suspension being saved right now is waited for, not missed.
  select * into v_profile from public.profiles p where p.id = old.id for update;
  if found and v_profile.status = 'suspended' then
    v_hash := private.phone_hash(old.phone);
    if v_hash is null and coalesce(old.phone, '') <> '' then
      perform private.note_unlisted_phone(old.id, 'suspended');
    end if;
    perform private.block_phone_hash(v_hash, 'suspended',
      coalesce(v_profile.deleted_at, now()) + interval '90 days');
  end if;
  return old;
end;
$$;

revoke all on function private.auth_users_phone_block_on_delete() from public, anon, authenticated;

create trigger auth_users_phone_block_on_delete before delete on auth.users
  for each row execute function private.auth_users_phone_block_on_delete();

-- People who are already banned. Also used to rebuild the list after a lost key, and only then: it lists
-- every banned account again, including numbers an admin has lifted (packages/db/README.md). Returns the
-- number of banned accounts that have a phone.
create function private.backfill_phone_blocks()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash bytea;
  v_count integer := 0;
begin
  for v_hash in
    select private.phone_hash(u.phone)
      from public.profiles p join auth.users u on u.id = p.id
     where p.status = 'banned' and u.phone is not null
  loop
    if v_hash is not null then
      perform private.block_phone_hash(v_hash, 'banned');
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

revoke all on function private.backfill_phone_blocks() from public, anon, authenticated;

-- After the trigger exists (its lock keeps new bans out until commit), so no ban is missed.
do $$ begin perform private.backfill_phone_blocks(); end; $$;

-- Before User Created hook: same as before plus the ban list, checked before invites and
-- public_signup. Same signature, so the grants (supabase_auth_admin only) stay as they are.
create or replace function private.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_digits text := regexp_replace(coalesce(event -> 'user' ->> 'phone', ''), '^\+', '');
  v_hash bytea;
begin
  if v_digits !~ '^[1-9][0-9]{7,14}$' or not private.phone_is_allowed(v_digits) then
    return jsonb_build_object('error',
      jsonb_build_object('http_code', 400, 'message', 'invalid_phone'));
  end if;

  v_hash := private.phone_hash(v_digits);
  if v_hash is null then
    -- The key is missing, so the ban list can't be checked: no new accounts until it is restored.
    return jsonb_build_object('error',
      jsonb_build_object('http_code', 500, 'message', 'phone_check_unavailable'));
  end if;
  if exists (select 1 from private.phone_blocks b
              where b.phone_hash = v_hash and (b.expires_at is null or b.expires_at > now())) then
    return jsonb_build_object('error',
      jsonb_build_object('http_code', 403, 'message', 'phone_blocked'));
  end if;

  if coalesce((select s.public_signup from public.app_settings s where s.id), false)
     or exists (select 1 from public.signup_invites i where i.phone = '+' || v_digits) then
    return '{}'::jsonb;
  end if;

  return jsonb_build_object('error',
    jsonb_build_object('http_code', 403, 'message', 'signup_closed'));
end;
$$;

-- Admins only: removes the block from a typed phone number (e.g. a SIM reissued to someone else).
-- Returns {"lifted": boolean}; false = the number wasn't blocked. Every call is audited without the
-- phone (target_id = the block). An account that still exists keeps its status: use set_user_status.
create function public.admin_lift_phone_block(p_phone text, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_phone text := regexp_replace(coalesce(p_phone, ''), '[\s()-]', '', 'g');
  v_reason text := nullif(btrim(p_reason), '');
  v_hash bytea;
  v_block private.phone_blocks;
begin
  v_caller := private.require_active_caller();
  if v_caller.role <> 'admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_phone !~ '^\+?[1-9][0-9]{7,14}$' then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_phone must be a number with its country code';
  end if;
  if v_reason is not null and char_length(v_reason) > 1000 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_reason must be at most 1000 characters';
  end if;
  -- The reason is kept in the audit log, where no phone may go. Western, Arabic and Urdu digits.
  if regexp_replace(v_reason, '[\s+‐‑‒–—−-]', '', 'g') ~ '[0-9٠-٩۰-۹]{8}' then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_reason must not contain a phone number (8 or more digits in a row)';
  end if;
  v_hash := private.phone_hash(v_phone);
  if v_hash is null then
    raise exception 'phone_check_unavailable' using errcode = 'P0001';
  end if;

  delete from private.phone_blocks b where b.phone_hash = v_hash returning * into v_block;
  perform private.write_audit(v_caller.id, 'phone_block.lift', 'phone_block', v_block.id,
    jsonb_strip_nulls(jsonb_build_object(
      'lifted', v_block.id is not null, 'block_reason', v_block.reason, 'reason', v_reason)));
  return jsonb_build_object('lifted', v_block.id is not null);
end;
$$;

revoke all on function public.admin_lift_phone_block(text, text) from public, anon;
grant execute on function public.admin_lift_phone_block(text, text) to authenticated, service_role;

-- =============================================================================================
-- 4. Cleanup job
-- =============================================================================================
create function private.cleanup_phone_gate(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total integer := 0;
  v_count integer;
begin
  delete from private.otp_send_allowances a where a.expires_at <= p_now;
  get diagnostics v_count = row_count;
  v_total := v_total + v_count;
  delete from private.sms_hook_decisions d where d.created_at < p_now - interval '1 day';
  get diagnostics v_count = row_count;
  v_total := v_total + v_count;
  delete from private.phone_blocks b where b.expires_at <= p_now;
  get diagnostics v_count = row_count;
  return v_total + v_count;
end;
$$;

revoke all on function private.cleanup_phone_gate(timestamptz) from public, anon, authenticated;

select cron.schedule('mahol-phone-gate-cleanup', '*/15 * * * *', 'select private.cleanup_phone_gate()');
