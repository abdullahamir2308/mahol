-- Phase 2.6 R2 (20261226160000): the ban list for accounts without a phone: hashes, bans, suspensions, evidence,
-- lifting. Signing up again is in 320_signup_gate; the real Auth server in packages/db/test/integration/accounts.test.ts.
begin;
select plan(65);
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

delete from private.phone_blocks;
select tests.create_user('ib_admin', 'male', 'admin');
select tests.create_user('ib_mod', 'male', 'moderator');

-- ======================================== access ===============================================
select ok((select relrowsecurity from pg_class where oid = ('private.' || x)::regclass), 'RLS is on: ' || x) from unnest(array['moderation_evidence_identities', 'phone_block_sources']) x; -- x2
select ok(not has_table_privilege(r, 'private.' || t, 'select, insert, update, delete'), r || ' has no access to private.' || t) -- x6
  from unnest(array['anon', 'authenticated']) r, unnest(array['phone_blocks', 'phone_block_sources', 'moderation_evidence_identities']) t;
select is_empty($$ select r || ' ' || p.oid::regprocedure from pg_proc p, unnest(array['anon', 'authenticated']) r
  where p.pronamespace = 'private'::regnamespace and has_function_privilege(r, p.oid, 'execute')
    and p.proname in ('email_normalised', 'keyed_hash', 'identity_hash', 'account_identities', 'block_identity', 'block_account', 'account_batch', 'release_blocks', 'block_phone_hash', 'moderation_evidence_keep_identities', 'ban_deleted_account') $$,
  'no API role can run the helpers');
select ok(not has_function_privilege('anon', 'public.admin_lift_email_block(text, text)', 'execute'), 'admin_lift_email_block: not anon');

-- ======================================== hashes ===============================================
select results_eq($$ select private.email_normalised(x) from unnest(array[
    'Ali.Khan+mahol@GoogleMail.com', ' a.l.i.k.h.a.n@gmail.com ', 'Ali.Khan+x@Outlook.com', 'a@gmail.com.', '+x@gmail.com', 'no-address', 'a@b@c.pk', 'a@localhost', 'a b@c.pk', null]) x $$,
  $$ values ('alikhan@gmail.com'), ('alikhan@gmail.com'), ('ali.khan@outlook.com'), ('a@gmail.com'), (null), (null), (null), (null), (null), (null) $$,
  'email_normalised: Gmail without dots, "+" part and googlemail; Outlook without the "+" part');
select is((select string_agg(private.email_normalised('A.b+x@' || d), ' ' order by n) from unnest(array['hotmail.com', 'live.com', 'icloud.com', 'me.com', 'proton.me', 'protonmail.com', 'pm.me', 'example.pk']) with ordinality u(d, n)),
  'a.b@hotmail.com a.b@live.com a.b@icloud.com a.b@icloud.com a.b@proton.me a.b@proton.me a.b@proton.me a.b+x@example.pk', 'email_normalised: the services that ignore a "+" part, dots kept; others keep it');
select is(private.identity_hash('email', 'Ali.Khan+1@gmail.com'), private.identity_hash('email', 'alikhan@googlemail.com'), 'one hash for all spellings of a Gmail address');
select isnt(private.identity_hash('email', 'x@example.pk'), private.identity_hash('google', 'x@example.pk'), 'kinds can''t collide');
select isnt(private.identity_hash('email', 'x@example.pk'), extensions.digest('email:x@example.pk', 'sha256'), 'keyed: not a plain hash');
select is(private.identity_hash('phone', '923000000091'), private.phone_hash('923000000091'), 'phones hash as before');
select ok(private.identity_hash('email', 'nope') is null and private.identity_hash('google', '') is null and private.identity_hash('other', 'x') is null, 'NULL for anything else');

-- ======================================== ban, reinstate, delete ===============================
select pg_temp.google_user('ib_g', '1001', 'Bilal.B@gmail.com');
update public.profiles set status = 'banned' where id = tests.user_id('ib_g');
select is(pg_temp.blocked('google', '1001') || ' ' || pg_temp.blocked('email', 'bilalb+2@googlemail.com'), 'banned banned', 'ban: Google number and address are listed');
select is((select count(distinct batch_id)::int || ' ' || count(*) from private.phone_block_sources), '1 2', 'ban: both from one source');
select ok(not exists (select 1 from private.phone_blocks b where to_jsonb(b)::text ~* 'bilal|1001"|gmail' or to_jsonb(b)::text like '%' || tests.user_id('ib_g') || '%'),
  'ban: the list holds no address, number or account id');
update public.profiles set status = 'suspended' where id = tests.user_id('ib_g');
select is((select count(*)::int from private.phone_blocks), 0, 'leaving the ban frees all of it');
delete from auth.users where id = tests.user_id('ib_g');
select results_eq($$ select kind, reason, round(extract(epoch from expires_at - now()) / 86400)::int from private.phone_blocks order by kind $$,
  $$ values ('email', 'suspended', 90), ('google', 'suspended', 90) $$, 'suspended and deleted: both for 90 days');

delete from private.phone_blocks;
select pg_temp.google_user('ib_active', '1002', 'good@example.pk');
delete from auth.users where id = tests.user_id('ib_active');
select is((select count(*)::int from private.phone_blocks), 0, 'an ordinary person who deletes the account is not listed');

select pg_temp.email_user('ib_soft', 'soft@example.pk');
update public.profiles set status = 'suspended', deleted_at = now() - interval '10 days' where id = tests.user_id('ib_soft');
update auth.users set email = 'f00f00', deleted_at = now() where id = tests.user_id('ib_soft');
select is((select round(extract(epoch from expires_at - now()) / 86400)::int from private.phone_blocks where phone_hash = private.identity_hash('email', 'soft@example.pk')), 80,
  'Auth''s soft delete lists too, 90 days from the day the person deleted the account');

-- Only what was proved: another person's address must not get blocked.
delete from private.phone_blocks;
select pg_temp.email_user('ib_troll', 'troll@example.pk');
update auth.users set email_change = 'victim@example.pk' where id = tests.user_id('ib_troll');
select pg_temp.link_google(tests.user_id('ib_troll'), '1003', 'victim2@example.pk', false);
update public.profiles set status = 'banned' where id = tests.user_id('ib_troll');
select results_eq($$ select kind from private.phone_blocks order by kind $$, $$ values ('email'), ('google') $$, 'proved identities only: own address and Google number');
select ok(pg_temp.blocked('email', 'victim@example.pk') is null and pg_temp.blocked('email', 'victim2@example.pk') is null, 'a pending or unverified address is not listed');

-- A phone and an address on one account.
select pg_temp.email_user('ib_both', 'both@example.pk');
update auth.users set phone = '923000000091' where id = tests.user_id('ib_both');
update public.profiles set status = 'banned' where id = tests.user_id('ib_both');
select is(pg_temp.blocked('phone', '923000000091') || ' ' || pg_temp.blocked('email', 'both@example.pk'), 'banned banned', 'phone and address are both listed');

-- ======================================== two accounts with one mailbox ========================
-- A (ba.d@gmail.com, Google 9001) is banned. Whatever happens to B (bad@gmail.com, 9002), A's ban stays, whether
-- A still has the account or not. And what B's own ban listed goes when B is unbanned.
create function pg_temp.shared(p_action text, p_a_deleted boolean) returns text language plpgsql as $$
declare a uuid; b uuid; v text;
begin
  delete from private.phone_blocks;
  a := pg_temp.google_user('sh_a', '9001', 'ba.d@gmail.com');
  b := pg_temp.google_user('sh_b', '9002', 'bad@gmail.com');
  update public.profiles set status = 'banned' where id = a;
  if p_a_deleted then delete from auth.users where id = a; end if;
  if p_action = 'reinstate' then update public.profiles set status = 'suspended' where id = b; end if;
  if p_action like 'unban%' then update public.profiles set status = 'banned' where id = b; end if;
  update public.profiles set status = (case when p_action in ('suspend', 'unban to suspended') then 'suspended' else 'active' end)::public.account_status where id = b;
  v := concat_ws(' ', coalesce(pg_temp.blocked('google', '9001'), 'free'), coalesce(pg_temp.blocked('email', 'bad@gmail.com'), 'free'), coalesce(pg_temp.blocked('google', '9002'), 'free'));
  delete from auth.users where id in (a, b);
  return v;
end $$;
select is(pg_temp.shared(x, d), 'banned banned free', 'one mailbox: ' || x || ' B, A ' || case when d then 'deleted' else 'there' end || ': A''s ban stays') -- x8
  from unnest(array['suspend', 'reinstate', 'unban', 'unban to suspended']) x, unnest(array[false, true]) d;

-- The other way round: A is unbanned while B is banned; and a suspension that outlives a ban.
delete from private.phone_blocks;
select pg_temp.google_user('sh_c', '9003', 'c.c@gmail.com'), pg_temp.google_user('sh_d', '9004', 'cc@gmail.com');
update public.profiles set status = 'banned' where id in (tests.user_id('sh_c'), tests.user_id('sh_d'));
update public.profiles set status = 'active' where id = tests.user_id('sh_c');
select is(concat_ws(' ', coalesce(pg_temp.blocked('google', '9003'), 'free'), pg_temp.blocked('email', 'cc@gmail.com'), pg_temp.blocked('google', '9004')), 'free banned banned', 'one mailbox: unbanning the first keeps the second''s ban');
update public.profiles set status = 'suspended' where id = tests.user_id('sh_c');
delete from auth.users where id = tests.user_id('sh_c');
update public.profiles set status = 'active' where id = tests.user_id('sh_d');
select is((select reason || ' ' || round(extract(epoch from expires_at - now()) / 86400) from private.phone_blocks where phone_hash = private.identity_hash('email', 'cc@gmail.com')), 'suspended 90', 'one mailbox: when the ban goes, the other''s 90 days stay');
select is(concat_ws(' ', pg_temp.blocked('google', '9003'), coalesce(pg_temp.blocked('google', '9004'), 'free')), 'suspended free', 'one mailbox: each Google account follows its own');

-- Lifting after a later block on the same address: the banned one's Google account is freed, not the other's.
delete from private.phone_blocks;
select pg_temp.google_user('sh_e', '9005', 'e.e@gmail.com'), pg_temp.google_user('sh_f', '9006', 'ee@gmail.com');
update public.profiles set status = 'banned' where id = tests.user_id('sh_e');
delete from auth.users where id = tests.user_id('sh_e');
update public.profiles set status = 'suspended' where id = tests.user_id('sh_f');
delete from auth.users where id = tests.user_id('sh_f');
select is(concat_ws(' ', pg_temp.blocked('google', '9005'), pg_temp.blocked('email', 'ee@gmail.com'), pg_temp.blocked('google', '9006')), 'banned banned suspended', 'later block: the ban on the address stays a ban');
select tests.authenticate_as('ib_admin');
select is(public.admin_lift_email_block('ee@gmail.com'), '{"lifted": true}', 'later block: lifted');
select tests.clear_authentication();
select is(concat_ws(' ', coalesce(pg_temp.blocked('google', '9005'), 'free'), coalesce(pg_temp.blocked('email', 'ee@gmail.com'), 'free'), pg_temp.blocked('google', '9006')), 'free free suspended', 'later block: the banned Google account is free, the other''s 90 days stay');
delete from private.phone_blocks;
update public.profiles set status = 'active' where id = tests.user_id('ib_both');
update public.profiles set status = 'banned' where id = tests.user_id('ib_both');

-- ======================================== lifting ==============================================
select pg_temp.google_user('ib_lift', '1004', 'lift@example.pk');
update auth.users set phone = '923000000092' where id = tests.user_id('ib_lift');
update public.profiles set status = 'banned' where id = tests.user_id('ib_lift');
delete from auth.users where id = tests.user_id('ib_lift');
select tests.authenticate_as('ib_mod');
select throws_ok($$ select public.admin_lift_email_block('lift@example.pk') $$, '42501', 'forbidden', 'lift: not a moderator');
select tests.authenticate_as('ib_admin');
select throws_ok($$ select public.admin_lift_email_block('nope') $$, '22023', 'invalid_input', 'lift: needs an address');
select throws_ok($$ select public.admin_lift_email_block('lift@example.pk', 'wrote from lift@example.pk') $$, '22023', 'invalid_input', 'lift: no address in the reason');
select throws_ok($$ select public.admin_lift_email_block('lift@example.pk', 'call 0300 1234567') $$, '22023', 'invalid_input', 'lift: no phone in the reason');
select is(public.admin_lift_email_block('LIFT@example.pk', 'appeal accepted'), '{"lifted": true}', 'lift: works');
select is(public.admin_lift_email_block('lift@example.pk'), '{"lifted": false}', 'lift: false when nothing is blocked');
select tests.clear_authentication();
select ok(pg_temp.blocked('email', 'lift@example.pk') is null and pg_temp.blocked('google', '1004') is null, 'lift: the Google account that was listed with it is free too');
select is(pg_temp.blocked('phone', '923000000092'), 'banned', 'lift: the phone stays');
select is(pg_temp.blocked('email', 'both@example.pk'), 'banned', 'lift: other people stay');
select results_eq($$ select metadata from public.audit_log where action = 'email_block.lift' and metadata ->> 'reason' = 'appeal accepted' $$,
  $$ values ('{"lifted": true, "identities": 2, "block_reason": "banned", "reason": "appeal accepted"}'::jsonb) $$, 'lift: audited, without the address');

-- ======================================== a ban from the evidence of a deleted account =========
delete from private.phone_blocks;
select pg_temp.google_user('ib_ev', '1005', 'ev@example.pk');
create temp table ev as select tests.user_id('ib_ev') as old_id, null::uuid as report, null::uuid as new_id;
grant select on ev to authenticated;
with r as (insert into public.reports (target_type, target_id, reason) values ('user', (select old_id from ev), 'harassment') returning id)
update ev set report = (select id from r);
delete from auth.users where id = (select old_id from ev);
select is((select array_agg(i.kind order by i.kind)::text || ' ' || (e.offender_phone_hash is null) || ' ' || (e.offender_phone_key = private.phone_key_fingerprint())
             from private.moderation_evidence e join private.moderation_evidence_identities i on i.evidence_id = e.id
            where e.target_id = (select old_id from ev) group by e.id), '{email,google} true true', 'evidence: address and Google number are kept as hashes, with the key''s fingerprint');
select is((select count(*)::int from private.phone_blocks), 0, 'evidence: deleting an active account lists nothing');
-- The person is back with the same address in another account.
select pg_temp.email_user('ib_ev2', 'EV@example.pk');
update ev set new_id = tests.user_id('ib_ev2');
select tests.authenticate_as('ib_mod');
select is((select can_ban from public.admin_view_evidence(array[(select report from ev)])), true, 'evidence: can_ban without a phone');
select is((public.moderate_report((select report from ev), 'ban', 'note')).status::text, 'actioned', 'evidence: a moderator bans');
select tests.clear_authentication();
select is(pg_temp.blocked('email', 'ev@example.pk') || ' ' || pg_temp.blocked('google', '1005'), 'banned banned', 'evidence: both are listed');
select is((select status::text from public.profiles where id = (select new_id from ev)), 'banned', 'evidence: the live account with the same address is banned');
select results_eq($$ select metadata ->> 'source' from public.audit_log where action = 'user.linked_ban' and target_id = (select new_id from ev) $$, $$ values ('evidence_identity_match') $$, 'evidence: audited');
select is((select metadata ->> 'linked_ban' from public.audit_log where action = 'report.ban' and target_id = (select report from ev)), 'banned', 'evidence: the report''s audit row says so');
update public.profiles set status = 'active' where id = (select new_id from ev);
select is((select count(*)::int from private.phone_blocks), 0, 'evidence: reinstating that account undoes the whole ban');
delete from private.moderation_evidence where target_id = (select old_id from ev);
select is((select count(*)::int from private.moderation_evidence_identities), 0, 'evidence: the hashes go with the copy');

-- ======================================== the key is missing ===================================
select pg_temp.email_user('ib_nokey', 'nokey@example.pk');
delete from private.phone_blocks;
create temp table old_key as select decrypted_secret as k from vault.decrypted_secrets where name = 'phone_hash_key';
delete from vault.secrets where name = 'phone_hash_key';
select lives_ok($$ update public.profiles set status = 'banned' where id = tests.user_id('ib_nokey') $$, 'no key: the ban itself goes through');
select is((select count(*)::int from public.audit_log where action = 'phone_block.failed' and target_id = tests.user_id('ib_nokey')), 1, 'no key: one audit row says that nothing was listed');
do $$ begin perform vault.create_secret((select k from old_key), 'phone_hash_key', 'back'); end $$;
select ok(private.backfill_phone_blocks() >= 1, 'backfill: rebuilds the list');
select is(pg_temp.blocked('email', 'nokey@example.pk'), 'banned', 'backfill: with addresses');

select * from finish();
rollback;
