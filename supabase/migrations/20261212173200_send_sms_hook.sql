-- Send SMS auth hook policy (W1.8, security review). Forward-only, additive.
--
-- The Before User Created hook only runs at sign-up. A signed-in user can still ask Auth to text a
-- code to a new number (PUT /auth/v1/user {phone}), which would let anyone send SMS to any
-- country (SMS pumping). private.hook_send_sms(jsonb) refuses every SMS whose number is not in an
-- enabled allowed_phone_countries row.
--
-- Event (Supabase Auth "Send SMS" hook): { "user": { "phone": "923001234567",
-- "new_phone": "971501234567" (pending phone change, when one is set), ... }, "sms": { "otp": ... } }.
-- Return {} to accept, or { "error": { "http_code": 400, "message": "invalid_phone" } } to refuse.
--
-- Local/CI: wired in supabase/config.jsonc. Auth's test_otp numbers never reach the hook, and no
-- other number ever gets a real SMS locally, so accepting means "nothing is sent".
-- Hosted projects: a Postgres hook cannot deliver SMS. Staging/production need an HTTP Send SMS hook
-- (Edge Function) that applies this same check and then sends through Twilio, or Twilio Geo
-- Permissions restricted to the enabled countries (docs/runbooks/deploy.md, "Auth hooks").

create function private.hook_send_sms(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user jsonb := coalesce(event -> 'user', '{}'::jsonb);
  v_phone text := nullif(btrim(coalesce(v_user ->> 'phone', '')), '');
  -- GoTrue serialises a pending phone change as "new_phone"; "phone_change" is accepted too.
  v_new_phone text := nullif(btrim(coalesce(v_user ->> 'new_phone', v_user ->> 'phone_change', '')), '');
begin
  -- Every number the SMS could go to must be allowed: the current phone (sign-in, sign-up) and a
  -- pending new phone (phone change; the code goes to the new number).
  if (v_phone is null and v_new_phone is null)
     or (v_phone is not null and not private.phone_is_allowed(v_phone))
     or (v_new_phone is not null and not private.phone_is_allowed(v_new_phone)) then
    return jsonb_build_object('error',
      jsonb_build_object('http_code', 400, 'message', 'invalid_phone'));
  end if;

  return '{}'::jsonb;
end;
$$;

revoke execute on function private.hook_send_sms(jsonb) from public, anon, authenticated;
grant execute on function private.hook_send_sms(jsonb) to supabase_auth_admin;
