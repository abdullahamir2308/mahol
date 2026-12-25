-- Phase 2.5, G3b: the project-wide hourly limit on sign-in codes, counted here. Forward-only, additive
-- (expand): the deployed web app and send-sms function keep working with it unchanged.
--
-- Supabase Auth has a limit of its own, but it counts every call to /auth/v1/otp, also those the Send SMS
-- hook refuses. So anyone could use it up and block real sign-ins. This one counts only the sends that
-- consume_otp_send_allowance allows; with it in place, Auth's can be raised while the hook is active
-- (docs/runbooks/deploy.md, "Hourly message limit").

set local lock_timeout = '3s';

-- 0 stops all codes. The maximum is a ceiling on cost and on abuse, not a target: raise it with a migration.
alter table public.app_settings
  add column sms_sends_per_hour integer not null default 30
  constraint app_settings_sms_sends_per_hour_range check (sms_sends_per_hour between 0 and 500);
comment on column public.app_settings.sms_sends_per_hour is
  'Sign-in codes sent per hour, for the whole project (0..500; 0 stops all codes). Missing or out of range = nothing is sent.';
-- Admins only (the row policy); changes are audited by the app_settings trigger.
grant update (sms_sends_per_hour) on public.app_settings to authenticated;

-- The count reads this and not the refused calls, of which an attacker can cause any number.
create index sms_hook_decisions_allowed_idx on private.sms_hook_decisions (created_at) where allowed;

comment on table private.sms_hook_decisions is
  'The answer given to each webhook id. The allowed rows of the last hour are also the count for app_settings.sms_sends_per_hour: never delete allowed rows younger than an hour (cleanup_phone_gate keeps them a day, refused ones an hour).';

-- As in 20261226100000, plus the hourly limit: reasons send_cap_reached and send_cap_missing, and
-- near_cap = true in the answer to a send that brings the last hour to 80% of the limit or more.
-- Same signature, so the grants (service_role only) stay as they are.
--  * Only a call that has just used up an allowance gets as far as the limit's lock. Refused calls never
--    wait for it and never count.
--  * The allowance is used up before the limit is checked, so a refused send can't be tried again on it.
--  * lock_timeout: a wait longer than the hook's own patience (1.5 s) is an error, so nothing is sent.
create or replace function public.consume_otp_send_allowance(p_user jsonb, p_webhook_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '1s'
as $$
declare
  v_webhook_id text := btrim(coalesce(p_webhook_id, ''));
  v_phone text := btrim(coalesce(p_user ->> 'phone', ''));
  v_hash bytea := private.phone_hash(v_phone);
  v_seen private.sms_hook_decisions;
  v_allowed boolean := false;
  v_reason text;
  v_country text;
  v_cap integer;
  v_sent integer;
  v_near_cap boolean := false;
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
    if not found then
      v_reason := 'no_allowance';
    else
      -- One at a time from here to the commit: count, then record (the insert below).
      perform pg_advisory_xact_lock(hashtextextended('sms_send_cap', 0));
      select s.sms_sends_per_hour into v_cap from public.app_settings s where s.id;
      if v_cap is null or v_cap not between 0 and 500 then
        v_reason := 'send_cap_missing';
      else
        select count(*) into v_sent
          from private.sms_hook_decisions d
         where d.allowed and d.created_at > clock_timestamp() - interval '1 hour';
        v_allowed := v_sent < v_cap;
        v_reason := case when v_allowed then 'ok' else 'send_cap_reached' end;
        v_near_cap := v_allowed and (v_sent + 1) * 5 >= v_cap * 4;
      end if;
    end if;
  end if;

  -- clock_timestamp(): now() is the start of the transaction, before any wait for the lock, and would let
  -- the row drop out of the hour early.
  insert into private.sms_hook_decisions (webhook_id, phone_hash, allowed, reason, country, created_at)
  values (v_webhook_id, v_hash, v_allowed, v_reason, v_country, clock_timestamp());
  return jsonb_build_object('allowed', v_allowed, 'reason', v_reason,
                            'country', v_country, 'replayed', false)
         || case when v_near_cap then '{"near_cap": true}'::jsonb else '{}'::jsonb end;
end;
$$;

comment on function public.consume_otp_send_allowance(jsonb, text) is
  'Service role only, called by the Send SMS hook. Uses up the allowance and counts the send towards app_settings.sms_sends_per_hour. {allowed, reason, country, replayed, near_cap?}: send only when allowed and not replayed.';

-- As in 20261226100000, but refused answers go after an hour instead of a day: with Auth's own limit out of
-- the way, anyone can cause any number of them. A webhook older than 5 minutes is refused by its timestamp,
-- so an hour is long enough to recognise a repeat. The job (every 15 minutes) stays as it is.
create or replace function private.cleanup_phone_gate(p_now timestamptz default now())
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
  delete from private.sms_hook_decisions d
   where d.created_at < p_now - interval '1 day'
      or (not d.allowed and d.created_at < p_now - interval '1 hour');
  get diagnostics v_count = row_count;
  v_total := v_total + v_count;
  delete from private.phone_blocks b where b.expires_at <= p_now;
  get diagnostics v_count = row_count;
  return v_total + v_count;
end;
$$;
