-- Phase 2.6: follow-ups from the reviews. Forward-only, additive (expand).
--  1. The chat filter's starter words. Until now only seed.sql had them, so hosted projects filtered nothing.
--  2. A Google sign-in is never refused for the limit per mailbox.
--  3. Pasted addresses: "Ali Khan<ali@x.pk>" means ali@x.pk; other brackets and quotes are refused.
set local lock_timeout = '3s';

-- =============================================================================================
-- 1. Starter words for the chat filter
-- =============================================================================================
-- Once: a migration runs a single time per database, so a word that a moderator removes later stays removed.
insert into public.moderation_terms (term) values
  ('hookup'), ('sugar daddy'), ('escort'), ('nudes'), ('onlyfans'), ('send pics')
on conflict (term) do nothing;

-- =============================================================================================
-- 2. New accounts per mailbox: Google doesn't count
-- =============================================================================================
-- As in 20261226170000, plus the check for Google. Somebody who asked for a code first and then took Google has a
-- reservation, so their Google account was counted, or refused, as an e-mail account.
-- Auth writes the Google identity before it confirms the address. An e-mail account can't get around the limit
-- with this: Google itself must have confirmed this very address, and one Google account is one account here.
create or replace function private.auth_users_mailbox_limit()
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
  if exists (select 1 from auth.identities i
              where i.user_id = new.id and i.provider = 'google'
                and lower(i.identity_data ->> 'email') = lower(new.email)
                and i.identity_data ->> 'email_verified' = 'true') then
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

-- =============================================================================================
-- 3. Pasted addresses
-- =============================================================================================
-- As in 20261226170000, plus: of "Ali Khan <ali@x.pk>" the part inside the brackets counts. After that an address
-- with brackets, quotes or a backtick is refused: it was cut out of something else. An apostrophe inside the
-- name stays allowed (o'neil@x.ie). Same rules as cleanEmail in packages/core.
create or replace function private.clean_email(p_email text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_email text := btrim(regexp_replace(p_email, '[\u00A0\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]', '', 'g'), E' \t\r\n');
begin
  if v_email ~ '^[^<>]*<[^<>]+>$' then
    v_email := btrim(split_part(rtrim(v_email, '>'), '<', 2), E' \t\r\n');
  end if;
  if v_email ~* '^mailto:' then
    v_email := btrim(split_part(substr(v_email, 8), '?', 1));
  end if;
  -- Before lower(), which turns some of those letters into plain ones.
  if v_email ~ '[^ -~]' or v_email ~ '[][<>(){}"`]' or v_email ~ '(^|[^A-Za-z0-9])''|''([^A-Za-z0-9]|$)|@.*''' then
    return null;
  end if;
  return lower(v_email);
end;
$$;

-- Invites that were saved as "khan<ali@x.pk" can't be used by anybody. Repair them, or remove the ones whose
-- address was invited in the right form as well.
with broken as (
  select i.id, btrim(split_part(rtrim(i.email, '>'), '<', 2)) as email
    from private.signup_email_invites i where i.email like '%<%'
), fixed as (
  select distinct on (private.email_normalised(b.email)) b.id, b.email, private.email_normalised(b.email) as key
    from broken b
   where private.email_normalised(b.email) is not null
     and not exists (select 1 from private.signup_email_invites o where o.email_key = private.email_normalised(b.email))
   order by private.email_normalised(b.email), b.id
)
update private.signup_email_invites i set email = f.email, email_key = f.key from fixed f where i.id = f.id;
delete from private.signup_email_invites where email like '%<%';
