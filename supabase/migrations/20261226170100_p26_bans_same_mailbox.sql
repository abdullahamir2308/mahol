-- Phase 2.6, R2 part B: bans and shared mailboxes. Forward-only, additive (expand).
--  * A ban blocks the mailbox for new accounts, but an account that is there already stays. The moderator now
--    sees such accounts and can ban them in the same step.
--  * Reinstating someone while the hash key is missing can't free anything. That now leaves an audit row.
set local lock_timeout = '3s';

-- =============================================================================================
-- 1. Other accounts on the same mailbox
-- =============================================================================================
-- Live accounts with the same proven address (Gmail dots, "+" parts and equal domains ignored). Phones and
-- Google numbers are unique, so they can't be shared. The domain is compared first: it is cheap and leaves few.
create function private.accounts_on_same_mailbox(p_user_id uuid)
returns setof uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_keys text[];
  v_domains text[];
begin
  v_keys := array(
    select private.email_normalised(u.email) from auth.users u where u.id = p_user_id and u.email_confirmed_at is not null
    union
    select private.email_normalised(d.identity_data ->> 'email') from auth.identities d
     where d.user_id = p_user_id and d.provider = 'google' and d.identity_data ->> 'email_verified' = 'true');
  v_keys := array_remove(v_keys, null);
  if cardinality(v_keys) = 0 then
    return;
  end if;
  v_domains := array(select distinct x from unnest(v_keys) k, unnest(private.mailbox_domains(split_part(k, '@', 2))) x);
  return query
  select p.id
    from public.profiles p
   where p.deleted_at is null and p.id <> p_user_id
     and p.id in (
       select u.id from auth.users u
        where u.email_confirmed_at is not null and lower(split_part(u.email, '@', 2)) = any (v_domains)
          and private.email_normalised(u.email) = any (v_keys)
       union
       select d.user_id from auth.identities d
        where d.provider = 'google' and d.identity_data ->> 'email_verified' = 'true'
          and lower(split_part(d.identity_data ->> 'email', '@', 2)) = any (v_domains)
          and private.email_normalised(d.identity_data ->> 'email') = any (v_keys));
end;
$$;
revoke all on function private.accounts_on_same_mailbox(uuid) from public, anon, authenticated;

-- Moderators and admins. Same facts as admin_search_users shows them, so the address stays partly hidden.
create function public.admin_linked_accounts(p_user_id uuid)
returns table (
  id uuid,
  first_name text,
  last_initial text,
  role public.user_role,
  status public.account_status,
  created_at timestamptz,
  email_hint text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_moderator();
  if p_user_id is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_user_id';
  end if;
  return query
  select p.id, p.first_name, p.last_initial, p.role, p.status, p.created_at, private.email_hint(lower(nullif(u.email, '')))
    from private.accounts_on_same_mailbox(p_user_id) l
    join public.profiles p on p.id = l
    join auth.users u on u.id = p.id
   order by p.created_at desc, p.id
   limit 50;
end;
$$;

-- Bans one person and the chosen accounts on the same mailbox: all or nothing. With p_report_id the ban is the
-- answer to that report (as moderate_report), which must be about this person. {"banned_linked": integer}.
-- linked_account_gone: a chosen account isn't on this mailbox, or was deleted meanwhile; nobody is banned. Staff rules as for every ban.
create function public.admin_ban_with_linked(
  p_user_id uuid,
  p_linked_ids uuid[],
  p_reason text default null,
  p_report_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller public.profiles;
  v_report public.reports;
  v_linked public.profiles;
  v_count integer := 0;
begin
  v_caller := private.require_moderator();
  if p_user_id is null or p_linked_ids is null or cardinality(p_linked_ids) not between 1 and 50
     or array_position(p_linked_ids, null) is not null or p_user_id = any (p_linked_ids) then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_user_id and p_linked_ids (1..50 other accounts)';
  end if;

  -- Report first, then the profiles by id: the order of moderate_report, so two bans can't deadlock.
  if p_report_id is not null then
    select * into v_report from public.reports r where r.id = p_report_id for update;
    if not found then
      raise exception 'report_not_found' using errcode = 'P0002';
    end if;
    if p_user_id is distinct from (case v_report.target_type
         when 'user' then v_report.target_id
         when 'message' then (select msg.sender_id from public.messages msg where msg.id = v_report.target_id)
         when 'plan' then (select p.host_id from public.plans p where p.id = v_report.target_id) end) then
      raise exception 'invalid_input' using errcode = '22023', detail = 'the report is not about p_user_id';
    end if;
  end if;
  perform 1 from public.profiles p where p.id = p_user_id or p.id = any (p_linked_ids) order by p.id for update;
  if exists (select 1 from unnest(p_linked_ids) x
              where x not in (select l from private.accounts_on_same_mailbox(p_user_id) l)) then
    raise exception 'linked_account_gone' using errcode = 'P0001', detail = 'a chosen account is not on this mailbox (any more); nobody was banned';
  end if;

  if p_report_id is not null then
    perform public.moderate_report(p_report_id, 'ban', p_reason);
  else
    perform public.set_user_status(p_user_id, 'banned', p_reason);
  end if;
  for v_linked in select p.* from public.profiles p where p.id = any (p_linked_ids) and p.status <> 'banned' order by p.id loop
    perform private.apply_user_status(v_caller, v_linked.id, 'banned');
    perform private.write_audit(v_caller.id, 'user.linked_ban', 'user', v_linked.id,
      jsonb_strip_nulls(jsonb_build_object(
        'report_id', p_report_id, 'offender_id', p_user_id, 'from', v_linked.status, 'to', 'banned', 'source', 'same_mailbox')));
    v_count := v_count + 1;
  end loop;
  return jsonb_build_object('banned_linked', v_count);
end;
$$;

revoke all on function public.admin_linked_accounts(uuid) from public, anon;
revoke all on function public.admin_ban_with_linked(uuid, uuid[], text, uuid) from public, anon;
grant execute on function public.admin_linked_accounts(uuid) to authenticated, service_role;
grant execute on function public.admin_ban_with_linked(uuid, uuid[], text, uuid) to authenticated, service_role;

-- =============================================================================================
-- 2. Reinstated without the hash key
-- =============================================================================================
-- The blocks stay, so the person can't join again after deleting the account. Once the key is back: ban and
-- reinstate them again, or lift the block of their number or address.
create function private.note_unreleased_blocks(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.write_audit(
    (select p.id from public.profiles p where p.id = (select auth.uid())),
    'phone_block.release_failed', 'user', p_user_id, jsonb_build_object('cause', 'phone_hash_unavailable'));
  raise warning 'phone_block_release_failed: the blocks of account % were not removed; check the Vault secret phone_hash_key', p_user_id;
end;
$$;
revoke all on function private.note_unreleased_blocks(uuid) from public, anon, authenticated;

-- As in 20261226160000, plus the row above.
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
    if v_batch is null then
      perform private.note_unreleased_blocks(new.id);
      return null;
    end if;
    perform private.release_blocks(
      array(select s.phone_hash from private.phone_block_sources s where s.batch_id = v_batch), array[v_batch]);
  end if;
  return null;
end;
$$;
