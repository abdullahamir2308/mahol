-- Phase 2 follow-ups (W2.1b). Forward-only, additive (expand).
--
--  1. Account deletion: auth.admin.deleteUser (GoTrue, role supabase_auth_admin) deletes from
--     auth.users; the cascade deletes the profile and its rows. AFTER triggers queued by a
--     cascade fire as the role of the outer statement (supabase_auth_admin), and
--     private.audit_api_write() called private.is_api_role(), which that role may not execute:
--     "permission denied for function is_api_role". The trigger now tests current_user inline,
--     so it calls nothing for non-API roles. No grants change (anon/authenticated/auth admin).
--  2. profiles.hide_from_men may only be true for women: CHECK added NOT VALID here (existing
--     rows are cleaned first) and validated in 20261221100100.
--  3. public.list_my_blocks(): the caller's own blocks with a display name and a photo that
--     follow the public_profiles rules.

-- =============================================================================================
-- 1. audit_api_write without the private helper call
-- =============================================================================================
-- Invoker on purpose (same as before): current_user must be the API role. Same signature, so the
-- existing grants stay as they are.
create or replace function private.audit_api_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Inline equivalent of private.is_api_role(): this trigger also fires as roles that hold no
  -- EXECUTE on private helpers (supabase_auth_admin, on the auth.users delete cascade).
  if current_user in ('anon', 'authenticated') then
    perform private.audit_admin_row(
      tg_table_name, tg_op,
      case when tg_op <> 'INSERT' then to_jsonb(old) end,
      case when tg_op <> 'DELETE' then to_jsonb(new) end);
  end if;
  return null;
end;
$$;

-- =============================================================================================
-- 2. hide_from_men only for women
-- =============================================================================================
-- Rows written before the rule (the web action already refused it) are cleared so the constraint
-- validates. Runs as the migration role: guard and audit triggers treat it as a system write.
update public.profiles
   set hide_from_men = false
 where hide_from_men and gender is distinct from 'female';

-- Unknown gender (before onboarding) counts as not female.
alter table public.profiles
  add constraint profiles_hide_from_men_women_only
  check (not hide_from_men or gender is not distinct from 'female') not valid;

-- =============================================================================================
-- 3. list_my_blocks
-- =============================================================================================
create function public.list_my_blocks()
returns table (
  blocked_id uuid,
  display_name text,
  avatar_path text,
  blocked_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_uid uuid := (select auth.uid());
  v_gender public.gender;
  v_is_admin boolean;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  -- Same gate as the blocks select policy: inactive callers get nothing.
  if not private.is_active_caller() then
    return;
  end if;
  v_gender := private.current_profile_gender();
  v_is_admin := private.is_admin();

  -- Only rows where the caller is the blocker (the blocked person never learns of the block).
  -- Name and photo follow public_profiles: nothing for a banned, suspended, deleted or not yet
  -- onboarded profile, or for a hide_from_men profile when the caller isn't a woman; the row
  -- itself is still returned so the caller can unblock.
  return query
  select b.blocked_id,
         case when v.shown then p.first_name || ' ' || p.last_initial || '.' end,
         case
           when not v.shown then null
           when v_is_admin then p.avatar_path
           when p.photo_visibility = 'everyone' then p.avatar_path
           when p.photo_visibility = 'women' and v_gender = 'female' then p.avatar_path
           when p.photo_visibility = 'members' and private.shares_approved_plan(p.id, v_uid) then p.avatar_path
         end,
         b.created_at
  from public.blocks b
  join public.profiles p on p.id = b.blocked_id
  cross join lateral (
    select (p.status = 'active' and p.deleted_at is null and p.first_name is not null
            and p.last_initial is not null and p.is_18_confirmed
            and (v_is_admin or not p.hide_from_men or v_gender = 'female')) as shown
  ) v
  where b.blocker_id = v_uid
  order by b.created_at desc, b.blocked_id
  limit 500;
end;
$$;

revoke all on function public.list_my_blocks() from public, anon;
grant execute on function public.list_my_blocks() to authenticated, service_role;

comment on function public.list_my_blocks() is
  'The caller''s own blocks, newest first (max 500): blocked_id, display_name (first name + last initial, null when hidden by privacy rules), avatar_path (photo_visibility rules), blocked_at.';
