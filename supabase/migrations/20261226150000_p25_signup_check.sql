-- Phase 2.5, G5 review fix 1: the Before User Created hook no longer says that a number is banned.
-- Forward-only, additive (expand).
--
-- Anyone with the public key can call /auth/v1/otp directly, so the hook's answer is public. It used to be
-- `phone_blocked`. Now a blocked number gets the refusal any other new number gets at that moment:
--  * sign-up closed: signup_closed (403), the same row of the same decision;
--  * sign-up open: `sms_refused: no_allowance` (403). That is, to the byte, what Auth passes on from the
--    Send SMS hook for every other number called directly (supabase/functions/send-sms, docs/runbooks/deploy.md).
-- The person is told by our own POST /auth/otp instead, after Turnstile and the rate limits, through
-- check_phone_signup_block (service role only). Until the web app that asks it is deployed, a blocked
-- person reads "invite-only for now" or "we couldn't send the code"; no code is sent either way.
set local lock_timeout = '3s';

-- True when the number is on the ban list and not expired. Callers handle a NULL hash (missing key).
create function private.phone_hash_blocked(p_hash bytea)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.phone_blocks b
                  where b.phone_hash = p_hash and (b.expires_at is null or b.expires_at > now()));
$$;

revoke all on function private.phone_hash_blocked(bytea) from public, anon, authenticated;

-- Same signature, so the grants (supabase_auth_admin only) stay as they are.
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
  v_blocked boolean;
  v_open boolean;
  v_invited boolean;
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

  -- All three are always looked up, so the work done here doesn't depend on the answer.
  v_blocked := private.phone_hash_blocked(v_hash);
  v_open := coalesce((select s.public_signup from public.app_settings s where s.id), false);
  v_invited := exists (select 1 from public.signup_invites i where i.phone = '+' || v_digits);

  if not v_blocked and (v_open or v_invited) then
    return '{}'::jsonb;
  end if;
  -- Never a message of its own for a blocked number. Keep the second one equal to send-sms's refusal.
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message',
    case when v_open then 'sms_refused: no_allowance' else 'signup_closed' end));
end;
$$;

-- Service role only: POST /auth/otp asks this after Turnstile and the rate limits, so the person can be told.
-- {"blocked": boolean}. False for a number that still has an account that isn't deleted: a banned person
-- signs in as before and sees why. Raises phone_check_unavailable when the hash key is missing; the caller
-- may go on then, because the hook above refuses. The number is never in an error message.
create function public.check_phone_signup_block(p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '^\+', '');
  v_hash bytea;
begin
  if v_digits !~ '^[1-9][0-9]{7,14}$' then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_phone must be a number with its country code';
  end if;
  v_hash := private.phone_hash(v_digits);
  if v_hash is null then
    raise exception 'phone_check_unavailable' using errcode = 'P0001';
  end if;
  return jsonb_build_object('blocked',
    private.phone_hash_blocked(v_hash)
    and not exists (select 1 from auth.users u join public.profiles p on p.id = u.id
                     where u.phone = v_digits and p.deleted_at is null));
end;
$$;

revoke all on function public.check_phone_signup_block(text) from public, anon, authenticated;
grant execute on function public.check_phone_signup_block(text) to service_role;

comment on function public.check_phone_signup_block(text) is
  'Service role only (POST /auth/otp, after Turnstile and the limits). {blocked}: this number may not create an account.';
