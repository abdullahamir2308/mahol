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

-- Invites that were saved as "khan<ali@x.pk" can't be used by anybody. The part after the bracket is cleaned like
-- any pasted address. Not repaired but removed: when there is an address in front of the bracket too
-- ("ali@x.pk<b@y.pk": nobody knows who was meant), when it still isn't an address, and when the right one was
-- invited as well. The notice says how many, never which.
do $$
declare
  v_invite record;
  v_email text;
  v_key text;
  v_lost integer := 0;
begin
  for v_invite in select i.id, i.email from private.signup_email_invites i where i.email like '%<%' order by i.created_at, i.id loop
    v_email := case when split_part(v_invite.email, '<', 1) not like '%@%'
                    then private.clean_email(rtrim(substr(v_invite.email, strpos(v_invite.email, '<') + 1), '> ')) end;
    v_key := private.email_normalised(v_email);
    if v_key is null or private.email_is_disposable(v_email) then
      v_lost := v_lost + 1;
    elsif not exists (select 1 from private.signup_email_invites o where o.email_key = v_key) then
      update private.signup_email_invites i set email = v_email, email_key = v_key where i.id = v_invite.id;
      continue;
    end if;
    delete from private.signup_email_invites i where i.id = v_invite.id;
  end loop;
  if v_lost > 0 then
    raise notice 'invites that could not be repaired and were removed: %', v_lost;
  end if;
end;
$$;
