-- Phase 2.6, R2 part B: one mailbox, one entry. Forward-only, additive (expand).
--  1. Domains that lead to one mailbox count as one: icloud.com = me.com = mac.com, and proton.me =
--     protonmail.com = pm.me = protonmail.ch. Confirmed by the providers (read 2026-12-26):
--     Apple, support.apple.com/en-us/HT201771: accounts from before 2012 "can use @icloud.com, @me.com, and
--     @mac.com" for one mailbox. Proton, proton.me/support/pm-me-addresses and /addresses-and-aliases: the short
--     and the older domains are given "with your username".
--     msn.com is left alone: Microsoft's pages don't say that Outlook.com ignores a "+" part there.
--  2. An e-mail limit must be lower than the total, or it protects nothing.
--  3. At most 3 new e-mail accounts a day for one mailbox, whatever the spelling. Only confirmed ones count:
--     anybody can ask for a code to somebody else's address.
--  4. Pasted addresses: invisible characters and "mailto:" are taken off, look-alike letters are refused.
--
-- HASHES THAT EXIST ALREADY are not rewritten. They can't be: the address isn't kept, and the account may be gone.
-- Instead every look-up by address asks for the new form and for each form an older version could have
-- stored (private.email_forms). So a block made for x@me.com still stops x@me.com, and now x@icloud.com too.
-- Invites hold the address itself, so their keys are rewritten below.
set local lock_timeout = '3s';

-- =============================================================================================
-- 1. Mailboxes
-- =============================================================================================
-- All domains of the same mailbox; the first is the one we compare with.
create function private.mailbox_domains(p_domain text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case
    when p_domain in ('gmail.com', 'googlemail.com') then array['gmail.com', 'googlemail.com']
    when p_domain in ('icloud.com', 'me.com', 'mac.com') then array['icloud.com', 'me.com', 'mac.com']
    when p_domain in ('proton.me', 'protonmail.com', 'pm.me', 'protonmail.ch')
      then array['proton.me', 'protonmail.com', 'pm.me', 'protonmail.ch']
    else array[p_domain] end;
$$;

-- As in 20261226160000, with the domains above.
create or replace function private.email_normalised(p_email text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_local text;
  v_domain text;
begin
  if char_length(v_email) > 254 or v_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@.[:space:][:cntrl:]]+\.?$' then
    return null;
  end if;
  v_local := split_part(v_email, '@', 1);
  v_domain := (private.mailbox_domains(rtrim(split_part(v_email, '@', 2), '.')))[1];
  if v_domain in ('gmail.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'proton.me') then
    v_local := split_part(v_local, '+', 1);
  end if;
  if v_domain = 'gmail.com' then
    v_local := replace(v_local, '.', '');
  end if;
  if v_local = '' then
    return null;
  end if;
  return v_local || '@' || v_domain;
end;
$$;

-- The normalised address, and every form that 20261226160000 may have hashed for the same mailbox (there the
-- domains were kept apart, and mac.com and protonmail.ch kept a "+" part). Empty when it isn't an address.
create function private.email_forms(p_email text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct x.form), '{}')
    from (select private.email_normalised(p_email) as key,
                 rtrim(lower(btrim(p_email)), '.') as typed) e
   cross join lateral (
     select e.key as form
     union all
     select split_part(e.key, '@', 1) || '@' || d
       from unnest(private.mailbox_domains(split_part(e.key, '@', 2))) d where d <> 'googlemail.com'
     union all
     select e.typed where split_part(e.typed, '@', 2) in ('mac.com', 'protonmail.ch')
   ) x
   where e.key is not null;
$$;

-- The hashes of those forms. NULL inside when the key is missing (the callers check that first).
create function private.email_hashes(p_email text)
returns bytea[]
language sql
stable
security definer
set search_path = ''
as $$
  select array(select private.keyed_hash('email:' || f) from unnest(private.email_forms(p_email)) f);
$$;

-- Is this mailbox on the ban list, under any form?
create function private.email_blocked(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.phone_blocks b
                  where b.phone_hash = any (private.email_hashes(p_email)) and (b.expires_at is null or b.expires_at > now()));
$$;

revoke all on function private.mailbox_domains(text) from public, anon, authenticated;
revoke all on function private.email_forms(text) from public, anon, authenticated;
revoke all on function private.email_hashes(text) from public, anon, authenticated;
revoke all on function private.email_blocked(text) from public, anon, authenticated;

-- An address as people paste it: without the invisible characters that chat apps and web pages add (zero-width,
-- text direction, no-break space), without "mailto:", in small letters. NULL when another character outside
-- ASCII is left, e.g. a Cyrillic "a": it looks right and would never match the real address.
create function private.clean_email(p_email text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_email text := btrim(regexp_replace(p_email, '[\u00A0\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]', '', 'g'), E' \t\r\n');
begin
  if v_email ~* '^mailto:' then
    v_email := btrim(split_part(substr(v_email, 8), '?', 1));
  end if;
  -- Before lower(), which turns some of those letters into plain ones.
  if v_email ~ '[^ -~]' then
    return null;
  end if;
  return lower(v_email);
end;
$$;
revoke all on function private.clean_email(text) from public, anon, authenticated;

-- As in 20261226160200, with the cleaned address.
create or replace function private.add_email_invite(p_email text, p_invited_by uuid default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := private.clean_email(p_email);
  v_key text := private.email_normalised(v_email);
begin
  if v_key is null then
    return 'invalid';
  end if;
  if private.email_is_disposable(v_email) then
    return 'not_accepted';
  end if;
  insert into private.signup_email_invites (email, email_key, invited_by)
  values (v_email, v_key, p_invited_by)
  on conflict (email_key) do nothing;
  return case when found then 'added' else 'already_invited' end;
end;
$$;

-- As in 20261226160300, with the cleaned address.
create or replace function private.make_first_admin(p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := private.clean_email(p_email);
  v_id uuid;
  v_profile public.profiles;
begin
  perform pg_advisory_xact_lock(hashtextextended('first_admin', 0));
  if exists (select 1 from public.profiles p where p.role = 'admin') then
    raise exception 'admin_exists' using errcode = 'P0001',
      detail = 'there is an admin already; an admin gives roles in the admin console';
  end if;
  if v_email is null then
    raise exception 'invalid_email' using errcode = '22023', detail = 'a letter in the address isn''t a plain Latin one: type it by hand';
  end if;
  select u.id into v_id from auth.users u
   where u.email = v_email and not u.is_sso_user and u.email_confirmed_at is not null;
  if not found then
    raise exception 'user_not_found' using errcode = 'P0002',
      detail = 'no account with this confirmed address: sign in to the app with it first';
  end if;
  select * into v_profile from public.profiles p where p.id = v_id for update;
  if not found or v_profile.status <> 'active' or v_profile.deleted_at is not null then
    raise exception 'account_inactive' using errcode = '42501';
  end if;
  if v_profile.gender is null or not v_profile.is_18_confirmed then
    raise exception 'profile_incomplete' using errcode = 'P0001', detail = 'finish the sign-up form in the app first';
  end if;
  update public.profiles set role = 'admin' where id = v_id;
  perform private.write_audit(null, 'user.first_admin', 'user', v_id, jsonb_build_object('from', v_profile.role, 'to', 'admin'));
  return 'done: this account is now an admin';
end;
$$;

-- As in 20261226160200. joined: an account has any address of this mailbox, as in the check at sign-up. The
-- accounts are read once for the page; the domain is compared first, which is cheap.
create or replace function public.admin_list_email_invites(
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
declare
  v_key text := private.email_normalised(private.clean_email(p_email));
begin
  perform private.require_admin();
  if p_limit is null or p_limit not between 1 and 200 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_limit must be 1..200';
  end if;
  if (p_before is null) <> (p_before_id is null) then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_before and p_before_id go together';
  end if;
  if p_email is not null and v_key is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_email must be an e-mail address';
  end if;
  return query
  with page as materialized (
    select i.* from private.signup_email_invites i
     where (p_email is null or i.email_key = v_key)
       and (p_before is null or (i.created_at, i.id) < (p_before, p_before_id))
     order by i.created_at desc, i.id desc
     limit p_limit
  ), accounts as materialized (
    select private.email_normalised(u.email) as key from auth.users u
     where not u.is_sso_user and u.email_confirmed_at is not null
       and lower(split_part(u.email, '@', 2)) in (
         select d from page g cross join lateral unnest(private.mailbox_domains(split_part(g.email_key, '@', 2))) d)
  )
  select g.id, private.email_hint(g.email), g.invited_by, g.created_at,
         g.email_key in (select a.key from accounts a where a.key is not null)
    from page g
   order by g.created_at desc, g.id desc;
end;
$$;

-- Invites pasted before this file: cleaned. Then the same mailbox invited twice keeps the first invite.
update private.signup_email_invites i set email = private.clean_email(i.email)
 where i.email <> private.clean_email(i.email) and private.email_normalised(private.clean_email(i.email)) is not null;
delete from private.signup_email_invites i
 using private.signup_email_invites k
 where private.email_normalised(k.email) = private.email_normalised(i.email) and (k.created_at, k.id) < (i.created_at, i.id);
update private.signup_email_invites i set email_key = private.email_normalised(i.email)
 where i.email_key <> private.email_normalised(i.email);

-- As in 20261226160200; only the ban list is asked for every form of the address.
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
    if found and v_email_hash is not null and not private.email_blocked(v_email) then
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
    v_blocked := private.email_blocked(v_email) or private.phone_hash_blocked(v_google_hash);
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

-- As in 20261226160200; same change.
create or replace function private.check_new_identity(p_user_id uuid, p_kinds text[], p_values text[])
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
    elsif private.phone_hash_blocked(v_hash) or (p_kinds[i] = 'email' and private.email_blocked(p_values[i])) then
      raise exception 'identity_not_accepted' using errcode = '42501';
    elsif p_kinds[i] = 'email' and private.email_is_disposable(p_values[i]) then
      raise exception 'email_not_accepted' using errcode = '42501';
    end if;
  end loop;
end;
$$;

-- As in 20261226160000; kept evidence is compared with every form of the live accounts' addresses.
create or replace function private.ban_deleted_account(
  p_caller public.profiles,
  p_hash bytea,
  p_report_id uuid,
  p_offender_id uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
  v_fingerprint text;
  v_evidence_id uuid;
  v_linked public.profiles;
  v_linked_ids uuid[] := '{}';
  v_hashes bytea[];
  v_result text;
  v_batch uuid;
  v_batches uuid[];
  v_row record;
begin
  select e.id, e.offender_phone_key into v_evidence_id, v_fingerprint
    from public.reports r
    join private.moderation_evidence e on e.target_type = r.target_type and e.target_id = r.target_id
   where r.id = p_report_id and e.offender_phone_hash is not distinct from p_hash;
  if found and not private.phone_key_is_current(v_fingerprint) then
    raise exception 'phone_hash_outdated' using errcode = 'P0001',
      detail = 'the kept identities were hashed with a phone_hash_key that no longer exists';
  end if;
  select array_remove(array_agg(i.identity_hash) || p_hash, null) into v_hashes
    from private.moderation_evidence_identities i where i.evidence_id = v_evidence_id;

  if not coalesce((select s.ban_linked_accounts from public.app_settings s where s.id), false) then
    v_result := 'off';
  else
    v_key := private.vault_secret('phone_hash_key');
    if v_key is null then
      v_result := 'unavailable';
    else
      v_result := 'none';
      -- Same hashes as private.identity_hash, with the key read once. The profiles are locked before anything
      -- is blocked: the order every other status change uses, so the two can't deadlock.
      for v_linked in
        select p.*
          from public.profiles p
         where p.deleted_at is null
           and p.id in (
             select u.id from auth.users u
              where u.phone <> ''
                and extensions.hmac(convert_to(regexp_replace(u.phone, '^\+', ''), 'UTF8'), convert_to(v_key, 'UTF8'), 'sha256') = any (v_hashes)
             union
             select u.id from auth.users u
              where u.email_confirmed_at is not null
                and exists (select 1 from unnest(private.email_forms(u.email)) f where extensions.hmac(convert_to('email:' || f, 'UTF8'), convert_to(v_key, 'UTF8'), 'sha256') = any (v_hashes))
             union
             select d.user_id from auth.identities d
              where d.provider = 'google'
                and (extensions.hmac(convert_to('google:' || d.provider_id, 'UTF8'), convert_to(v_key, 'UTF8'), 'sha256') = any (v_hashes)
                     or (d.identity_data ->> 'email_verified' = 'true'
                         and exists (select 1 from unnest(private.email_forms(d.identity_data ->> 'email')) f where extensions.hmac(convert_to('email:' || f, 'UTF8'), convert_to(v_key, 'UTF8'), 'sha256') = any (v_hashes)))))
         order by p.id
           for update of p
      loop
        if v_linked.id = p_caller.id then
          v_result := case when v_result = 'none' then 'skipped_self' else v_result end;
        elsif v_linked.role in ('moderator', 'admin') then
          v_result := case when v_result in ('none', 'skipped_self') then 'skipped_staff' else v_result end;
        elsif v_linked.status = 'banned' then
          v_result := case when v_result = 'banned' then v_result else 'already_banned' end;
        else
          v_result := 'banned';
          v_linked_ids := v_linked_ids || v_linked.id;
        end if;
      end loop;
    end if;
  end if;

  -- One decision, undone together: what is blocked here belongs to the live accounts this bans, so reinstating
  -- them frees it. Without one it belongs to the deleted account, and only an admin's lift frees it.
  v_batches := case when cardinality(v_linked_ids) > 0
    then array(select private.account_batch(x) from unnest(v_linked_ids) x)
    else array[private.account_batch(p_offender_id)] end;
  for v_row in
    select h.kind, h.hash from (
      select 'phone' as kind, p_hash as hash where p_hash is not null
      union all
      select i.kind, i.identity_hash from private.moderation_evidence_identities i where i.evidence_id = v_evidence_id) h
     order by h.hash
  loop
    foreach v_batch in array v_batches loop
      perform private.block_identity(v_row.kind, v_row.hash, 'banned', null, v_batch);
    end loop;
  end loop;

  for v_linked in select p.* from public.profiles p where p.id = any (v_linked_ids) order by p.id loop
    perform private.apply_user_status(p_caller, v_linked.id, 'banned');
    perform private.write_audit(p_caller.id, 'user.linked_ban', 'user', v_linked.id,
      jsonb_strip_nulls(jsonb_build_object(
        'report_id', p_report_id, 'offender_id', p_offender_id, 'from', v_linked.status, 'to', 'banned',
        'source', case when p_hash is not null and p_hash = private.phone_hash((select u.phone from auth.users u where u.id = v_linked.id))
                       then 'evidence_phone_match' else 'evidence_identity_match' end)));
  end loop;
  return v_result;
end;
$$;

-- As in 20261226160000; frees every form of the address.
create or replace function public.admin_lift_email_block(p_email text, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_reason text := nullif(btrim(p_reason), '');
  v_own bytea[];
  v_block private.phone_blocks;
  v_hashes bytea[] := '{}';
  v_batches uuid[];
  v_count integer := 0;
begin
  v_caller := private.require_active_caller();
  if v_caller.role <> 'admin' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if private.email_normalised(p_email) is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_email must be an e-mail address';
  end if;
  if v_reason is not null and char_length(v_reason) > 1000 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_reason must be at most 1000 characters';
  end if;
  -- The reason is kept in the audit log, where no address and no phone may go.
  if position('@' in v_reason) > 0
     or regexp_replace(v_reason, '[\s+‐‑‒–—−-]', '', 'g') ~ '[0-9٠-٩۰-۹]{8}' then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_reason must not contain an e-mail address or a phone number';
  end if;
  if private.identity_hash('email', p_email) is null then
    raise exception 'phone_check_unavailable' using errcode = 'P0001';
  end if;

  -- Every form of the address that is listed, locked in hash order; the strongest one is named in the audit row.
  v_own := array(select b.phone_hash from private.phone_blocks b
                  where b.phone_hash = any (private.email_hashes(p_email)) order by b.phone_hash for update);
  select * into v_block from private.phone_blocks b where b.phone_hash = any (v_own)
   order by (b.reason = 'banned') desc, b.phone_hash limit 1;
  if v_block.id is not null then
    select array_agg(s.batch_id) into v_batches from private.phone_block_sources s
     where s.phone_hash = any (v_own) and s.reason = v_block.reason;
    select array_agg(distinct s.phone_hash) into v_hashes
      from private.phone_block_sources s join private.phone_blocks b on b.phone_hash = s.phone_hash
     where s.batch_id = any (v_batches) and b.kind <> 'phone' and b.phone_hash <> all (v_own);
    perform private.release_blocks(v_own, null);
    perform private.release_blocks(v_hashes, v_batches);
    select count(*) + cardinality(v_own) into v_count from unnest(v_hashes) h
     where not exists (select 1 from private.phone_blocks b where b.phone_hash = h);
  end if;
  perform private.write_audit(v_caller.id, 'email_block.lift', 'email_block', v_block.id,
    jsonb_strip_nulls(jsonb_build_object(
      'lifted', v_block.id is not null, 'identities', v_count, 'block_reason', v_block.reason, 'reason', v_reason)));
  return jsonb_build_object('lifted', v_block.id is not null);
end;
$$;

-- =============================================================================================
-- 2. The e-mail limit stays below the total
-- =============================================================================================
-- 0 in total stops all new accounts at once, whatever the e-mail limit says.
update public.app_settings set email_signups_per_hour = signups_per_hour - 1
 where signups_per_hour > 0 and email_signups_per_hour >= signups_per_hour;
alter table public.app_settings add constraint app_settings_email_signups_below_total
  check (signups_per_hour = 0 or email_signups_per_hour < signups_per_hour);
comment on column public.app_settings.email_signups_per_hour is
  'How many of signups_per_hour may be e-mail accounts (0..5000), lower than the total: the rest stays for Google.';

-- =============================================================================================
-- 3. New e-mail accounts per mailbox
-- =============================================================================================
create function private.signups_per_mailbox_per_day()
returns integer
language sql
immutable
set search_path = ''
as $$ select 3; $$;
revoke all on function private.signups_per_mailbox_per_day() from public, anon, authenticated;

-- Set when the owner of the mailbox proved the address. NULL for Google (one Google account is one account here).
alter table private.signup_attempts
  add column mailbox_hash bytea check (octet_length(mailbox_hash) = 32),
  add column confirmed_at timestamptz,
  add constraint signup_attempts_confirmed_together check ((mailbox_hash is null) = (confirmed_at is null));
create index signup_attempts_mailbox_idx on private.signup_attempts (mailbox_hash, confirmed_at) where mailbox_hash is not null;
comment on table private.signup_attempts is
  'New Google and e-mail accounts let through, for the limits per hour (app_settings.signups_*) and per mailbox and day. Hashes only, one day. Never delete rows younger than a day.';

-- Is the mailbox full, not counting this address?
create function private.mailbox_full(p_mailbox_hash bytea, p_except bytea)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  select count(*) >= private.signups_per_mailbox_per_day() from private.signup_attempts a
   where a.mailbox_hash = p_mailbox_hash and a.identity_hash <> p_except
     and a.confirmed_at > clock_timestamp() - interval '1 day';
$$;

-- The first confirmation of an address that came through reserve_email_signup counts for its mailbox. The limit
-- is kept here, one confirmation per mailbox at a time: many addresses can be reserved at once, and
-- reservations alone must never refuse the owner. Auth reports the refusal as a general database error.
create function private.auth_users_mailbox_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash bytea;
  v_mailbox bytea;
begin
  if tg_op = 'UPDATE' and old.email_confirmed_at is not null then
    return null;
  end if;
  v_hash := private.signup_hash('email', new.email);
  if not exists (select 1 from private.signup_attempts a where a.identity_hash = v_hash) then
    return null;
  end if;
  v_mailbox := private.keyed_hash('mailbox:' || private.email_normalised(new.email));
  perform pg_advisory_xact_lock(hashtextextended('mailbox:' || encode(v_mailbox, 'hex'), 0));
  if private.mailbox_full(v_mailbox, v_hash) then
    raise exception 'mailbox_limit' using errcode = '42501';
  end if;
  update private.signup_attempts a set mailbox_hash = v_mailbox, confirmed_at = clock_timestamp() where a.identity_hash = v_hash;
  return null;
end;
$$;
revoke all on function private.mailbox_full(bytea, bytea) from public, anon, authenticated;
revoke all on function private.auth_users_mailbox_limit() from public, anon, authenticated;

create trigger auth_users_mailbox_limit after insert or update of email_confirmed_at on auth.users
  for each row when (new.email_confirmed_at is not null and new.email <> '' and new.deleted_at is null)
  execute function private.auth_users_mailbox_limit();

-- As in 20261226160200, plus the limit per mailbox: no code is sent that could not be used. It answers
-- email_limit, like the hourly one for e-mail: same meaning for the visitor ("later, or use Google").
create or replace function public.reserve_email_signup(p_email text, p_connection text)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '1s'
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
  elsif private.email_blocked(v_email) then
    v_reason := 'blocked';
  elsif not coalesce((select s.public_signup from public.app_settings s where s.id), false)
        and not exists (select 1 from private.signup_email_invites i where i.email_key = v_key) then
    v_reason := 'signup_closed';
  else
    v_hash := private.signup_hash('email', v_email);
    if private.mailbox_full(private.keyed_hash('mailbox:' || v_key), v_hash) then
      -- Not a reason of its own: nobody may learn that a mailbox was used before.
      v_reason := 'email_limit';
    else
      v_reason := private.take_signup_place('email', v_hash, private.connection_hash(p_connection), interval '2 minutes');
    end if;
  end if;
  return jsonb_build_object('allowed', v_reason = 'ok', 'new_account', true, 'reason', v_reason);
end;
$$;

comment on function public.reserve_email_signup(text, text) is
  'Service role only, right before asking Auth for an e-mail code. {allowed, new_account, reason}. email_limit: too many e-mail accounts this hour, or 3 accounts confirmed today on this mailbox. Without it the sign-up hook refuses a new e-mail account.';
