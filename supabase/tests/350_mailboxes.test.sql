-- Phase 2.6 R2 part B (20261226170000, 20261226170100): one mailbox under several domains, hashes from before, the
-- e-mail limit below the total, the limit per mailbox, other accounts on the same mailbox, and reinstating
-- without the hash key.
begin;
select plan(66);
update public.app_settings set rate_limits = '{}'::jsonb, public_signup = false, hosts_need_checked_id = false;

-- Accounts as Supabase Auth makes them: user first, then the identity. Nothing here has a phone.
create function pg_temp.email_user(p_key text, p_email text, p_confirmed boolean default true) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated', p_email, case when p_confirmed then now() end,
          jsonb_build_object('test_key', p_key), '{"provider":"email","providers":["email"]}', now(), now());
  insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at)
  values (v, 'email', v::text, jsonb_build_object('sub', v, 'email', p_email, 'email_verified', p_confirmed), now(), now());
  if p_confirmed then
    update public.profiles set first_name = 'Test', last_initial = 'T', gender = 'male', is_18_confirmed = true, birth_year = 1995 where id = v;
  end if;
  return v;
end $$;
create function pg_temp.link_google(p_user uuid, p_sub text, p_email text, p_verified boolean default true) returns void language sql as $$
  insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at)
  values (p_user, 'google', p_sub, jsonb_build_object('sub', p_sub, 'email', p_email, 'email_verified', p_verified), now(), now()) $$;
create function pg_temp.google_user(p_key text, p_sub text, p_email text) returns uuid language plpgsql as $$
declare v uuid := pg_temp.email_user(p_key, p_email);
begin
  delete from auth.identities where user_id = v;
  perform pg_temp.link_google(v, p_sub, p_email);
  return v;
end $$;
-- The hook event for a Google account, and what the caller reads ('ok' or the message).
create function pg_temp.google_event(p_sub text, p_email text, p_verified boolean default true, p_ip text default '203.0.113.9') returns jsonb language sql as $$
  select jsonb_build_object('metadata', jsonb_build_object('ip_address', p_ip),
    'user', jsonb_build_object('email', lower(p_email), 'phone', '', 'identities', '[]'::jsonb,
      'app_metadata', '{"provider":"google","providers":["google"]}'::jsonb,
      'user_metadata', jsonb_build_object('sub', p_sub, 'email', p_email, 'email_verified', p_verified))) $$;
create function pg_temp.email_event(p_email text, p_data jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('metadata', '{"ip_address":"203.0.113.9"}'::jsonb,
    'user', jsonb_build_object('email', p_email, 'phone', '', 'identities', '[]'::jsonb,
      'app_metadata', '{"provider":"email","providers":["email"]}'::jsonb, 'user_metadata', p_data)) $$;
create function pg_temp.ask(p_event jsonb) returns text language plpgsql as $$
declare v jsonb := private.hook_before_user_created(p_event);
begin
  return case when v = '{}'::jsonb then 'ok' else (v -> 'error' ->> 'http_code') || ' ' || (v -> 'error' ->> 'message') end;
end $$;
create function pg_temp.reserve(p_email text, p_ip text default '203.0.113.9') returns text language sql as $$
  select public.reserve_email_signup(p_email, p_ip) ->> 'reason' $$;
create function pg_temp.blocked(p_kind text, p_value text) returns text language sql as $$
  select reason from private.phone_blocks where phone_hash = private.identity_hash(p_kind, p_value) and kind = p_kind $$;

-- A block as 20261226160000 stored it: the hash of exactly this form.
create function pg_temp.old_block(p_form text) returns void language sql as $$
  select private.block_identity('email', private.keyed_hash('email:' || p_form), 'banned', null, null) $$;

delete from private.phone_blocks; delete from private.signup_attempts; delete from private.signup_email_invites;
select tests.create_user('mb_admin', 'male', 'admin');
select tests.create_user('mb_mod', 'male', 'moderator');
select tests.create_user('mb_user', 'female');

-- ======================================== access ===============================================
select is_empty($$ select r || ' ' || p.oid::regprocedure from pg_proc p, unnest(array['anon', 'authenticated']) r
  where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')
    and p.proname in ('mailbox_domains', 'email_forms', 'email_hashes', 'email_blocked', 'signups_per_mailbox_per_day', 'clean_email', 'mailbox_full', 'auth_users_mailbox_limit', 'accounts_on_same_mailbox', 'note_unreleased_blocks') $$,
  'no API role can run the helpers');
select ok(not has_function_privilege('anon', f, 'execute') and has_function_privilege('authenticated', f, 'execute'), f || ': signed-in callers only') -- x2
  from unnest(array['public.admin_linked_accounts(uuid)', 'public.admin_ban_with_linked(uuid, uuid[], text, uuid)']) f;

-- ======================================== one mailbox, several domains =========================
select results_eq($$ select private.email_normalised(x) from unnest(array['A.b+1@me.com', 'a.b@mac.com', 'a.b@icloud.com', 'c+1@pm.me', 'c@protonmail.com', 'c@protonmail.ch', 'c+1@msn.com', 'c@outlook.com', 'c@hotmail.com']) x $$,
  $$ values ('a.b@icloud.com'), ('a.b@icloud.com'), ('a.b@icloud.com'), ('c@proton.me'), ('c@proton.me'), ('c@proton.me'), ('c+1@msn.com'), ('c@outlook.com'), ('c@hotmail.com') $$,
  'Apple''s and Proton''s domains are one mailbox; Microsoft''s stay apart, msn.com keeps its "+" part');
select results_eq($$ select f collate "C" from unnest(private.email_forms('A+1@Mac.com')) f order by 1 $$, $$ select x collate "C" from (values ('a+1@mac.com'), ('a@icloud.com'), ('a@mac.com'), ('a@me.com')) v(x) order by 1 $$, 'every form that may be stored');
select results_eq($$ select private.email_forms(x) from unnest(array['A.b+1@gmail.com', 'x@example.pk', 'nope', null]) x $$, $$ values (array['ab@gmail.com']), (array['x@example.pk']), ('{}'::text[]), ('{}'::text[]) $$, 'one form elsewhere, none for no address');

-- Blocks from before keep working, and now cover the whole mailbox.
select pg_temp.old_block('old@me.com'), pg_temp.old_block('old@pm.me'), pg_temp.old_block('old+tag@mac.com');
update public.app_settings set public_signup = true;
select is((select string_agg(pg_temp.reserve(x), ' ' order by n) from unnest(array['old@me.com', 'Old+9@icloud.com', 'old@mac.com', 'old@protonmail.com', 'old@proton.me', 'old+tag@mac.com']) with ordinality u(x, n)),
  'blocked blocked blocked blocked blocked blocked', 'a block from before: every address of the mailbox');
select is(pg_temp.reserve('other@icloud.com'), 'ok', 'and nobody else''s');
select is(pg_temp.ask(pg_temp.google_event('5001', 'old@icloud.com')), '429 signup_limit', 'a block from before: Google with that address');
select pg_temp.email_user('mb_link', 'link@example.pk');
select throws_ok($$ select pg_temp.link_google(tests.user_id('mb_link'), '5002', 'old@icloud.com') $$, '42501', 'identity_not_accepted', 'a block from before: linking later');
select tests.authenticate_as('mb_admin');
select is(public.admin_lift_email_block('old@icloud.com', 'mix-up'), '{"lifted": true}', 'lifting: by any address of the mailbox');
select tests.clear_authentication();
select is(pg_temp.reserve('old@me.com') || ' ' || pg_temp.reserve('old@pm.me'), 'ok blocked', 'lifting: frees every form of this mailbox only');
select is((select metadata from public.audit_log where action = 'email_block.lift' and actor_id = tests.user_id('mb_admin')), '{"lifted": true, "identities": 1, "block_reason": "banned", "reason": "mix-up"}'::jsonb, 'lifting: one audit row, no address');
select tests.authenticate_as('mb_admin');
select is(public.admin_lift_email_block('nobody@me.com'), '{"lifted": false}', 'lifting: false when nothing was listed');

-- Invites: one per mailbox.
select results_eq($$ select result from public.admin_add_email_invites(array['inv@me.com', 'inv@icloud.com', 'inv+1@mac.com', 'inv@proton.me', 'inv@pm.me']) order by entry $$,
  $$ values ('added'), ('already_invited'), ('already_invited'), ('added'), ('already_invited') $$, 'invites: one for the whole mailbox');
select is((select count(*)::int from public.admin_list_email_invites('inv@mac.com')), 1, 'invites: found by any of its addresses');
select tests.clear_authentication();

-- ======================================== limits ===============================================
select throws_ok($$ update public.app_settings set email_signups_per_hour = signups_per_hour $$, '23514', null, 'the e-mail limit must be lower than the total');
select throws_ok($$ update public.app_settings set signups_per_hour = 40 $$, '23514', null, 'also when the total is lowered');
select lives_ok($$ update public.app_settings set signups_per_hour = 0 $$, 'the total can be 0 at any time: no new accounts');
update public.app_settings set signups_per_hour = 100, signups_per_connection_per_hour = 100;

delete from private.signup_attempts;
-- A code was typed in: Auth makes the account, then confirms it.
create function pg_temp.confirm(p_email text) returns text language plpgsql as $$
declare v uuid := pg_temp.email_user('mc_' || p_email, p_email, false);
begin
  update auth.users set email_confirmed_at = now() where id = v;
  return 'ok';
exception when insufficient_privilege then return sqlerrm;
end $$;
select is((select string_agg(pg_temp.reserve('sana+' || n || '@icloud.com', '198.51.100.' || n), ' ') from generate_series(1, 5) n) || ' ' || pg_temp.reserve('sana@icloud.com') || ' ' || pg_temp.reserve('sana@me.com'),
  'ok ok ok ok ok ok ok', 'per mailbox: codes that others ask for never keep the owner out');
select is(pg_temp.confirm('sana@icloud.com'), 'ok', 'per mailbox: the owner joins');

select is((select string_agg(pg_temp.reserve(x), ' ' order by n) from unnest(array['m.box@gmail.com', 'mbox@gmail.com', 'mbox+1@gmail.com', 'mbox+2@gmail.com']) with ordinality u(x, n)),
  'ok ok ok ok', 'per mailbox: a reservation alone doesn''t count');
select is((select string_agg(pg_temp.confirm(x), ' ' order by n) from unnest(array['m.box@gmail.com', 'mbox@gmail.com', 'mbox+1@gmail.com', 'mbox+2@gmail.com']) with ordinality u(x, n)),
  'ok ok ok mailbox_limit', 'per mailbox: three confirmed accounts a day, also when more were reserved before');
select is((select string_agg(pg_temp.reserve(x), ' ' order by n) from unnest(array['mbox+2@gmail.com', 'mb.ox@googlemail.com', 'mbox@gmail.com']) with ordinality u(x, n)),
  'email_limit email_limit existing_account', 'per mailbox: then the answer of the hourly limit; who joined signs in');
select is(pg_temp.reserve('mbox@outlook.com'), 'ok', 'per mailbox: others are not affected');
delete from auth.users where raw_user_meta_data ->> 'test_key' = 'mc_mbox@gmail.com';
select is(pg_temp.reserve('mbox+3@gmail.com') || ' ' || pg_temp.reserve('mbox@gmail.com'), 'email_limit ok', 'per mailbox: deleting an account frees no place, except for the same address');
update private.signup_attempts set confirmed_at = clock_timestamp() - interval '25 hours' where confirmed_at is not null;
select is(pg_temp.reserve('mbox+4@gmail.com') || ' ' || pg_temp.confirm('mbox+4@gmail.com'), 'ok ok', 'per mailbox: free again after a day');
select is(pg_temp.ask(pg_temp.google_event('5010', 'mbox@gmail.com')), 'ok', 'per mailbox: Google isn''t counted there');
select ok(not exists (select 1 from private.signup_attempts a where to_jsonb(a)::text ~ '@|mbox|sana'), 'per mailbox: nothing readable is stored');
delete from auth.users where raw_user_meta_data ->> 'test_key' like 'mc\_%';

-- ======================================== pasted addresses ======================================
select results_eq($$ select private.clean_email(x) from unnest(array[U&' \202AAli@X.pk\202C ', 'MAILTO:a+1@b.pk?subject=hi', U&'a\200B@b\2060.pk\00A0', U&'\FEFF\2066a@b.pk\2069\200F']) with ordinality u(x, n) order by n $$,
  $$ values ('ali@x.pk'), ('a+1@b.pk'), ('a@b.pk'), ('a@b.pk') $$, 'pasted: invisible characters and mailto: are taken off');
select tests.authenticate_as('mb_admin');
select results_eq($$ select result from public.admin_add_email_invites(array[U&'\202Apaste@x.pk\202C', 'mailto:paste@x.pk', U&'p\0430ste@x.pk', U&'\212Aarim@x.pk', U&'paste@x.p\FF4B', 'mailto:', null]) order by entry $$,
  $$ values ('added'), ('already_invited'), ('invalid'), ('invalid'), ('invalid'), ('invalid'), ('invalid') $$, 'pasted: look-alike letters are invalid, not silently added');
select is((select count(*)::int from public.admin_list_email_invites(U&'mailto:\200Epaste@x.pk')), 1, 'pasted: found the same way');
select tests.clear_authentication();
select is((select email from private.signup_email_invites where email_key = 'paste@x.pk'), 'paste@x.pk', 'pasted: stored clean');
update public.profiles set role = 'user' where role = 'admin';
select throws_ok($$ select private.make_first_admin(U&'n\043Ebody@x.pk') $$, '22023', 'invalid_email', 'first admin: a look-alike letter is named');
select throws_ok($$ select private.make_first_admin('nobody@x.pk') $$, 'P0002', 'user_not_found', 'first admin: a clean address without an account');
select pg_temp.email_user('mb_first', 'first@x.pk');
select is(private.make_first_admin(U&'mailto:\202AFirst@x.pk\202C'), 'done: this account is now an admin', 'first admin: pasted address');
update public.profiles set role = case when id = tests.user_id('mb_admin') then 'admin' else 'user' end::public.user_role where id in (tests.user_id('mb_admin'), tests.user_id('mb_first'));

-- "joined" in the list of invites: any address of the mailbox.
select private.add_email_invite(x) from unnest(array['jo.in@gmail.com', 'wait@gmail.com', 'join@icloud.com', 'join@outlook.com']) x;
select pg_temp.email_user('mb_join1', 'j.oin+x@googlemail.com');
select pg_temp.email_user('mb_join2', 'join@me.com');
select pg_temp.email_user('mb_join3', 'join+a@outlook.com', false);
select tests.authenticate_as('mb_admin');
select results_eq($$ select x, (select l.joined from public.admin_list_email_invites(x) l) from unnest(array['join@gmail.com', 'wait@gmail.com', 'join@icloud.com', 'join@outlook.com']) with ordinality u(x, n) order by n $$,
  $$ values ('join@gmail.com', true), ('wait@gmail.com', false), ('join@icloud.com', true), ('join@outlook.com', false) $$, 'invites: joined with any address of the mailbox, once confirmed');
select is((select count(*)::int from public.admin_list_email_invites() where joined), 2, 'invites: the same on the whole list');
select tests.clear_authentication();

-- ======================================== other accounts on the mailbox ========================
select pg_temp.email_user('mb_bad', 'bad.one@gmail.com');
select pg_temp.email_user('mb_dots', 'badone@gmail.com');
select pg_temp.email_user('mb_plus', 'work@example.pk');
select pg_temp.link_google(tests.user_id('mb_plus'), '6001', 'BadOne+x@googlemail.com');
select pg_temp.email_user('mb_maybe', 'b.adone@gmail.com', false);
select pg_temp.email_user('mb_else', 'badone@outlook.com');
select pg_temp.email_user('mb_gone', 'ba.done@gmail.com');
update public.profiles set deleted_at = now() where id = tests.user_id('mb_gone');
select pg_temp.email_user('mb_staff', 'badon.e@gmail.com');
update public.profiles set role = 'moderator' where id = tests.user_id('mb_staff');

select tests.authenticate_as('mb_user');
select throws_ok($$ select * from public.admin_linked_accounts(tests.user_id('mb_bad')) $$, '42501', 'forbidden', 'linked: not for ordinary users');
select throws_ok($$ select public.admin_ban_with_linked(tests.user_id('mb_bad'), array[tests.user_id('mb_dots')]) $$, '42501', 'forbidden', 'ban: not for ordinary users');
select tests.authenticate_as('mb_mod');
select results_eq($$ select id::text collate "C", email_hint from public.admin_linked_accounts(tests.user_id('mb_bad')) order by 1 $$,
  $$ select tests.user_id(k)::text collate "C", h from (values ('mb_dots', 'b***e@gmail.com'), ('mb_plus', 'w***k@example.pk'), ('mb_staff', 'b***e@gmail.com')) v(k, h) order by 1 $$,
  'linked: live accounts with a proven address of this mailbox, partly hidden; not unconfirmed, deleted or others');
select is_empty($$ select * from public.admin_linked_accounts(tests.user_id('mb_else')) $$, 'linked: none');
select is_empty($$ select * from public.admin_linked_accounts(gen_random_uuid()) $$, 'linked: none for an unknown account');
select throws_ok($$ select * from public.admin_linked_accounts(null) $$, '22023', 'invalid_input', 'linked: an id is needed');
select throws_ok($$ select public.admin_ban_with_linked(tests.user_id('mb_bad'), '{}') $$, '22023', 'invalid_input', 'ban: at least one other account');
select throws_ok($$ select public.admin_ban_with_linked(tests.user_id('mb_bad'), array[tests.user_id('mb_bad')]) $$, '22023', 'invalid_input', 'ban: not the same account');
select throws_ok($$ select public.admin_ban_with_linked(tests.user_id('mb_bad'), array[tests.user_id('mb_dots'), tests.user_id('mb_else')]) $$, 'P0001', 'linked_account_gone', 'ban: only accounts on this mailbox');
select throws_ok($$ select public.admin_ban_with_linked(tests.user_id('mb_bad'), array[tests.user_id('mb_dots'), tests.user_id('mb_gone')]) $$, 'P0001', 'linked_account_gone', 'ban: a chosen account that was deleted meanwhile');
select is((select count(*)::int from public.profiles where status = 'banned' and id in (tests.user_id('mb_bad'), tests.user_id('mb_dots'))), 0, 'ban: then nobody is banned');
select throws_ok($$ select public.admin_ban_with_linked(tests.user_id('mb_bad'), array[tests.user_id('mb_dots'), tests.user_id('mb_staff')]) $$, '42501', 'forbidden', 'ban: a moderator can''t ban staff this way');
select tests.clear_authentication();
select is((select count(*)::int from public.profiles where id in (tests.user_id('mb_bad'), tests.user_id('mb_dots')) and status = 'banned'), 0, 'ban: all or nothing');

select tests.authenticate_as('mb_mod');
select is(public.admin_ban_with_linked(tests.user_id('mb_bad'), array[tests.user_id('mb_dots'), tests.user_id('mb_dots')], 'two accounts'), '{"banned_linked": 1}', 'ban: both, twice named counts once');
select tests.clear_authentication();
select is((select string_agg(status::text, ' ' order by n) from public.profiles p join (values (1, 'mb_bad'), (2, 'mb_dots'), (3, 'mb_plus')) v(n, k) on p.id = tests.user_id(k)), 'banned banned active', 'ban: only the chosen ones');
select results_eq($$ select actor_id, metadata from public.audit_log where action = 'user.linked_ban' and target_id = tests.user_id('mb_dots') $$,
  $$ select tests.user_id('mb_mod'), jsonb_build_object('offender_id', tests.user_id('mb_bad'), 'from', 'active', 'to', 'banned', 'source', 'same_mailbox') $$, 'ban: audited per account, no address');
select tests.authenticate_as('mb_mod');
select lives_ok($$ select public.set_user_status(tests.user_id('mb_dots'), 'active', null) $$, 'ban: undone per account');
select tests.clear_authentication();
select is(pg_temp.blocked('email', 'badone@gmail.com'), 'banned', 'ban: the first one still blocks the mailbox');

-- From a report.
create temp table rp as select null::uuid as r1; grant select on rp to authenticated;
with a as (insert into public.reports (target_type, target_id, reason, reporter_id) values ('user', tests.user_id('mb_plus'), 'spam', tests.user_id('mb_user')) returning id)
update rp set r1 = (select id from a);
select tests.authenticate_as('mb_mod');
select throws_ok($$ select public.admin_ban_with_linked(tests.user_id('mb_dots'), array[tests.user_id('mb_plus')], null, (select r1 from rp)) $$, '22023', 'invalid_input', 'report: must be about this person');
select throws_ok($$ select public.admin_ban_with_linked(tests.user_id('mb_plus'), array[tests.user_id('mb_dots')], null, gen_random_uuid()) $$, 'P0002', 'report_not_found', 'report: must exist');
select is(public.admin_ban_with_linked(tests.user_id('mb_plus'), array[tests.user_id('mb_dots'), tests.user_id('mb_bad')], 'spam', (select r1 from rp)), '{"banned_linked": 1}', 'report: closes it; who is banned already isn''t counted');
select throws_ok($$ select public.admin_ban_with_linked(tests.user_id('mb_plus'), array[tests.user_id('mb_dots')], null, (select r1 from rp)) $$, 'P0001', 'invalid_state', 'report: not twice');
select tests.clear_authentication();
select is((select status || ' ' || resolution_action || ' ' || resolution_note from public.reports where id = (select r1 from rp)), 'actioned ban spam', 'report: handled as a ban');
select tests.authenticate_as('mb_staff');
select throws_ok($$ select public.admin_ban_with_linked(tests.user_id('mb_dots'), array[tests.user_id('mb_staff')]) $$, '42501', 'forbidden', 'ban: nobody bans themselves');
select tests.authenticate_as('mb_admin');
select lives_ok($$ select public.admin_ban_with_linked(tests.user_id('mb_dots'), array[tests.user_id('mb_staff')]) $$, 'ban: an admin may ban staff');
select tests.clear_authentication();

-- ======================================== the key is missing ===================================
create temp table old_key as select decrypted_secret as k from vault.decrypted_secrets where name = 'phone_hash_key';
delete from vault.secrets where name = 'phone_hash_key';
select tests.authenticate_as('mb_mod');
select lives_ok($$ select public.set_user_status(tests.user_id('mb_bad'), 'active', null) $$, 'no key: reinstating goes through');
select tests.clear_authentication();
select results_eq($$ select actor_id, metadata from public.audit_log where action = 'phone_block.release_failed' and target_id = tests.user_id('mb_bad') $$,
  $$ select tests.user_id('mb_mod'), '{"cause": "phone_hash_unavailable"}'::jsonb $$, 'no key: an audit row says that the blocks stayed');
do $$ begin perform vault.create_secret((select k from old_key), 'phone_hash_key', 'back'); end $$;
select is(pg_temp.blocked('email', 'bad.one@gmail.com'), 'banned', 'no key: they did stay');

select * from finish();
rollback;
