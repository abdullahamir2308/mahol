-- Phase 2.6, R2: the ban list understands accounts without a phone. Forward-only, additive (expand).
--
-- private.phone_blocks now also holds keyed hashes of the normalised e-mail address and of Google's account
-- number (kind). The table and column names stay: running code and the cleanup job use them.
--  * Same key as phones (Vault phone_hash_key), with a prefix per kind, so no two kinds can collide.
--  * Normalised address: small letters; no "+" part at the big services that ignore it; for Gmail also no dots
--    and googlemail.com = gmail.com. Only for comparing: never the address we send to.
--  * Every identity an account has PROVED is listed: phone, confirmed address, Google number, the address
--    Google verified. An unconfirmed or pending address is left out: it may be somebody else's.
--  * Same periods as for phones: a ban until an admin lifts it, a suspended and deleted account 90 days.
--  * Two accounts can share an identity (ba.d@gmail.com and bad@gmail.com are one mailbox). So each block has
--    sources: one per account that needs it. Unbanning one account, or an admin lifting it, never removes
--    what a ban of another account still needs, even when that account is deleted.
--  * Evidence of a deleted account keeps these hashes too, so "ban" works for someone who never had a phone.
-- No address, account number or phone is stored, logged or put into an error message here.
set local lock_timeout = '3s';

-- =============================================================================================
-- 1. Hashes
-- =============================================================================================
-- The one form of an address that the ban list and the invites compare. NULL when it isn't an address.
create function private.email_normalised(p_email text)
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
  v_domain := rtrim(split_part(v_email, '@', 2), '.');
  if v_domain = 'googlemail.com' then
    v_domain := 'gmail.com';
  end if;
  if v_domain in ('gmail.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'me.com',
                  'proton.me', 'protonmail.com', 'pm.me') then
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

-- HMAC-SHA256 of any text under the key in Vault. NULL when the key is missing; the gates refuse then.
create function private.keyed_hash(p_text text)
returns bytea
language sql
stable
security definer
set search_path = ''
as $$
  select extensions.hmac(convert_to(p_text, 'UTF8'), convert_to(private.vault_secret('phone_hash_key'), 'UTF8'), 'sha256');
$$;

-- The hash the ban list holds. NULL: not a valid value, or no key.
create function private.identity_hash(p_kind text, p_value text)
returns bytea
language sql
stable
security definer
set search_path = ''
as $$
  select case p_kind
    when 'phone' then private.phone_hash(p_value)
    when 'email' then private.keyed_hash('email:' || private.email_normalised(p_value))
    when 'google' then case when p_value ~ '^[!-~]{1,255}$' then private.keyed_hash('google:' || p_value) end
  end;
$$;

-- Everything this account has proved to be. identity_hash is NULL where hashing failed (missing key).
create function private.account_identities(p_user_id uuid)
returns table (kind text, identity_hash bytea)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct i.kind, private.identity_hash(i.kind, i.value)
    from (
      select 'phone' as kind, u.phone::text as value from auth.users u where u.id = p_user_id
      union all
      select 'email', u.email::text from auth.users u where u.id = p_user_id and u.email_confirmed_at is not null
      union all
      select 'google', d.provider_id from auth.identities d where d.user_id = p_user_id and d.provider = 'google'
      union all
      select 'email', d.identity_data ->> 'email' from auth.identities d
       where d.user_id = p_user_id and d.provider = 'google' and d.identity_data ->> 'email_verified' = 'true'
    ) i
   where coalesce(i.value, '') <> '';
$$;

revoke all on function private.email_normalised(text) from public, anon, authenticated;
revoke all on function private.keyed_hash(text) from public, anon, authenticated;
revoke all on function private.identity_hash(text, text) from public, anon, authenticated;
revoke all on function private.account_identities(uuid) from public, anon, authenticated;

-- =============================================================================================
-- 2. The list
-- =============================================================================================
alter table private.phone_blocks
  add column kind text not null default 'phone'
    constraint phone_blocks_kind_check check (kind in ('phone', 'email', 'google'));

comment on table private.phone_blocks is
  'Hashed identities that may not create an account: phones, e-mail addresses, Google account numbers (kind). HMAC only (Vault phone_hash_key); nothing readable, no user id. Why each is here: phone_block_sources.';
comment on column private.phone_blocks.phone_hash is
  'The hash of private.identity_hash(kind, value). The name is from when the list held phones only.';

-- One row per account that needs the block. phone_blocks holds the strongest of them, which is what the gates
-- read. Whoever changes sources locks the phone_blocks row first, so two changes can't miss each other.
create table private.phone_block_sources (
  phone_hash bytea not null references private.phone_blocks (phone_hash) on delete cascade,
  -- private.account_batch(account): the same for all identities of one account.
  batch_id uuid not null,
  reason text not null check (reason in ('banned', 'suspended')),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (phone_hash, batch_id),
  constraint phone_block_sources_expiry_shape check ((reason = 'banned') = (expires_at is null))
);
create index phone_block_sources_batch_idx on private.phone_block_sources (batch_id);
alter table private.phone_block_sources enable row level security;
revoke all on private.phone_block_sources from public, anon, authenticated;

comment on table private.phone_block_sources is
  'Which accounts a block comes from (batch_id: a keyed hash of the account id, not the id itself).';

-- Stands for an account without naming it. NULL when the key is missing.
create function private.account_batch(p_user_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select left(encode(private.keyed_hash('batch:' || p_user_id::text), 'hex'), 32)::uuid;
$$;

-- Adds a block, or one more source to it. A ban always wins over a time-limited block. No-op for a NULL hash.
create function private.block_identity(
  p_kind text,
  p_hash bytea,
  p_reason text,
  p_expires_at timestamptz,
  p_batch_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_hash is null then
    return;
  end if;
  insert into private.phone_blocks as b (phone_hash, kind, reason, expires_at)
  values (p_hash, p_kind, p_reason, p_expires_at)
  on conflict (phone_hash) do update
    set reason = case when b.reason = 'banned' then b.reason else excluded.reason end,
        expires_at = case when b.reason = 'banned' or excluded.reason = 'banned' then null
                          else greatest(b.expires_at, excluded.expires_at) end;
  insert into private.phone_block_sources as s (phone_hash, batch_id, reason, expires_at)
  values (p_hash, coalesce(p_batch_id, gen_random_uuid()), p_reason, p_expires_at)
  on conflict (phone_hash, batch_id) do update
    set reason = excluded.reason, expires_at = excluded.expires_at
    where s.reason <> 'banned';
end;
$$;

-- As in 20261226100000, with a source of its own.
create or replace function private.block_phone_hash(p_hash bytea, p_reason text, p_expires_at timestamptz default null)
returns void
language sql
security definer
set search_path = ''
as $$
  select private.block_identity('phone', p_hash, p_reason, p_expires_at, null);
$$;

-- Takes these sources away from these blocks (p_batches NULL: all sources), then keeps each block exactly as
-- long and as strong as its other sources need.
create function private.release_blocks(p_hashes bytea[], p_batches uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_block private.phone_blocks;
  v_banned boolean;
  v_expires timestamptz;
begin
  for v_block in
    select b.* from private.phone_blocks b where b.phone_hash = any (p_hashes) order by b.phone_hash for update
  loop
    delete from private.phone_block_sources s
     where s.phone_hash = v_block.phone_hash and (p_batches is null or s.batch_id = any (p_batches));
    select coalesce(bool_or(s.reason = 'banned'), false), max(s.expires_at) into v_banned, v_expires
      from private.phone_block_sources s
     where s.phone_hash = v_block.phone_hash and (s.expires_at is null or s.expires_at > now());
    if v_banned then
      continue;
    elsif v_expires is null then
      delete from private.phone_blocks b where b.id = v_block.id;
    else
      update private.phone_blocks b set reason = 'suspended', expires_at = v_expires where b.id = v_block.id;
    end if;
  end loop;
end;
$$;

-- Lists all identities of an account. What can't be hashed leaves a trace for the admin, once.
create function private.block_account(p_user_id uuid, p_reason text, p_expires_at timestamptz default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_batch uuid := private.account_batch(p_user_id);
  v_failed boolean := false;
begin
  -- In hash order, so two bans that share an identity can't deadlock.
  for v_row in select a.kind, a.identity_hash from private.account_identities(p_user_id) a order by a.identity_hash loop
    if v_row.identity_hash is null then
      v_failed := true;
    else
      perform private.block_identity(v_row.kind, v_row.identity_hash, p_reason, p_expires_at, v_batch);
    end if;
  end loop;
  if v_failed then
    perform private.note_unlisted_phone(p_user_id, p_reason);
  end if;
end;
$$;

revoke all on function private.account_batch(uuid) from public, anon, authenticated;
revoke all on function private.block_identity(text, bytea, text, timestamptz, uuid) from public, anon, authenticated;
revoke all on function private.release_blocks(bytea[], uuid[]) from public, anon, authenticated;
revoke all on function private.block_account(uuid, text, timestamptz) from public, anon, authenticated;

-- As in 20261226100000, for all identities: a ban lists them, leaving the ban takes this account's blocks away.
-- Any other change (suspended, reinstated from a suspension) leaves the list alone: nothing on it is from
-- this account, but it may be from another one with the same mailbox or number.
create or replace function private.profiles_phone_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch uuid;
begin
  if new.status is not distinct from old.status then
    return null;
  end if;
  if new.status = 'banned' then
    perform private.block_account(new.id, 'banned');
  elsif old.status = 'banned' then
    v_batch := private.account_batch(new.id);
    perform private.release_blocks(
      array(select s.phone_hash from private.phone_block_sources s where s.batch_id = v_batch), array[v_batch]);
  end if;
  return null;
end;
$$;

-- As in 20261226100000, for all identities. The identities are still there: this runs before the cascade.
create or replace function private.auth_users_phone_block_on_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
begin
  -- FOR UPDATE: a suspension being saved right now is waited for, not missed.
  select * into v_profile from public.profiles p where p.id = old.id for update;
  if found and v_profile.status = 'suspended' then
    perform private.block_account(old.id, 'suspended', coalesce(v_profile.deleted_at, now()) + interval '90 days');
  end if;
  return old;
end;
$$;

-- As in 20261226100000, for all identities: rebuilds the list after a lost key, and only then (it lists again
-- what an admin has lifted). Returns the number of banned accounts that have an identity.
create or replace function private.backfill_phone_blocks()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_count integer := 0;
begin
  for v_id in
    select p.id from public.profiles p
     where p.status = 'banned'
       and exists (select 1 from private.account_identities(p.id) a where a.identity_hash is not null)
  loop
    perform private.block_account(v_id, 'banned');
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Accounts banned before this migration: their addresses and Google numbers, and a source for the phones that
-- are listed (not for one an admin has lifted). Other blocks are from deleted accounts: a source each.
do $$
declare
  v_row record;
begin
  for v_row in
    select a.kind, a.identity_hash, private.account_batch(p.id) as batch
      from public.profiles p cross join lateral private.account_identities(p.id) a
     where p.status = 'banned'
       and (a.kind <> 'phone' or exists (select 1 from private.phone_blocks b where b.phone_hash = a.identity_hash))
  loop
    perform private.block_identity(v_row.kind, v_row.identity_hash, 'banned', null, v_row.batch);
  end loop;
  insert into private.phone_block_sources (phone_hash, batch_id, reason, expires_at)
  select b.phone_hash, gen_random_uuid(), b.reason, b.expires_at from private.phone_blocks b
   where not exists (select 1 from private.phone_block_sources s where s.phone_hash = b.phone_hash);
end;
$$;

-- Admins only: frees a typed e-mail address, and the Google account and other address of every account whose
-- ban (or, without a ban, suspension) put it on the list. A phone stays (admin_lift_phone_block), and so does
-- what another account's block still needs. {"lifted": boolean}; audited without the address.
create function public.admin_lift_email_block(p_email text, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_reason text := nullif(btrim(p_reason), '');
  v_hash bytea;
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
  v_hash := private.identity_hash('email', p_email);
  if v_hash is null then
    raise exception 'phone_check_unavailable' using errcode = 'P0001';
  end if;

  select * into v_block from private.phone_blocks b where b.phone_hash = v_hash for update;
  if v_block.id is not null then
    select array_agg(s.batch_id) into v_batches from private.phone_block_sources s
     where s.phone_hash = v_hash and s.reason = v_block.reason;
    select array_agg(distinct s.phone_hash) into v_hashes
      from private.phone_block_sources s join private.phone_blocks b on b.phone_hash = s.phone_hash
     where s.batch_id = any (v_batches) and b.kind <> 'phone' and b.phone_hash <> v_hash;
    perform private.release_blocks(array[v_hash], null);
    perform private.release_blocks(v_hashes, v_batches);
    select count(*) + 1 into v_count from unnest(v_hashes) h
     where not exists (select 1 from private.phone_blocks b where b.phone_hash = h);
  end if;
  perform private.write_audit(v_caller.id, 'email_block.lift', 'email_block', v_block.id,
    jsonb_strip_nulls(jsonb_build_object(
      'lifted', v_block.id is not null, 'identities', v_count, 'block_reason', v_block.reason, 'reason', v_reason)));
  return jsonb_build_object('lifted', v_block.id is not null);
end;
$$;

revoke all on function public.admin_lift_email_block(text, text) from public, anon;
grant execute on function public.admin_lift_email_block(text, text) to authenticated, service_role;

-- =============================================================================================
-- 3. Evidence of a deleted account
-- =============================================================================================
-- offender_phone_hash stays for the phone. This holds the rest, for as long as the copy itself.
create table private.moderation_evidence_identities (
  evidence_id uuid not null references private.moderation_evidence (id) on delete cascade,
  kind text not null check (kind in ('email', 'google')),
  identity_hash bytea not null check (octet_length(identity_hash) = 32),
  created_at timestamptz not null default now(),
  primary key (evidence_id, identity_hash)
);
alter table private.moderation_evidence_identities enable row level security;
revoke all on private.moderation_evidence_identities from public, anon, authenticated;

comment on table private.moderation_evidence_identities is
  'Hashed address and Google number of the person reported, kept with moderation_evidence so a ban still works after they delete the account.';

-- As in 20261226150100, plus: the key is also remembered when only an address or a Google number is kept.
create or replace function private.moderation_evidence_key()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.offender_phone_hash is not null
     or exists (select 1 from private.account_identities(new.offender_id) a where a.identity_hash is not null) then
    new.offender_phone_key := private.phone_key_fingerprint();
  end if;
  return new;
end;
$$;

create function private.moderation_evidence_keep_identities()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.moderation_evidence_identities (evidence_id, kind, identity_hash)
  select new.id, a.kind, a.identity_hash from private.account_identities(new.offender_id) a
   where a.kind <> 'phone' and a.identity_hash is not null
  on conflict do nothing;
  return null;
end;
$$;

revoke all on function private.moderation_evidence_keep_identities() from public, anon, authenticated;

create trigger moderation_evidence_keep_identities after insert on private.moderation_evidence
  for each row execute function private.moderation_evidence_keep_identities();

-- As in 20261226150100, for every identity kept with the report's evidence. p_hash (the phone) may be NULL.
-- With ban_linked_accounts it bans every live account that has one of them now. The answer names the
-- strongest outcome: banned, already_banned, skipped_staff, skipped_self, none (or off, unavailable).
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
                and extensions.hmac(convert_to('email:' || private.email_normalised(u.email), 'UTF8'), convert_to(v_key, 'UTF8'), 'sha256') = any (v_hashes)
             union
             select d.user_id from auth.identities d
              where d.provider = 'google'
                and (extensions.hmac(convert_to('google:' || d.provider_id, 'UTF8'), convert_to(v_key, 'UTF8'), 'sha256') = any (v_hashes)
                     or (d.identity_data ->> 'email_verified' = 'true'
                         and extensions.hmac(convert_to('email:' || private.email_normalised(d.identity_data ->> 'email'), 'UTF8'), convert_to(v_key, 'UTF8'), 'sha256') = any (v_hashes))))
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

-- As in 20261226150400; only the condition for a ban from the evidence is wider.
create or replace function public.moderate_report(p_report_id uuid, p_action text, p_note text default null)
returns public.reports
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_report public.reports;
  v_note text := nullif(btrim(p_note), '');
  v_offender uuid;
  v_evidence private.moderation_evidence;
  v_hidden_host uuid;
  v_linked_ban text;
  v_gone boolean := false;
begin
  v_caller := private.require_moderator();
  if p_report_id is null or p_action is null
     or p_action not in ('dismiss', 'warn', 'hide_content', 'suspend', 'ban') then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_report_id and p_action';
  end if;
  if v_note is not null and char_length(v_note) > 1000 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_note must be at most 1000 characters';
  end if;

  select * into v_report from public.reports r where r.id = p_report_id for update;
  if not found then
    raise exception 'report_not_found' using errcode = 'P0002';
  end if;
  if v_report.status <> 'open' then
    raise exception 'invalid_state' using errcode = 'P0001';
  end if;

  v_offender := case v_report.target_type
    when 'user' then v_report.target_id
    when 'message' then (select msg.sender_id from public.messages msg where msg.id = v_report.target_id)
    when 'plan' then (select p.host_id from public.plans p where p.id = v_report.target_id)
  end;
  -- The original (or its author) may be gone: the kept copy says who it was.
  select * into v_evidence from private.moderation_evidence e
   where e.target_type = v_report.target_type and e.target_id = v_report.target_id and e.expires_at > now()
     for update;
  v_offender := coalesce(v_offender, v_evidence.offender_id);

  if p_action = 'hide_content' then
    if v_report.target_type = 'message' then
      update public.messages
         set hidden_at = coalesce(hidden_at, now()), hidden_by = v_caller.id
       where id = v_report.target_id;
      v_gone := not found;
    elsif v_report.target_type = 'plan' then
      update public.plans set status = 'cancelled'
       where id = v_report.target_id and status in ('draft', 'published', 'full')
      returning host_id into v_hidden_host;
      -- Members are told by plans_notify (plan_removed). A plan of the moderator's own is theirs to cancel.
      if v_hidden_host <> v_caller.id and private.moderation_notices_on() then
        perform private.enqueue_notification(v_hidden_host, 'moderation_plan_hidden',
          jsonb_build_object('plan_id', v_report.target_id));
      end if;
      v_gone := not exists (select 1 from public.plans p where p.id = v_report.target_id);
    else
      raise exception 'invalid_input' using errcode = '22023', detail = 'hide_content needs a message or plan';
    end if;
    -- The message or plan is gone, so no trigger tells its author. No plan_id: there is nothing to link to.
    -- Once per copy, and not when it was already taken down while it was there.
    if v_gone and v_evidence.id is not null and v_evidence.content_hidden_at is null then
      update private.moderation_evidence e set content_hidden_at = now() where e.id = v_evidence.id;
      if v_offender <> v_caller.id and private.moderation_notices_on() then
        perform private.enqueue_notification(v_offender,
          case v_report.target_type when 'message' then 'moderation_message_hidden' else 'moderation_plan_hidden' end,
          jsonb_strip_nulls(jsonb_build_object('plan_title', v_evidence.plan_title)));
      end if;
    end if;
  elsif p_action in ('suspend', 'ban') then
    if v_offender is null then
      raise exception 'user_not_found' using errcode = 'P0002';
    end if;
    if p_action = 'ban'
       and (v_evidence.offender_phone_hash is not null
            or exists (select 1 from private.moderation_evidence_identities i where i.evidence_id = v_evidence.id))
       and not exists (select 1 from public.profiles p where p.id = v_offender) then
      -- The account is gone: ban from the kept hashes (same staff rule as apply_user_status).
      if v_evidence.offender_was_staff and v_caller.role <> 'admin' then
        raise exception 'forbidden' using errcode = '42501', detail = 'staff accounts need an admin';
      end if;
      v_linked_ban := private.ban_deleted_account(
        v_caller, v_evidence.offender_phone_hash, p_report_id, v_offender);
    else
      perform private.apply_user_status(v_caller, v_offender,
        (case when p_action = 'ban' then 'banned' else 'suspended' end)::public.account_status);
    end if;
  elsif p_action = 'warn' and v_offender is not null and private.moderation_notices_on() then
    perform private.enqueue_notification(v_offender, 'moderation_warning', '{}'::jsonb);
  end if;

  update public.reports
     set status = (case when p_action = 'dismiss' then 'dismissed' else 'actioned' end)::public.report_status,
         handled_by = v_caller.id,
         handled_at = now(),
         resolution_action = p_action,
         resolution_note = v_note
   where id = p_report_id
  returning * into v_report;

  perform private.write_audit(v_caller.id, 'report.' || p_action, 'report', p_report_id,
    jsonb_strip_nulls(jsonb_build_object(
      'target_type', v_report.target_type, 'target_id', v_report.target_id,
      'offender_id', v_offender, 'note', v_note, 'linked_ban', v_linked_ban)));
  return v_report;
end;
$$;

-- As in 20261226150100; can_ban is also true when only an address or a Google number was kept.
create or replace function public.admin_view_evidence(p_report_ids uuid[])
returns table (
  report_id uuid,
  target_type public.report_target,
  target_id uuid,
  offender_id uuid,
  first_name text,
  message_body text,
  plan_title text,
  plan_description text,
  content_created_at timestamptz,
  plan_starts_at timestamptz,
  captured_at timestamptz,
  expires_at timestamptz,
  account_deleted boolean,
  can_ban boolean,
  reported_at timestamptz,
  changed_since_report boolean,
  profile_bio text,
  plan_area_name text,
  plan_cost_note text,
  plan_cover_path text,
  plan_cover_preset text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
begin
  v_caller := private.require_moderator();
  if p_report_ids is null or cardinality(p_report_ids) not between 1 and 100 then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_report_ids must have 1..100 ids';
  end if;

  perform private.write_audit(v_caller.id, 'evidence.view', 'report', r.id,
      jsonb_build_object('target_type', r.target_type, 'target_id', r.target_id))
    from public.reports r
   where r.id = any (p_report_ids)
     and (exists (select 1 from private.report_snapshots s where s.report_id = r.id and s.expires_at > now())
       or exists (select 1 from private.moderation_evidence e
                   where e.target_type = r.target_type and e.target_id = r.target_id and e.expires_at > now()));

  return query
  select r.id, r.target_type, r.target_id, coalesce(s.offender_id, e.offender_id),
         case when s.report_id is null then e.first_name else s.first_name end,
         e.message_body,
         case when s.report_id is null then e.plan_title else s.plan_title end,
         case when s.report_id is null then e.plan_description else s.plan_description end,
         coalesce(s.content_created_at, e.content_created_at),
         coalesce(s.plan_starts_at, e.plan_starts_at),
         coalesce(e.captured_at, s.captured_at),
         coalesce(e.expires_at, s.expires_at),
         p.id is null or p.deleted_at is not null,
         p.id is not null
           or ((e.offender_phone_hash is not null
                or exists (select 1 from private.moderation_evidence_identities i where i.evidence_id = e.id))
               and private.phone_key_is_current(e.offender_phone_key)),
         s.captured_at,
         s.report_id is not null and case
           when r.target_type = 'plan' and pl.id is not null then
             (pl.title, pl.description, pl.area_name, pl.cost_note, pl.cover_path, pl.cover_preset) is distinct from
             (s.plan_title, s.plan_description, s.plan_area_name, s.plan_cost_note, s.plan_cover_path, s.plan_cover_preset)
           when r.target_type = 'plan' and e.id is not null then
             (e.plan_title, e.plan_description) is distinct from (s.plan_title, s.plan_description)
           when r.target_type = 'user' and p.id is not null and p.deleted_at is null then
             (p.first_name, p.bio) is distinct from (s.first_name, s.profile_bio)
           when r.target_type = 'user' and e.id is not null then
             e.first_name is distinct from s.first_name
           else false end,
         s.profile_bio, s.plan_area_name, s.plan_cost_note, s.plan_cover_path, s.plan_cover_preset
    from public.reports r
    left join private.report_snapshots s on s.report_id = r.id and s.expires_at > now()
    left join private.moderation_evidence e
      on e.target_type = r.target_type and e.target_id = r.target_id and e.expires_at > now()
    left join public.plans pl on r.target_type = 'plan' and pl.id = r.target_id
    left join public.profiles p on p.id = coalesce(s.offender_id, e.offender_id)
   where r.id = any (p_report_ids) and (s.report_id is not null or e.id is not null)
   order by r.created_at desc, r.id;
end;
$$;
