-- Phase 2.6, R2: who may create an account without a phone. Forward-only, additive (expand). Phone accounts
-- keep their rules, messages and limits exactly as they were.
--
-- WHAT SUPABASE AUTH SENDS to the Before User Created hook. Documented: user.app_metadata.provider,
-- user.email, user.phone, metadata.ip_address. Read in the source of the version we run locally (v2.199.0:
-- internal/api/hooks.go, signup.go, token_oidc.go), so an assumption about the hosted one:
--  * identities is always empty and email_confirmed_at is always missing, also for Google.
--  * Google: the ID token's claims are in user_metadata: sub, email, email_verified. They come from the
--    checked token and not from the caller. user.id is not the id the account gets later.
--  * E-mail: user_metadata is whatever the caller sent, so it is not used. A password can't be seen, and a
--    one-time code creates a (random) password too. So passwords are taken away in a trigger instead.
--  * The hook runs outside a transaction: what it writes stays, even when Auth then creates no account.
--  * It isn't asked when a Google account joins an existing account with the same address, and not when an
--    unconfirmed account is confirmed. The triggers on auth.users and auth.identities cover those.
--  * ip_address is the first X-Forwarded-For entry, which a direct caller may be able to choose. So the limit
--    per connection only slows an attacker down; the limit in total is the one that holds.
--
-- HOW AN ACCOUNT BEGINS
--  * Google: Auth asks the hook. It checks the ban list, the invite and both limits, and counts.
--  * E-mail: our own server calls reserve_email_signup first (after Turnstile). That makes the same checks,
--    counts, and leaves a permit for two minutes. The hook only accepts an address with a permit, and gives
--    every other call one and the same answer. So a direct call learns nothing (banned, invited or not) and
--    can't use up the limits.
--  * An e-mail place costs only a typed address, a Google place a real Google account. So e-mail accounts have
--    a lower limit of their own within the total, and can never use up the places for Google.
--  * Limits count addresses and Google accounts, not calls: trying again within the hour is free.
set local lock_timeout = '3s';

-- =============================================================================================
-- 1. Settings
-- =============================================================================================
-- Per connection must be generous: Pakistani mobile networks put many people behind one address.
alter table public.app_settings
  add column signups_per_hour integer not null default 100
    constraint app_settings_signups_per_hour_range check (signups_per_hour between 0 and 5000),
  add column signups_per_connection_per_hour integer not null default 20
    constraint app_settings_signups_per_connection_range check (signups_per_connection_per_hour between 1 and 5000),
  add column email_signups_per_hour integer not null default 40
    constraint app_settings_email_signups_per_hour_range check (email_signups_per_hour between 0 and 5000);
comment on column public.app_settings.signups_per_hour is
  'New Google and e-mail accounts per hour, for the whole project (0..5000; 0 stops them). Phone accounts are limited by sms_sends_per_hour.';
comment on column public.app_settings.signups_per_connection_per_hour is
  'New Google and e-mail accounts per hour from one internet connection (1..5000).';
comment on column public.app_settings.email_signups_per_hour is
  'How many of signups_per_hour may be e-mail accounts (0..5000). Keep it lower: the rest stays for Google.';
grant update (signups_per_hour, signups_per_connection_per_hour, email_signups_per_hour) on public.app_settings to authenticated;

comment on table public.app_settings is
  'Single-row server switches. public_signup: anyone the sign-up gate accepts may create an account; off = invited people only.';

-- =============================================================================================
-- 2. Invites by e-mail
-- =============================================================================================
-- Holds readable addresses, because an admin must recognise them. So no access through the API at all, not
-- even for admins: the functions below show them partly hidden. Phone invites stay in public.signup_invites.
create table private.signup_email_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null check (char_length(email) <= 254),
  -- private.email_normalised(email): one invite covers every spelling of a Gmail address.
  email_key text not null unique,
  invited_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index signup_email_invites_created_idx on private.signup_email_invites (created_at desc, id desc);
create index signup_email_invites_invited_by_idx on private.signup_email_invites (invited_by);
create trigger signup_email_invites_set_updated_at before update on private.signup_email_invites
  for each row execute function private.set_updated_at();
alter table private.signup_email_invites enable row level security;
revoke all on private.signup_email_invites from public, anon, authenticated;

comment on table private.signup_email_invites is
  'Addresses that may create an account while public_signup is off (with Google or a code by e-mail). Read and written only through admin_*_email_invite(s).';

-- added | already_invited | invalid | not_accepted (throw-away service). Also for the SQL editor, when
-- there is no admin yet (docs/runbooks/first-admin.md).
create function private.add_email_invite(p_email text, p_invited_by uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := private.email_normalised(p_email);
begin
  if v_key is null then
    return 'invalid';
  end if;
  if private.email_is_disposable(p_email) then
    return 'not_accepted';
  end if;
  insert into private.signup_email_invites (email, email_key, invited_by)
  values (lower(btrim(p_email)), v_key, p_invited_by)
  on conflict (email_key) do nothing;
  return case when found then 'added' else 'already_invited' end;
end;
$$;

-- "ali.khan@gmail.com" -> "a***n@gmail.com". NULL for NULL.
create function private.email_hint(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when position('@' in p_email) > 1 then
    left(p_email, 1) || '***'
    || case when char_length(split_part(p_email, '@', 1)) >= 4 then right(split_part(p_email, '@', 1), 1) else '' end
    || '@' || split_part(p_email, '@', 2) end;
$$;

revoke all on function private.add_email_invite(text, uuid) from public, anon, authenticated;
revoke all on function private.email_hint(text) from public, anon, authenticated;

create function private.require_admin()
returns public.profiles
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
begin
  v_caller := private.require_active_caller();
  if v_caller.role <> 'admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_caller;
end;
$$;

revoke all on function private.require_admin() from public, anon, authenticated;

-- Admins only. 1..200 addresses. One row per entry, by its position (1 = first): the caller has the addresses,
-- so none is sent back. The audit row holds counts only.
create function public.admin_add_email_invites(p_emails text[])
returns table (entry integer, result text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_results text[] := '{}';
  v_email text;
begin
  v_caller := private.require_admin();
  if p_emails is null or cardinality(p_emails) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_emails must have 1..200 entries';
  end if;
  foreach v_email in array p_emails loop
    v_results := v_results || private.add_email_invite(v_email, v_caller.id);
  end loop;
  perform private.write_audit(v_caller.id, 'email_invite.add', 'email_invite', null,
    jsonb_build_object('added', cardinality(array_positions(v_results, 'added')), 'entries', cardinality(v_results)));
  return query select r.n::integer, r.x from unnest(v_results) with ordinality as r(x, n) order by r.n;
end;
$$;

-- Admins only, newest first; the address partly hidden. p_email finds one exact address (any spelling of it).
-- Next page: p_before and p_before_id = created_at and id of the last row. joined: an account has the address.
create function public.admin_list_email_invites(
  p_email text default null,
  p_limit integer default 50,
  p_before timestamptz default null,
  p_before_id uuid default null
)
returns table (id uuid, email_hint text, invited_by uuid, created_at timestamptz, joined boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_limit must be 1..200';
  end if;
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_before and p_before_id go together';
  end if;
  if p_email is not null and private.email_normalised(p_email) is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_email must be an e-mail address';
  end if;
  return query
  select i.id, private.email_hint(i.email), i.invited_by, i.created_at,
         exists (select 1 from auth.users u
                  where u.email in (i.email, i.email_key) and not u.is_sso_user and u.email_confirmed_at is not null)
    from private.signup_email_invites i
   where (p_email is null or i.email_key = private.email_normalised(p_email))
     and (p_before is null or (i.created_at, i.id) < (p_before, p_before_id))
   order by i.created_at desc, i.id desc
   limit p_limit;
end;
$$;

-- Admins only. An account that already exists stays. {"removed": boolean}.
create function public.admin_remove_email_invite(p_invite_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_removed boolean;
begin
  v_caller := private.require_admin();
  if p_invite_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_invite_id';
  end if;
  delete from private.signup_email_invites i where i.id = p_invite_id;
  v_removed := found;
  if v_removed then
    perform private.write_audit(v_caller.id, 'email_invite.remove', 'email_invite', p_invite_id);
  end if;
  return jsonb_build_object('removed', v_removed);
end;
$$;

revoke all on function public.admin_add_email_invites(text[]) from public, anon;
revoke all on function public.admin_list_email_invites(text, integer, timestamptz, uuid) from public, anon;
revoke all on function public.admin_remove_email_invite(uuid) from public, anon;
grant execute on function public.admin_add_email_invites(text[]) to authenticated, service_role;
grant execute on function public.admin_list_email_invites(text, integer, timestamptz, uuid) to authenticated, service_role;
grant execute on function public.admin_remove_email_invite(uuid) to authenticated, service_role;

-- =============================================================================================
-- 3. Limits on new accounts
-- =============================================================================================
-- One row per address or Google account that was let through, kept one day. Hashes only. The rows of the last
-- hour are the count: never delete those.
create table private.signup_attempts (
  identity_hash bytea primary key check (octet_length(identity_hash) = 32),
  kind text not null check (kind in ('email', 'google')),
  connection_hash bytea not null check (octet_length(connection_hash) = 32),
  created_at timestamptz not null,
  -- E-mail only: until when the hook accepts this address. Used up by the hook.
  permit_expires_at timestamptz
);
create index signup_attempts_created_idx on private.signup_attempts (created_at);
create index signup_attempts_connection_idx on private.signup_attempts (connection_hash, created_at);
alter table private.signup_attempts enable row level security;
revoke all on private.signup_attempts from public, anon, authenticated;

comment on table private.signup_attempts is
  'New Google and e-mail accounts let through, for the hourly limits (app_settings.signups_*). Hashes only, one day. Never delete rows younger than an hour.';

-- The connection, hashed. IPv6: the first 64 bits, which is one home or phone. Whatever isn't an address
-- shares one bucket, so leaving it out gains nothing. NULL when the key is missing.
create function private.connection_hash(p_ip text)
returns bytea
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ip inet;
begin
  begin
    v_ip := regexp_replace(btrim(p_ip), '^::ffff:(?=\d+\.)', '', 'i')::inet;
  exception when others then
    v_ip := null;
  end;
  return private.keyed_hash('connection:' || case
    when v_ip is null then 'unknown'
    when family(v_ip) = 6 then host(network(set_masklen(v_ip, 64)))
    else host(v_ip) end);
end;
$$;

-- The exact address or Google number, not the normalised one: otherwise "+1", "+2" ... of one Gmail address
-- would be unlimited accounts for one place in the count. This way each of them takes a place.
create function private.signup_hash(p_kind text, p_value text)
returns bytea
language sql
stable
security definer
set search_path = ''
as $$
  select private.keyed_hash('signup:' || p_kind || ':' || case p_kind when 'email' then lower(btrim(p_value)) else p_value end);
$$;

-- Takes a place, or says why not: ok | signup_limit | email_limit | connection_limit | unavailable. One at a time from the
-- lock to the commit: count, then record. A wait longer than a second is an error, so no account.
create function private.take_signup_place(p_kind text, p_hash bytea, p_connection bytea, p_permit interval default null)
returns text
language plpgsql
security definer
set search_path = ''
set lock_timeout = '1s'
as $$
declare
  v_total_cap integer;
  v_email_cap integer;
  v_email integer;
  v_connection_cap integer;
  v_total integer;
  v_connection integer;
  -- clock_timestamp(): now() is from before the wait for the lock.
  v_now timestamptz;
begin
  if p_hash is null or p_connection is null then
    return 'unavailable';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('signup_limits', 0));
  v_now := clock_timestamp();
  select s.signups_per_hour, s.signups_per_connection_per_hour, s.email_signups_per_hour
    into v_total_cap, v_connection_cap, v_email_cap
    from public.app_settings s where s.id;
  if v_total_cap is null or v_connection_cap is null or v_email_cap is null then
    return 'unavailable';
  end if;
  if v_total_cap = 0 then
    return 'signup_limit';
  elsif p_kind = 'email' and v_email_cap = 0 then
    return 'email_limit';
  end if;

  -- Counted already within this hour: a new permit, no new place.
  update private.signup_attempts a set permit_expires_at = v_now + p_permit
   where a.identity_hash = p_hash and a.created_at > v_now - interval '1 hour';
  if found then
    return 'ok';
  end if;

  select count(*), count(*) filter (where a.connection_hash = p_connection), count(*) filter (where a.kind = 'email')
    into v_total, v_connection, v_email
    from private.signup_attempts a where a.created_at > v_now - interval '1 hour';
  if v_total >= v_total_cap then
    return 'signup_limit';
  end if;
  if p_kind = 'email' and v_email >= v_email_cap then
    return 'email_limit';
  end if;
  if v_connection >= v_connection_cap then
    return 'connection_limit';
  end if;
  insert into private.signup_attempts as a (identity_hash, kind, connection_hash, created_at, permit_expires_at)
  values (p_hash, p_kind, p_connection, v_now, v_now + p_permit)
  on conflict (identity_hash) do update
    set connection_hash = excluded.connection_hash, created_at = excluded.created_at, permit_expires_at = excluded.permit_expires_at;
  return 'ok';
end;
$$;

revoke all on function private.connection_hash(text) from public, anon, authenticated;
revoke all on function private.signup_hash(text, text) from public, anon, authenticated;
revoke all on function private.take_signup_place(text, bytea, bytea, interval) from public, anon, authenticated;

-- Service role only: our server, after Turnstile and its own limits, right before it asks Supabase Auth for a
-- code by e-mail. p_connection is the visitor's IP address (only its hash is kept).
-- {"allowed": boolean, "new_account": boolean, "reason": text}:
--  * existing_account (allowed, new_account false): a confirmed account has this address. Nothing is counted.
--  * ok (allowed, new_account true): one account may be created for this address within two minutes.
--  * refused: invalid_email, email_not_accepted (throw-away), blocked (ban list), signup_closed (not invited),
--    signup_limit (project), email_limit (e-mail accounts; Google may still work), connection_limit, unavailable (key or settings missing).
create function public.reserve_email_signup(p_email text, p_connection text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_key text := private.email_normalised(p_email);
  v_hash bytea;
  v_reason text;
begin
  if v_key is null then
    return jsonb_build_object('allowed', false, 'new_account', false, 'reason', 'invalid_email');
  end if;
  if exists (select 1 from auth.users u
              where u.email = v_email and not u.is_sso_user and u.email_confirmed_at is not null) then
    return jsonb_build_object('allowed', true, 'new_account', false, 'reason', 'existing_account');
  end if;

  v_hash := private.identity_hash('email', v_email);
  if v_hash is null then
    v_reason := 'unavailable';
  elsif private.email_is_disposable(v_email) then
    v_reason := 'email_not_accepted';
  elsif private.phone_hash_blocked(v_hash) then
    v_reason := 'blocked';
  elsif not coalesce((select s.public_signup from public.app_settings s where s.id), false)
        and not exists (select 1 from private.signup_email_invites i where i.email_key = v_key) then
    v_reason := 'signup_closed';
  else
    v_reason := private.take_signup_place('email', private.signup_hash('email', v_email),
                                          private.connection_hash(p_connection), interval '2 minutes');
  end if;
  return jsonb_build_object('allowed', v_reason = 'ok', 'new_account', true, 'reason', v_reason);
end;
$$;

revoke all on function public.reserve_email_signup(text, text) from public, anon, authenticated;
grant execute on function public.reserve_email_signup(text, text) to service_role;

comment on function public.reserve_email_signup(text, text) is
  'Service role only, right before asking Auth for an e-mail code. {allowed, new_account, reason}. Without it the sign-up hook refuses a new e-mail account.';

-- =============================================================================================
-- 4. Before User Created hook
-- =============================================================================================
-- The phone rules of 20261226150000, moved here unchanged. Also the answer for every event without a provider.
create function private.phone_signup_answer(p_phone text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '^\+', '');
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

revoke all on function private.phone_signup_answer(text) from public, anon, authenticated;

-- Same signature, so the grants (supabase_auth_admin only) stay as they are. Now volatile: it counts.
-- Everything it answers is public. A blocked Google account gets signup_closed while sign-up is by invite,
-- and signup_limit ("try again later") while it is open: what any other new account may get at that moment.
create or replace function private.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user jsonb := event -> 'user';
  v_provider text := v_user -> 'app_metadata' ->> 'provider';
  v_email text := lower(btrim(coalesce(v_user ->> 'email', '')));
  v_sub text;
  v_email_hash bytea;
  v_google_hash bytea;
  v_blocked boolean;
  v_open boolean;
  v_invited boolean;
  v_place text;
begin
  if coalesce(v_provider, 'phone') = 'phone' then
    return private.phone_signup_answer(v_user ->> 'phone');
  end if;

  if v_provider = 'email' and coalesce(v_user ->> 'phone', '') = '' then
    v_email_hash := private.identity_hash('email', v_email);
    if private.keyed_hash('') is null then
      return jsonb_build_object('error',
        jsonb_build_object('http_code', 500, 'message', 'signup_check_unavailable'));
    end if;
    -- The permit is used up here, by one caller only (row lock). The ban list again, for a ban in between.
    update private.signup_attempts a set permit_expires_at = null
     where a.identity_hash = private.signup_hash('email', v_email) and a.permit_expires_at > clock_timestamp();
    if found and v_email_hash is not null and not private.phone_hash_blocked(v_email_hash) then
      return '{}'::jsonb;
    end if;
    return jsonb_build_object('error',
      jsonb_build_object('http_code', 403, 'message', 'email_refused: no_allowance'));
  end if;

  if v_provider = 'google' and coalesce(v_user ->> 'phone', '') = '' then
    v_sub := v_user -> 'user_metadata' ->> 'sub';
    -- Google says whether the address was verified. The address of the account must be that one.
    if v_sub is null or v_sub !~ '^[!-~]{1,255}$'
       or private.email_normalised(v_email) is null
       or v_user -> 'user_metadata' ->> 'email_verified' is distinct from 'true'
       or lower(v_user -> 'user_metadata' ->> 'email') is distinct from v_email then
      return jsonb_build_object('error',
        jsonb_build_object('http_code', 400, 'message', 'invalid_account'));
    end if;
    v_email_hash := private.identity_hash('email', v_email);
    v_google_hash := private.identity_hash('google', v_sub);
    if v_email_hash is null or v_google_hash is null then
      return jsonb_build_object('error',
        jsonb_build_object('http_code', 500, 'message', 'signup_check_unavailable'));
    end if;
    if private.email_is_disposable(v_email) then
      return jsonb_build_object('error',
        jsonb_build_object('http_code', 403, 'message', 'email_not_accepted'));
    end if;
    v_blocked := private.phone_hash_blocked(v_email_hash) or private.phone_hash_blocked(v_google_hash);
    v_open := coalesce((select s.public_signup from public.app_settings s where s.id), false);
    v_invited := exists (select 1 from private.signup_email_invites i where i.email_key = private.email_normalised(v_email));
    if not (v_open or v_invited) or (v_blocked and not v_open) then
      return jsonb_build_object('error',
        jsonb_build_object('http_code', 403, 'message', 'signup_closed'));
    end if;
    if not v_blocked then
      v_place := private.take_signup_place('google', private.signup_hash('google', v_sub),
                                           private.connection_hash(event -> 'metadata' ->> 'ip_address'));
      if v_place = 'ok' then
        return '{}'::jsonb;
      elsif v_place = 'unavailable' then
        return jsonb_build_object('error',
          jsonb_build_object('http_code', 500, 'message', 'signup_check_unavailable'));
      end if;
    end if;
    return jsonb_build_object('error',
      jsonb_build_object('http_code', 429, 'message', 'signup_limit'));
  end if;

  -- Anonymous, other providers, or an event we don't understand.
  return jsonb_build_object('error',
    jsonb_build_object('http_code', 400, 'message', 'signup_not_supported'));
end;
$$;

-- =============================================================================================
-- 5. After the hook: addresses that are confirmed, linked or changed later
-- =============================================================================================
-- These errors reach the caller only as Auth's general "database error". They come after the person proved
-- that the address or Google account is theirs, so nobody learns anything about somebody else's.

-- Has an address and hasn't confirmed it (and has no confirmed phone).
create function private.account_is_unconfirmed(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from auth.users u
                  where u.id = p_user_id and u.email <> ''
                    and u.email_confirmed_at is null and u.phone_confirmed_at is null);
$$;

revoke all on function private.account_is_unconfirmed(uuid) from public, anon, authenticated;

-- Shared by both triggers: may this account now have these proven identities? A banned account may (the
-- person signs in and reads why), and what it adds is listed as well. FOR SHARE on the profile: a ban being
-- saved right now is waited for, and a ban that comes later sees the new identity.
create function private.check_new_identity(p_user_id uuid, p_kinds text[], p_values text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status public.account_status;
  v_hash bytea;
  v_batch uuid := private.account_batch(p_user_id);
begin
  select p.status into v_status from public.profiles p where p.id = p_user_id for share;
  for i in 1 .. cardinality(p_kinds) loop
    if coalesce(p_values[i], '') = '' then
      continue;
    end if;
    v_hash := private.identity_hash(p_kinds[i], p_values[i]);
    if v_hash is null then
      raise exception 'signup_check_unavailable' using errcode = 'P0001';
    end if;
    if v_status = 'banned' then
      perform private.block_identity(p_kinds[i], v_hash, 'banned', null, v_batch);
    elsif private.phone_hash_blocked(v_hash) then
      raise exception 'identity_not_accepted' using errcode = '42501';
    elsif p_kinds[i] = 'email' and private.email_is_disposable(p_values[i]) then
      raise exception 'email_not_accepted' using errcode = '42501';
    end if;
  end loop;
end;
$$;

revoke all on function private.check_new_identity(uuid, text[], text[]) from public, anon, authenticated;

create function private.auth_users_account_gate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
begin
  if tg_op = 'UPDATE' and new.deleted_at is not null then
    -- Auth's soft delete replaces the address by a hash of its own. List what the account had, as in a real one.
    if old.deleted_at is null then
      select * into v_profile from public.profiles p where p.id = old.id for update;
      if found and v_profile.status = 'suspended' then
        perform private.block_account(old.id, 'suspended', coalesce(v_profile.deleted_at, now()) + interval '90 days');
      end if;
    end if;
    return new;
  end if;

  -- No passwords for accounts with an address. Auth makes a random one for every e-mail code; a chosen one
  -- looks the same in the hook. So none is kept, and setting one later is refused.
  if coalesce(new.email, '') <> '' and coalesce(new.encrypted_password, '') <> '' then
    if tg_op = 'UPDATE' and new.encrypted_password is distinct from old.encrypted_password then
      raise exception 'passwords_not_supported' using errcode = '42501';
    end if;
    new.encrypted_password := '';
  end if;

  if coalesce(new.email, '') = '' or new.email_confirmed_at is null
     or (tg_op = 'UPDATE' and old.email_confirmed_at is not null and lower(new.email) is not distinct from lower(old.email)) then
    return new;
  end if;
  -- A suspended or banned person can't swap the address: the old one would be free again after a deletion.
  if tg_op = 'UPDATE' and old.email_confirmed_at is not null and coalesce(old.email, '') <> '' then
    select * into v_profile from public.profiles p where p.id = new.id for share;
    if found and v_profile.status <> 'active' then
      raise exception 'account_inactive' using errcode = '42501';
    end if;
  end if;
  perform private.check_new_identity(new.id, array['email'], array[new.email::text]);
  return new;
end;
$$;

create function private.auth_identities_gate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user auth.users;
  v_email text;
begin
  if tg_op = 'DELETE' then
    -- Unlinking from a suspended account would free it. In the cascade of a deletion the user is gone already
    -- and everything has been listed.
    if old.provider = 'google'
       and exists (select 1 from auth.users u where u.id = old.user_id and u.email_confirmed_at is not null)
       and exists (select 1 from public.profiles p where p.id = old.user_id and p.status = 'suspended') then
      raise exception 'account_inactive' using errcode = '42501';
    end if;
    return old;
  end if;

  -- The address of an e-mail account is checked on auth.users when it is confirmed; phones as before.
  if new.provider in ('email', 'phone') then
    return new;
  end if;
  -- Locked first, in the order a deletion takes them (user, then profile), so the two can't deadlock.
  select * into v_user from auth.users u where u.id = new.user_id for key share;
  if v_user.deleted_at is not null then
    return new; -- Auth's soft delete overwrites the identity.
  end if;
  if new.provider <> 'google' then
    raise exception 'identity_not_accepted' using errcode = '42501';
  end if;
  if new.identity_data ->> 'email_verified' = 'true' then
    v_email := new.identity_data ->> 'email';
  end if;
  if tg_op = 'INSERT' or new.provider_id is distinct from old.provider_id then
    perform private.check_new_identity(new.user_id, array['google', 'email'], array[new.provider_id, v_email]);
  elsif new.identity_data ->> 'email' is distinct from old.identity_data ->> 'email'
        or new.identity_data ->> 'email_verified' is distinct from old.identity_data ->> 'email_verified' then
    perform private.check_new_identity(new.user_id, array['email'], array[v_email]);
  end if;
  return new;
end;
$$;

-- Everything in the app needs a gender first (complete_onboarding or a direct update), so an unconfirmed
-- account stops here, whatever Auth's settings allow.
create function private.profiles_require_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if private.account_is_unconfirmed(new.id) then
    raise exception 'email_not_confirmed' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.auth_users_account_gate() from public, anon, authenticated;
revoke all on function private.auth_identities_gate() from public, anon, authenticated;
revoke all on function private.profiles_require_confirmed() from public, anon, authenticated;

create trigger auth_users_account_gate
  before insert or update of email, email_confirmed_at, encrypted_password, deleted_at on auth.users
  for each row execute function private.auth_users_account_gate();
create trigger auth_identities_gate
  before insert or update of provider_id, identity_data or delete on auth.identities
  for each row execute function private.auth_identities_gate();
create trigger profiles_require_confirmed before update of gender, is_18_confirmed on public.profiles
  for each row when ((old.gender is null and new.gender is not null) or (new.is_18_confirmed and not old.is_18_confirmed))
  execute function private.profiles_require_confirmed();

-- =============================================================================================
-- 6. Cleanup
-- =============================================================================================
-- Connections and attempts after a day; accounts whose address was never confirmed after a day (somebody may
-- have typed another person's address). Such an account never keeps the owner out: with a code it becomes
-- theirs, and Google takes it over (Auth removes the unconfirmed sign-in).
create function private.cleanup_signups(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total integer := 0;
  v_count integer;
begin
  delete from private.signup_attempts a where a.created_at < p_now - interval '1 day';
  get diagnostics v_count = row_count;
  v_total := v_total + v_count;
  delete from private.phone_block_sources s where s.expires_at <= p_now;
  get diagnostics v_count = row_count;
  v_total := v_total + v_count;
  delete from auth.users u
   where u.id in (
     select c.id from auth.users c
      where c.email <> '' and c.email_confirmed_at is null
        and coalesce(c.phone, '') = '' and c.phone_confirmed_at is null
        and c.last_sign_in_at is null and c.deleted_at is null
        and c.created_at < p_now - interval '1 day'
        and coalesce(greatest(c.confirmation_sent_at, c.recovery_sent_at), c.created_at) < p_now - interval '1 day'
      order by c.created_at
      limit 500
        for update skip locked);
  get diagnostics v_count = row_count;
  return v_total + v_count;
end;
$$;

revoke all on function private.cleanup_signups(timestamptz) from public, anon, authenticated;

select cron.schedule('mahol-signup-cleanup', '*/15 * * * *', 'select private.cleanup_signups()');
