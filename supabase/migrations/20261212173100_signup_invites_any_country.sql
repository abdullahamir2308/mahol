-- contract: replaces the signup_invites +923 check with a looser E.164 check (old writes stay valid).
-- Invites follow the phone-country config (W1.8). Relaxing a check is backward compatible: every
-- phone the old constraint accepted is still accepted, so running app code is unaffected. The
-- statement is flagged only because it drops the old constraint.
--
-- New invites must be E.164 and belong to an enabled country (private.phone_is_allowed), checked by
-- a trigger so the rule follows allowed_phone_countries. Error: invalid_phone (23514).

alter table public.signup_invites
  add constraint signup_invites_phone_e164 check (phone ~ '^\+[1-9][0-9]{7,14}$');
alter table public.signup_invites drop constraint signup_invites_phone_check;

comment on table public.signup_invites is
  'Phones (E.164, from an enabled allowed_phone_countries row) allowed to create an account while '
  'public_signup is off.';

create function private.signup_invites_check_country()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.phone_is_allowed(new.phone) then
    raise exception 'invalid_phone' using errcode = '23514', detail = 'phone';
  end if;
  return new;
end;
$$;

revoke execute on function private.signup_invites_check_country() from public, anon, authenticated;

create trigger signup_invites_check_country before insert or update of phone on public.signup_invites
  for each row execute function private.signup_invites_check_country();
