-- Phase 2.5 G1 part B (20261226110100): "ban" on a deleted account also bans the live account that uses
-- the same number now (app_settings.ban_linked_accounts). The whole path through the real Auth server is
-- in packages/db/test/integration/linked-ban.test.ts.
begin;
select plan(37);
update public.app_settings set rate_limits = '{}'::jsonb;
delete from auth.users where phone in ('923000000091', '923000000092', '923000000093');
delete from private.phone_blocks;

select tests.create_user('lb_mod', 'male', 'moderator');
select tests.create_user('lb_admin', 'male', 'admin');
select tests.create_user('lb_user', 'male');

-- A person with this number is reported and deletes their account. Someone joins with the same number
-- as p_new_role (null: nobody does). Returns the report.
create temp table cases (key text primary key, report uuid, old_id uuid, new_id uuid);
grant select on cases to authenticated;
create function pg_temp.make_case(p_key text, p_phone text, p_new_role public.user_role) returns void language plpgsql as $$
declare v_old uuid; v_new uuid; v_report uuid;
begin
  delete from private.phone_blocks;
  delete from auth.users where phone = p_phone;
  v_old := tests.create_user(p_key || '_old', 'male');
  update auth.users set phone = p_phone where id = v_old;
  insert into public.reports (target_type, target_id, reason) values ('user', v_old, 'harassment') returning id into v_report;
  delete from auth.users where id = v_old;
  if p_new_role is not null then
    v_new := tests.create_user(p_key || '_new', 'male', p_new_role);
    update auth.users set phone = p_phone where id = v_new;
  end if;
  insert into cases values (p_key, v_report, v_old, v_new);
end $$;
create function pg_temp.ban(p_key text, p_as text default 'lb_mod') returns text language plpgsql as $$
declare v text;
begin
  perform tests.authenticate_as(p_as);
  v := (public.moderate_report((select report from cases where key = p_key), 'ban', 'note')).status;
  perform tests.clear_authentication();
  return v;
end $$;
create function pg_temp.status(p_key text) returns text language sql as $$
  select status::text from public.profiles where id = (select new_id from cases where key = p_key) $$;
create function pg_temp.outcome(p_key text) returns text language sql as $$
  select metadata ->> 'linked_ban' from public.audit_log where action = 'report.ban' and target_id = (select report from cases where key = p_key) $$;
create function pg_temp.linked_rows(p_key text) returns int language sql as $$
  select count(*)::int from public.audit_log where action = 'user.linked_ban' and target_id = (select new_id from cases where key = p_key) $$;
create function pg_temp.blocked(p_phone text) returns boolean language sql as $$
  select exists (select 1 from private.phone_blocks where phone_hash = private.phone_hash(p_phone) and reason = 'banned') $$;

-- ======================================== access and the setting ===============================
select ok(not has_function_privilege(r, 'private.ban_deleted_account(public.profiles, bytea, uuid, uuid)', 'execute'), r || ' can''t call the helper')
  from unnest(array['anon', 'authenticated']) r;
select ok((select prosecdef and 'search_path=""' = any (proconfig) from pg_proc where proname = 'ban_deleted_account'), 'definer with an empty search_path');
select is((select ban_linked_accounts from public.app_settings), true, 'the setting is on by default');
select tests.authenticate_as_anon();
select throws_ok($$ update public.app_settings set ban_linked_accounts = false $$, '42501', null, 'setting: not anon');
select tests.authenticate_as('lb_user');
select is(tests.rows_affected('update public.app_settings set ban_linked_accounts = false'), 0, 'setting: not an ordinary user');
select tests.authenticate_as('lb_mod');
select is(tests.rows_affected('update public.app_settings set ban_linked_accounts = false'), 0, 'setting: not a moderator');
select tests.clear_authentication();
select is((select ban_linked_accounts from public.app_settings), true, 'the setting is unchanged');

-- ======================================== on ===================================================
select pg_temp.make_case('lb1', '923000000091', 'user');
select is(pg_temp.status('lb1'), 'active', 'on: the person has joined again');
select is(pg_temp.ban('lb1'), 'actioned', 'on: a moderator bans the deleted account');
select is(pg_temp.status('lb1'), 'banned', 'on: the new account is banned');
select ok(pg_temp.blocked('923000000091'), 'on: the number is blocked');
select is(pg_temp.outcome('lb1'), 'banned', 'on: the report''s audit row says so');
select results_eq($$ select actor_id, target_type, metadata from public.audit_log where action = 'user.linked_ban' and target_id = (select new_id from cases where key = 'lb1') $$,
  $$ select tests.user_id('lb_mod'), 'user'::text, jsonb_build_object('report_id', report, 'offender_id', old_id,
       'from', 'active', 'to', 'banned', 'source', 'evidence_phone_match') from cases where key = 'lb1' $$,
  'on: a separate audit row with who, the report, both accounts and the source, and nothing else');
select is(pg_temp.linked_rows('lb1'), 1, 'on: its target is the new account');
select ok(not exists (select 1 from public.audit_log where metadata::text ~ '30000000'
                         or metadata::text ilike '%' || encode(private.phone_hash('923000000091'), 'hex') || '%'),
  'no audit row holds the phone or its hash');
select tests.authenticate_as('lb1_new');
select is(public.get_my_account_status() ->> 'status', 'banned', 'on: the person sees the same status as after any ban');
select throws_ok($$ select public.complete_onboarding(null, null, null, null, null, null, null) $$, '42501', 'account_inactive', 'on: and can''t act');

-- Undo.
select tests.authenticate_as('lb_admin');
select lives_ok($$ select public.set_user_status((select new_id from cases where key = 'lb1'), 'active', 'reassigned number') $$, 'undo: an admin reinstates');
select tests.clear_authentication();
select is(pg_temp.status('lb1'), 'active', 'undo: the account is active');
select ok(not pg_temp.blocked('923000000091'), 'undo: the number is free again');
select is(private.hook_before_user_created('{"user":{"phone":"923000000091"}}') -> 'error', null, 'undo: and could sign up');

-- ======================================== skipped ==============================================
select pg_temp.make_case('lb2', '923000000092', 'moderator');
select is(pg_temp.ban('lb2', 'lb_admin'), 'actioned', 'staff: the ban goes through, even by an admin');
select is(pg_temp.status('lb2') || ' ' || pg_temp.outcome('lb2') || ' ' || pg_temp.linked_rows('lb2') || ' ' || pg_temp.blocked('923000000092'),
  'active skipped_staff 0 true', 'staff (moderator): not banned, the audit says skipped, the number is blocked');
select pg_temp.make_case('lb3', '923000000092', 'admin');
select pg_temp.ban('lb3');
select is(pg_temp.status('lb3') || ' ' || pg_temp.outcome('lb3') || ' ' || pg_temp.linked_rows('lb3') || ' ' || pg_temp.blocked('923000000092'),
  'active skipped_staff 0 true', 'staff (admin): the same');
select pg_temp.make_case('lb4', '923000000092', 'moderator');
select is(pg_temp.ban('lb4', 'lb4_new'), 'actioned', 'self: the acting moderator has the number');
select is(pg_temp.status('lb4') || ' ' || pg_temp.outcome('lb4') || ' ' || pg_temp.linked_rows('lb4') || ' ' || pg_temp.blocked('923000000092'),
  'active skipped_self 0 true', 'self: not banned, the audit says skipped, the number is blocked');
select pg_temp.make_case('lb5', '923000000093', null);
select is(pg_temp.ban('lb5') || ' ' || pg_temp.outcome('lb5') || ' ' || pg_temp.blocked('923000000093'), 'actioned none true',
  'no live account: only the number is blocked');
select pg_temp.make_case('lb6', '923000000093', 'user');
update public.profiles set status = 'banned' where id = (select new_id from cases where key = 'lb6');
select pg_temp.ban('lb6');
select is(pg_temp.status('lb6') || ' ' || pg_temp.outcome('lb6') || ' ' || pg_temp.linked_rows('lb6'), 'banned already_banned 0',
  'already banned: nothing more happens');
select pg_temp.make_case('lb7', '923000000093', 'user');
update public.profiles set status = 'suspended' where id = (select new_id from cases where key = 'lb7');
select pg_temp.ban('lb7');
select is(pg_temp.status('lb7') || ' ' || pg_temp.outcome('lb7'), 'banned banned', 'a suspended linked account becomes banned');
select pg_temp.make_case('lb8', '923000000093', 'user');
update public.profiles set deleted_at = now() where id = (select new_id from cases where key = 'lb8');
select pg_temp.ban('lb8');
select is(pg_temp.status('lb8') || ' ' || pg_temp.outcome('lb8') || ' ' || pg_temp.blocked('923000000093'), 'active none true',
  'an account being deleted is not a live account');

-- ======================================== off ==================================================
select tests.authenticate_as('lb_admin');
select is(tests.rows_affected('update public.app_settings set ban_linked_accounts = false where id'), 1, 'setting: an admin switches it off through the API');
select tests.clear_authentication();
select is((select count(*)::int from public.audit_log where target_type = 'app_settings' and actor_id = tests.user_id('lb_admin')), 1, 'setting: the change is audited');
select pg_temp.make_case('lb9', '923000000091', 'user');
select is(pg_temp.ban('lb9'), 'actioned', 'off: the ban goes through');
select is(pg_temp.status('lb9'), 'active', 'off: the new account is left alone');
select ok(pg_temp.blocked('923000000091'), 'off: the number is blocked');
select is(pg_temp.outcome('lb9') || ' ' || pg_temp.linked_rows('lb9'), 'off 0', 'off: the audit says so');

select * from finish();
rollback;
