-- Phase 2.6, R8: sign-in codes by e-mail: the one-time permission to send, the daily and monthly limit, and
-- what the sign-in page may offer. Forward-only, additive (expand).
--
-- As for text messages (20261226100000, 20261226130000): Supabase Auth's own address for codes can be called
-- by anyone, so the Send Email hook (supabase/functions/send-email) sends only what request_email_code
-- announced. What is different:
--  * An announcement is tied to one request by a random value (the permit). Our server gives its hash to
--    request_email_code and the value itself to Auth, inside the redirect address; Auth hands that to the hook.
--    So a stranger who asks Auth for the same address at the same moment uses nothing up.
--  * The place in the daily limit is taken when our server asks, before the sign-up limits are touched, and
--    both happen in one transaction. So a full day uses up no sign-up place, and an address that may not join
--    uses up no place in the day.
--  * A day is a UTC day, as at Resend (100 a day and 3,000 a month on the free plan; it refuses, it never
--    queues). When the sender itself says "limit reached", we stop asking it until the next UTC day.
--  * Auth can send other kinds of e-mail (address change, password reset, invite, ...). None is ever announced,
--    so none is ever sent, even while a code for the same address is announced.

set local lock_timeout = '3s';

-- =============================================================================================
-- 1. Settings
-- =============================================================================================
alter table public.app_settings
  add column email_sends_per_day integer not null default 90
    constraint app_settings_email_sends_per_day_range check (email_sends_per_day between 0 and 5000),
  add column email_sends_kept_for_members integer not null default 30
    constraint app_settings_email_sends_kept_range check (email_sends_kept_for_members between 0 and 5000),
  add column email_sends_per_month integer not null default 2900
    constraint app_settings_email_sends_per_month_range check (email_sends_per_month between 0 and 100000);
comment on column public.app_settings.email_sends_per_day is
  'Sign-in codes by e-mail per UTC day, for the whole project (0..5000; 0 stops them and hides the form). Keep it below the sender''s own daily limit.';
comment on column public.app_settings.email_sends_kept_for_members is
  'How many of email_sends_per_day new accounts can''t use up, so people who have an account can still sign in.';
comment on column public.app_settings.email_sends_per_month is
  'Sign-in codes by e-mail per calendar month (UTC). Keep it below the sender''s own monthly limit.';
-- Admins only (the row policy); changes are audited by the app_settings trigger.
grant update (email_sends_per_day, email_sends_kept_for_members, email_sends_per_month) on public.app_settings to authenticated;

-- =============================================================================================
-- 2. Tables (hashes only, no addresses; no access through the API)
-- =============================================================================================
create table private.email_send_allowances (
  email_hash bytea primary key check (octet_length(email_hash) = 32),
  -- SHA-256 of the random value that came with the request.
  permit_hash bytea not null check (octet_length(permit_hash) = 32),
  new_account boolean not null,
  -- The language of the page the person asked on. Auth knows it for new accounts only.
  locale text not null check (locale in ('en', 'ur')),
  expires_at timestamptz not null
);
create table private.email_hook_decisions (
  webhook_id text primary key check (char_length(webhook_id) between 1 and 200),
  email_hash bytea check (octet_length(email_hash) = 32),
  allowed boolean not null,
  reason text not null,
  new_account boolean,
  locale text,
  -- True once the function reported that the sender didn't take the message: the place was given back.
  returned boolean not null default false,
  created_at timestamptz not null
);
create index email_hook_decisions_created_idx on private.email_hook_decisions (created_at);
create table private.email_send_days (
  day date primary key,
  new_accounts integer not null default 0 check (new_accounts >= 0),
  members integer not null default 0 check (members >= 0)
);
-- One row: what the hook function last said about its sender, and a break after "limit reached".
create table private.email_sender (
  id boolean primary key default true check (id),
  -- NULL: the function has never run here. 'disabled': it can't deliver anything.
  name text check (name ~ '^[a-z]{1,20}$'),
  paused_until timestamptz,
  pause_reason text check (pause_reason in ('daily_limit', 'monthly_limit')),
  updated_at timestamptz not null default now()
);
insert into private.email_sender default values;

alter table private.email_send_allowances enable row level security;
alter table private.email_hook_decisions enable row level security;
alter table private.email_send_days enable row level security;
alter table private.email_sender enable row level security;
revoke all on private.email_send_allowances, private.email_hook_decisions, private.email_send_days, private.email_sender
  from public, anon, authenticated;

comment on table private.email_send_allowances is
  'Codes by e-mail our server announced and the Send Email hook hasn''t sent yet. Each counts towards the day until it expires (one minute).';
comment on table private.email_hook_decisions is
  'The answer given to each webhook id of the Send Email hook, one day (refused ones: an hour).';
comment on table private.email_send_days is
  'Codes by e-mail sent per UTC day. The count for app_settings.email_sends_per_day and _per_month: never delete rows of the running month.';
comment on table private.email_sender is
  'Set by the Send Email hook (consume_email_send_allowance): the name of its sender. The sign-in page offers the code only while there is a real one.';

-- The exact address, not the normalised one: Auth sends to exactly what was asked for.
create function private.email_send_hash(p_email text)
returns bytea
language sql
stable
security definer
set search_path = ''
as $$
  select private.keyed_hash('email_send:' || lower(btrim(p_email)));
$$;

-- Call only while holding the lock 'email_send_cap'. NULL = there is room, else daily_limit, monthly_limit or
-- not_configured. p_except: this address's own open allowance isn't counted (it would be replaced).
create function private.email_send_problem(p_new_account boolean, p_except bytea default null)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now at time zone 'utc')::date;
  v_settings public.app_settings;
  v_sender private.email_sender;
  v_new integer;
  v_members integer;
  v_month integer;
begin
  select * into v_settings from public.app_settings s where s.id;
  select * into v_sender from private.email_sender s where s.id;
  if v_settings.email_sends_per_day is null or coalesce(v_sender.name, 'disabled') = 'disabled' then
    return 'not_configured';
  end if;
  if v_sender.paused_until > v_now then
    return v_sender.pause_reason;
  end if;
  select count(*) filter (where a.new_account), count(*) filter (where not a.new_account)
    into v_new, v_members
    from private.email_send_allowances a
   where a.expires_at > v_now and a.email_hash is distinct from p_except;
  select coalesce(sum(d.new_accounts + d.members), 0) + v_new + v_members into v_month
    from private.email_send_days d where d.day >= date_trunc('month', v_today)::date;
  select v_new + coalesce(sum(d.new_accounts), 0), v_members + coalesce(sum(d.members), 0) into v_new, v_members
    from private.email_send_days d where d.day = v_today;
  if v_month >= v_settings.email_sends_per_month then
    return 'monthly_limit';
  end if;
  if v_new + v_members >= v_settings.email_sends_per_day
     or (p_new_account and v_new >= v_settings.email_sends_per_day - v_settings.email_sends_kept_for_members) then
    return 'daily_limit';
  end if;
  return null;
end;
$$;

revoke all on function private.email_send_hash(text) from public, anon, authenticated;
revoke all on function private.email_send_problem(boolean, bytea) from public, anon, authenticated;

-- =============================================================================================
-- 3. Our server asks (POST /auth/email-code)
-- =============================================================================================
-- Service role only, after Turnstile and the request limits, right before signInWithOtp. In one transaction:
-- room in the day and month, then reserve_email_signup, then the allowance. {allowed, new_account, reason}:
-- the reasons of reserve_email_signup, plus daily_limit, monthly_limit and not_configured.
-- p_permit_hash: SHA-256 (hex) of the random value our server puts into the redirect address.
-- A banned address gets signup_closed while sign-up is by invite, as any stranger does.
-- One at a time from the lock to the commit, so parallel calls can't pass the limit. A wait longer than a
-- second is an error, so nothing is sent.
create function public.request_email_code(p_email text, p_connection text, p_permit_hash text, p_locale text default 'en')
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '1s'
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_hash bytea := private.email_send_hash(v_email);
  v_new boolean;
  v_problem text;
  v_reserved jsonb;
begin
  if p_permit_hash is null or p_permit_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_permit_hash must be a SHA-256 in hex';
  end if;
  if private.email_normalised(v_email) is null then
    return jsonb_build_object('allowed', false, 'new_account', false, 'reason', 'invalid_email');
  end if;
  if v_hash is null then
    return jsonb_build_object('allowed', false, 'new_account', false, 'reason', 'unavailable');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('email_send_cap', 0));
  -- The same question reserve_email_signup asks.
  v_new := not exists (select 1 from auth.users u
                        where u.email = v_email and not u.is_sso_user and u.email_confirmed_at is not null);
  v_problem := private.email_send_problem(v_new, v_hash);
  if v_problem is not null then
    return jsonb_build_object('allowed', false, 'new_account', v_new, 'reason', v_problem);
  end if;
  v_reserved := public.reserve_email_signup(v_email, p_connection);
  if v_reserved ->> 'reason' = 'blocked'
     and not coalesce((select s.public_signup from public.app_settings s where s.id), false) then
    return v_reserved || '{"reason": "signup_closed"}'::jsonb;
  end if;
  if v_reserved -> 'allowed' = 'true'::jsonb then
    insert into private.email_send_allowances as a (email_hash, permit_hash, new_account, locale, expires_at)
    values (v_hash, decode(p_permit_hash, 'hex'), v_new, case when p_locale = 'ur' then 'ur' else 'en' end,
            clock_timestamp() + interval '1 minute')
    on conflict (email_hash) do update
      set permit_hash = excluded.permit_hash, new_account = excluded.new_account, locale = excluded.locale, expires_at = excluded.expires_at;
  end if;
  return v_reserved;
end;
$$;

-- =============================================================================================
-- 4. The Send Email hook asks (supabase/functions/send-email)
-- =============================================================================================
-- Service role only. Uses up the allowance: send only when allowed and not replayed.
-- p_permit_hash: SHA-256 (hex) of the value in the event's redirect address, or NULL. Another one, or none,
-- uses nothing up.
-- {allowed, reason, locale, new_account, replayed}. Every message that wasn't announced gets no_allowance,
-- whatever kind it is and whether the address has an account or not.
create function public.consume_email_send_allowance(p_user jsonb, p_action text, p_webhook_id text, p_sender text, p_permit_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '1s'
as $$
declare
  v_webhook_id text := btrim(coalesce(p_webhook_id, ''));
  v_email text := btrim(coalesce(p_user ->> 'email', ''));
  v_hash bytea := private.email_send_hash(v_email);
  v_permit bytea := case when p_permit_hash ~ '^[0-9a-f]{64}$' then decode(p_permit_hash, 'hex') end;
  v_seen private.email_hook_decisions;
  v_allowance private.email_send_allowances;
  v_allowed boolean := false;
  v_reason text := 'no_allowance';
  v_cap integer;
begin
  if char_length(v_webhook_id) not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_webhook_id must be 1..200 characters';
  end if;
  if p_user is null or jsonb_typeof(p_user) <> 'object' then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_user must be the user object of the hook event';
  end if;

  -- The signature was checked, so this is our function with its secret. Written only when it changes.
  update private.email_sender s set name = p_sender, paused_until = null, pause_reason = null, updated_at = clock_timestamp()
   where s.id and s.name is distinct from p_sender;

  -- Two deliveries of one webhook id wait for each other, so both see one decision.
  perform pg_advisory_xact_lock(hashtextextended('email_hook|' || v_webhook_id, 0));
  select * into v_seen from private.email_hook_decisions d where d.webhook_id = v_webhook_id;
  if found then
    -- An id belongs to one message: the same id for another address is never a repeat.
    if v_seen.email_hash is distinct from v_hash then
      return jsonb_build_object('allowed', false, 'reason', 'no_allowance', 'replayed', true);
    end if;
    return jsonb_build_object('allowed', v_seen.allowed, 'reason', v_seen.reason, 'locale', v_seen.locale,
                              'new_account', v_seen.new_account, 'replayed', true);
  end if;

  if v_hash is null then
    v_reason := 'unavailable';
  -- signup: a new address (or one that never confirmed). magiclink: an account that exists.
  elsif p_action in ('signup', 'magiclink')
        and btrim(coalesce(p_user ->> 'new_email', '')) = '' and btrim(coalesce(p_user ->> 'email_change', '')) = ''
        -- Looked at without the lock: calls that nobody announced never wait for it.
        and exists (select 1 from private.email_send_allowances a 
                     where a.email_hash = v_hash and a.permit_hash = v_permit and a.expires_at > clock_timestamp()) then
    perform pg_advisory_xact_lock(hashtextextended('email_send_cap', 0));
    delete from private.email_send_allowances a
     where a.email_hash = v_hash and a.permit_hash = v_permit and a.expires_at > clock_timestamp()
    returning * into v_allowance;
    if found then
      -- The place was taken when we asked. Again only for a limit that was lowered since (0 = stop).
      select s.email_sends_per_day into v_cap from public.app_settings s where s.id;
      v_allowed := coalesce((select d.new_accounts + d.members from private.email_send_days d
                              where d.day = (clock_timestamp() at time zone 'utc')::date), 0) < coalesce(v_cap, 0);
      v_reason := case when v_allowed then 'ok' else 'daily_limit' end;
      if v_allowed then
        insert into private.email_send_days as d (day, new_accounts, members)
        values ((clock_timestamp() at time zone 'utc')::date, v_allowance.new_account::int, (not v_allowance.new_account)::int)
        on conflict (day) do update
          set new_accounts = d.new_accounts + excluded.new_accounts, members = d.members + excluded.members;
        -- The permission to create the account ends with the code that was sent (section 5).
        update private.signup_attempts a set permit_expires_at = null
         where v_allowance.new_account and a.identity_hash = private.signup_hash('email', v_email);
      end if;
    end if;
  end if;

  insert into private.email_hook_decisions (webhook_id, email_hash, allowed, reason, new_account, locale, created_at)
  values (v_webhook_id, v_hash, v_allowed, v_reason, v_allowance.new_account, v_allowance.locale, clock_timestamp());
  return jsonb_build_object('allowed', v_allowed, 'reason', v_reason, 'locale', v_allowance.locale,
                            'new_account', v_allowance.new_account, 'replayed', false);
end;
$$;

-- Service role only: the sender certainly didn't take the message, so its place is free again (once).
-- p_reason: not_sent, or the sender's own daily_limit or monthly_limit: then no code is asked for until the
-- next UTC day.
create function public.return_email_send(p_webhook_id text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
set lock_timeout = '1s'
as $$
declare
  v_decision private.email_hook_decisions;
begin
  if p_reason is null or p_reason not in ('not_sent', 'daily_limit', 'monthly_limit') then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_reason';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('email_send_cap', 0));
  update private.email_hook_decisions d set returned = true
   where d.webhook_id = btrim(p_webhook_id) and d.allowed and not d.returned
  returning * into v_decision;
  if not found then
    return;
  end if;
  update private.email_send_days d
     set new_accounts = greatest(d.new_accounts - v_decision.new_account::int, 0),
         members = greatest(d.members - (not v_decision.new_account)::int, 0)
   where d.day = (v_decision.created_at at time zone 'utc')::date;
  if p_reason <> 'not_sent' then
    update private.email_sender s
       set pause_reason = p_reason, updated_at = clock_timestamp(),
           paused_until = (date_trunc('day', clock_timestamp() at time zone 'utc') + interval '1 day') at time zone 'utc'
     where s.id;
  end if;
end;
$$;

-- =============================================================================================
-- 5. The sign-up hook no longer uses up the permission to create an account
-- =============================================================================================
-- Auth asks it before the account exists and outside its transaction, for a stranger's call too, so a stranger
-- could use up the owner's permission. The Send Email hook is asked inside the transaction and knows the permit:
-- it ends the permission, and when it refuses, Auth undoes the new account. Only this statement of the function
-- changes, whatever else an earlier migration changed in it.
do $do$
declare
  v_old constant text := 'update private.signup_attempts a set permit_expires_at = null';
  v_definition text := pg_get_functiondef('private.hook_before_user_created(jsonb)'::regprocedure);
begin
  if (length(v_definition) - length(replace(v_definition, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'private.hook_before_user_created is not the function this migration knows';
  end if;
  v_definition := replace(v_definition, v_old, 'perform 1 from private.signup_attempts a');
  v_definition := replace(v_definition, 'The permit is used up here, by one caller only (row lock).',
                          'The permit is used up by the Send Email hook (consume_email_send_allowance).');
  execute v_definition;
end
$do$;

-- =============================================================================================
-- 6. What the sign-in page may offer
-- =============================================================================================
-- Everyone. {"invite_only": boolean, "email_codes": boolean}. email_codes: the hook function has run here with
-- a real sender. Whether e-mail sign-in is on in Auth, the page asks Auth itself.
create function public.get_sign_in_options()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'invite_only', not coalesce((select s.public_signup from public.app_settings s where s.id), false),
    'email_codes', coalesce((select s.email_sends_per_day > 0 from public.app_settings s where s.id), false)
      and coalesce((select e.name <> 'disabled' from private.email_sender e where e.id), false));
$$;

revoke all on function public.request_email_code(text, text, text, text) from public, anon, authenticated;
revoke all on function public.consume_email_send_allowance(jsonb, text, text, text, text) from public, anon, authenticated;
revoke all on function public.return_email_send(text, text) from public, anon, authenticated;
revoke all on function public.get_sign_in_options() from public;
grant execute on function public.request_email_code(text, text, text, text) to service_role;
grant execute on function public.consume_email_send_allowance(jsonb, text, text, text, text) to service_role;
grant execute on function public.return_email_send(text, text) to service_role;
grant execute on function public.get_sign_in_options() to anon, authenticated, service_role;

comment on function public.request_email_code(text, text, text, text) is
  'Service role only, right before asking Auth for an e-mail code. Checks the daily and monthly limit, then reserve_email_signup, then announces one send for a minute. {allowed, new_account, reason}.';
comment on function public.consume_email_send_allowance(jsonb, text, text, text, text) is
  'Service role only, called by the Send Email hook. Uses up the allowance. {allowed, reason, locale, new_account, replayed}: send only when allowed and not replayed.';
comment on function public.return_email_send(text, text) is
  'Service role only, called by the Send Email hook when the sender refused the message. Gives the place back; daily_limit and monthly_limit also stop codes until the next UTC day.';
comment on function public.get_sign_in_options() is
  'Public: whether sign-up is by invite only, and whether codes by e-mail can be sent here.';

-- =============================================================================================
-- 7. Cleanup
-- =============================================================================================
create function private.cleanup_email_codes(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_total integer := 0;
  v_count integer;
begin
  delete from private.email_send_allowances a where a.expires_at <= p_now;
  get diagnostics v_count = row_count;
  v_total := v_total + v_count;
  delete from private.email_hook_decisions d
   where d.created_at < p_now - interval '1 day'
      or (not d.allowed and d.created_at < p_now - interval '1 hour');
  get diagnostics v_count = row_count;
  v_total := v_total + v_count;
  delete from private.email_send_days d where d.day < (p_now at time zone 'utc')::date - 62;
  get diagnostics v_count = row_count;
  return v_total + v_count;
end;
$$;

revoke all on function private.cleanup_email_codes(timestamptz) from public, anon, authenticated;

select cron.schedule('mahol-email-code-cleanup', '*/15 * * * *', 'select private.cleanup_email_codes()');
