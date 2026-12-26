-- Phase 2.6 R8 (20261227100000): the permission to send a code by e-mail, the daily and monthly limit, and what
-- the sign-in page may offer. Parallel calls: packages/db/test/integration/email-codes.test.ts.
begin;
select plan(101);

select tests.create_user('ec_admin', 'male', 'admin');
select tests.create_user('ec_user', 'male');
delete from private.email_send_allowances; delete from private.email_hook_decisions; delete from private.email_send_days;
delete from private.signup_attempts; delete from private.signup_email_invites; delete from private.phone_blocks;
update public.app_settings set public_signup = true, signups_per_hour = 1000, email_signups_per_hour = 999, signups_per_connection_per_hour = 1000;
update private.email_sender set name = 'resend', paused_until = null, pause_reason = null;

-- Somebody with a confirmed address, and one who never confirmed.
create function pg_temp.account(p_email text, p_confirmed boolean default true) returns void language sql as $$
  insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', p_email,
          case when p_confirmed then now() end, '{}', '{"provider":"email","providers":["email"]}', now(), now()) $$;
-- The hash of a permit: 64 times one digit.
create function pg_temp.permit(p_digit text default 'a') returns text language sql immutable as $$ select repeat(p_digit, 64) $$;
create function pg_temp.ask(p_email text, p_locale text default 'en', p_permit text default pg_temp.permit()) returns text language sql as $$
  select public.request_email_code(p_email, '203.0.113.9', p_permit, p_locale) ->> 'reason' $$;
create function pg_temp.hook(p_email text, p_id text, p_action text default 'signup', p_extra jsonb default '{}', p_permit text default pg_temp.permit()) returns jsonb language sql as $$
  select public.consume_email_send_allowance(jsonb_build_object('email', p_email) || p_extra, p_action, p_id, 'resend', p_permit) $$;
-- Supabase Auth asking the sign-up hook about a new address.
create function pg_temp.gate(p_email text) returns text language sql as $$
  select coalesce(private.hook_before_user_created(jsonb_build_object('user', jsonb_build_object('email', p_email, 'app_metadata', '{"provider":"email"}'::jsonb))) #>> '{error,message}', 'ok') $$;
create function pg_temp.sent() returns int language sql as $$
  select coalesce(sum(new_accounts + members), 0)::int from private.email_send_days $$;
create function pg_temp.places() returns int language sql as $$ select count(*)::int from private.signup_attempts $$;
create function pg_temp.set_sent(p_new int, p_members int, p_day date default (now() at time zone 'utc')::date) returns void language sql as $$
  insert into private.email_send_days values (p_day, p_new, p_members)
  on conflict (day) do update set new_accounts = excluded.new_accounts, members = excluded.members $$;
select pg_temp.account('member@gmail.com');
select pg_temp.account('waiting@gmail.com', false);

-- ======================================== access ===============================================
select ok((select relrowsecurity from pg_class where oid = ('private.' || t)::regclass), 'RLS is on: ' || t) -- x4
  from unnest(array['email_send_allowances', 'email_hook_decisions', 'email_send_days', 'email_sender']) t;
select ok(not has_table_privilege(r, 'private.' || t, 'select, insert, update, delete'), r || ' has no access to private.' || t) -- x12
  from unnest(array['anon', 'authenticated', 'service_role']) r, unnest(array['email_send_allowances', 'email_hook_decisions', 'email_send_days', 'email_sender']) t;
select ok(not has_function_privilege(r, f, 'execute'), r || ' cannot call ' || f) -- x6
  from unnest(array['anon', 'authenticated']) r,
       unnest(array['public.request_email_code(text, text, text, text)', 'public.consume_email_send_allowance(jsonb, text, text, text, text)', 'public.return_email_send(text, text)']) f;
select ok(has_function_privilege('service_role', f, 'execute'), 'service_role can call ' || f) -- x3
  from unnest(array['public.request_email_code(text, text, text, text)', 'public.consume_email_send_allowance(jsonb, text, text, text, text)', 'public.return_email_send(text, text)']) f;

-- ======================================== settings =============================================
select results_eq('select email_sends_per_day, email_sends_kept_for_members, email_sends_per_month from public.app_settings',
  $$ values (90, 30, 2900) $$, 'the defaults');
select throws_ok($$ update public.app_settings set email_sends_per_day = -1 $$, '23514', null, 'not negative');
select tests.authenticate_as('ec_user');
select is(tests.rows_affected('update public.app_settings set email_sends_per_day = 5000'), 0, 'an ordinary user cannot change them');
select tests.authenticate_as('ec_admin');
select is(tests.rows_affected('update public.app_settings set email_sends_per_day = 91 where id'), 1, 'an admin can');
select is(tests.rows_affected('update public.app_settings set email_sends_per_day = 90 where id'), 1, 'and back');
select tests.clear_authentication();

-- ======================================== one announced code ===================================
select is(public.request_email_code(' New@Gmail.com ', '203.0.113.9', pg_temp.permit(), 'ur'), '{"allowed": true, "new_account": true, "reason": "ok"}'::jsonb,
  'a new address may ask');
select is(pg_temp.places(), 1, 'it took a sign-up place');
select is(pg_temp.hook('new@gmail.com', 'e1'),
  '{"allowed": true, "reason": "ok", "locale": "ur", "new_account": true, "replayed": false}'::jsonb, 'the hook sends it, in the language of the page');
select is(pg_temp.sent(), 1, 'it counts once');
select is(pg_temp.hook('new@gmail.com', 'e1') -> 'replayed', 'true'::jsonb, 'the same webhook again is a repeat');
select is(pg_temp.hook('other@gmail.com', 'e1') ->> 'reason', 'no_allowance', 'the same webhook for another address is refused');
select is(pg_temp.hook('new@gmail.com', 'e2') ->> 'reason', 'no_allowance', 'one permission, one e-mail');
select is(public.request_email_code('member@gmail.com', '203.0.113.9', pg_temp.permit(), 'en'), '{"allowed": true, "new_account": false, "reason": "existing_account"}'::jsonb,
  'an existing account may ask');
select is(pg_temp.places(), 1, 'and takes no sign-up place');
select is(pg_temp.hook('member@gmail.com', 'e3', 'magiclink') ->> 'reason', 'ok', 'its code is sent');
select is(pg_temp.ask('waiting@gmail.com'), 'ok', 'an address that never confirmed counts as new');
select is(pg_temp.hook('waiting@gmail.com', 'e4') ->> 'reason', 'ok', 'and gets its code');
select is(pg_temp.sent(), 3, 'three sent');
select is((select count(*)::int from private.email_send_allowances), 0, 'nothing left over');

-- ======================================== what nobody announced ================================
select is(pg_temp.hook(e, 'd_' || e || a, a) - 'locale' - 'new_account',
  '{"allowed": false, "reason": "no_allowance", "replayed": false}'::jsonb, a || ' for ' || e || ' is refused') -- x4
  from unnest(array['member@gmail.com', 'nobody@gmail.com']) e, unnest(array['magiclink', 'signup']) a;
select is(pg_temp.ask('member@gmail.com'), 'existing_account', 'while a code is announced for this address');
select is(pg_temp.hook('member@gmail.com', 'k_' || a, a) ->> 'reason', 'no_allowance', 'no other kind of e-mail uses it: ' || a) -- x6
  from unnest(array['recovery', 'invite', 'email_change', 'reauthentication', 'password_changed_notification', '']) a;
select is(pg_temp.hook('member@gmail.com', 'k_new', 'magiclink', '{"new_email": "x@gmail.com"}') ->> 'reason', 'no_allowance', 'nor one with a pending change');
select is(pg_temp.hook('', 'k_none', 'email_change', '{"new_email": "member@gmail.com"}') ->> 'reason', 'no_allowance', 'nor a phone account that adds this address');
select is(pg_temp.hook('member@gmail.com', 'k_ok', 'magiclink') ->> 'reason', 'ok', 'the announced code still goes out');
select is(pg_temp.sent(), 4, 'refused calls never count');
select is(pg_temp.ask('late@gmail.com'), 'ok', 'announced');
update private.email_send_allowances set expires_at = clock_timestamp() - interval '1 second';
select is(pg_temp.hook('late@gmail.com', 'late') ->> 'reason', 'no_allowance', 'a permission ends after a minute');

-- ======================================== the permit: only the request that was announced =======
delete from private.signup_attempts; delete from private.email_send_allowances;
select throws_ok(format($$ select public.request_email_code('x@gmail.com', null, %L) $$, p), '22023', 'invalid_input', 'a permit is needed: ' || coalesce(p, 'null')) -- x3
  from (values (null), ('abc'), (repeat('A', 64))) v(p);
select is(pg_temp.ask('member@gmail.com', 'en', pg_temp.permit('1')), 'existing_account', 'the owner asks');
select is(pg_temp.hook('member@gmail.com', 'p_' || coalesce(left(p, 1), 'none'), 'magiclink', '{}', p) - 'locale' - 'new_account',
  '{"allowed": false, "reason": "no_allowance", "replayed": false}'::jsonb, 'a stranger with permit ' || coalesce(left(p, 3), 'none') || ' gets nothing') -- x3
  from (values (null), ('nonsense'), (pg_temp.permit('2'))) v(p);
select is(pg_temp.hook('member@gmail.com', 'p_owner', 'magiclink', '{}', pg_temp.permit('1')) ->> 'reason', 'ok', 'and the owner''s code still goes out');
select is(pg_temp.gate('fresh@gmail.com'), 'email_refused: no_allowance', 'a new address nobody asked for');
select is(pg_temp.ask('fresh@gmail.com', 'en', pg_temp.permit('1')), 'ok', 'a new person asks');
select is(pg_temp.gate('fresh@gmail.com'), 'ok', 'the sign-up hook lets a stranger''s call pass');
select is(pg_temp.hook('fresh@gmail.com', 'f_stranger', 'signup', '{}', null) ->> 'reason', 'no_allowance', 'the next hook doesn''t, so Auth undoes it');
select is(pg_temp.gate('fresh@gmail.com'), 'ok', 'the owner''s own call isn''t affected');
select is(pg_temp.hook('fresh@gmail.com', 'f_owner', 'signup', '{}', pg_temp.permit('1')) ->> 'reason', 'ok', 'and gets the code');
select is(pg_temp.gate('fresh@gmail.com'), 'email_refused: no_allowance', 'after that the permission to create an account has ended');
delete from private.email_send_days;

-- ======================================== the day (90, of which 30 for members) =================
delete from private.signup_attempts;
select pg_temp.set_sent(59, 0);
select is(pg_temp.ask('n60@gmail.com'), 'ok', 'the 60th new account of the day');
select is(pg_temp.ask('n61@gmail.com'), 'daily_limit', 'not the 61st: an announced code counts already');
select is(pg_temp.places(), 1, 'a full day uses up no sign-up place');
select is(pg_temp.ask('n60@gmail.com'), 'ok', 'asking again for the same address takes no second place');
select is(pg_temp.ask('member@gmail.com'), 'existing_account', 'members can still sign in');
select pg_temp.set_sent(60, 29);
delete from private.email_send_allowances;
select is(pg_temp.ask('member@gmail.com'), 'existing_account', 'the 90th');
select pg_temp.hook('member@gmail.com', 'n90', 'magiclink');
select is(pg_temp.ask('member@gmail.com'), 'daily_limit', 'then nobody');
select pg_temp.set_sent(0, 0);
select pg_temp.set_sent(60, 30, (now() at time zone 'utc')::date - 1);
select is(pg_temp.ask('n62@gmail.com'), 'ok', 'the next UTC day starts at zero');
update public.app_settings set email_sends_per_day = 0;
select is(pg_temp.hook('n62@gmail.com', 'stopped') ->> 'reason', 'daily_limit', '0 stops even an announced code');
select is((public.get_sign_in_options() -> 'email_codes'), 'false'::jsonb, 'and hides the form');
update public.app_settings set email_sends_per_day = 90, email_sends_per_month = 1;
select pg_temp.set_sent(1, 0);
select is(pg_temp.ask('member@gmail.com'), 'monthly_limit', 'the month has a limit too');
update public.app_settings set email_sends_per_month = 2900;

-- ======================================== who may not join ======================================
delete from private.email_send_days; delete from private.email_send_allowances;
update public.app_settings set public_signup = false;
select is(pg_temp.ask('uninvited@gmail.com'), 'signup_closed', 'not invited');
select private.add_email_invite('invited@gmail.com');
select is(pg_temp.ask('invited@gmail.com'), 'ok', 'invited');
select is((select count(*)::int from private.email_send_allowances), 1, 'only the invited one took a place in the day');
select is(pg_temp.ask('not an address'), 'invalid_email', 'nonsense');
insert into private.phone_blocks (phone_hash, kind, reason) values (private.identity_hash('email', 'banned@gmail.com'), 'email', 'banned');
select is(pg_temp.ask('banned@gmail.com'), pg_temp.ask('uninvited@gmail.com'), 'a banned address reads what a stranger reads');
update public.app_settings set public_signup = true;
select is(pg_temp.ask('banned@gmail.com'), 'blocked', 'sign-up open: our server gets the reason (and shows a neutral text)');
update public.app_settings set public_signup = false;

-- ======================================== the sender says no ====================================
select pg_temp.hook('invited@gmail.com', 'r1');
select public.return_email_send('r1', 'not_sent');
select public.return_email_send('r1', 'not_sent');
select is(pg_temp.sent(), 0, 'a message that wasn''t taken gives its place back, once');
select pg_temp.ask('member@gmail.com');
select pg_temp.hook('member@gmail.com', 'r2', 'magiclink');
select public.return_email_send('r2', 'daily_limit');
select is(pg_temp.ask('member@gmail.com'), 'daily_limit', 'after "daily limit" nobody is asked for until the next UTC day');
select ok((select paused_until = (date_trunc('day', now() at time zone 'utc') + interval '1 day') at time zone 'utc' from private.email_sender),
  'which is when the break ends');
update private.email_sender set paused_until = now() - interval '1 second';
select is(pg_temp.ask('member@gmail.com'), 'existing_account', 'then it goes on');

-- ======================================== what the page offers ==================================
set local role anon;
select is(public.get_sign_in_options(), '{"invite_only": true, "email_codes": true}'::jsonb, 'anyone may ask, and gets two answers');
reset role;
select public.consume_email_send_allowance('{"email": "x@mahol.invalid"}', 'magiclink', 's1', 'disabled', null);
select is(public.get_sign_in_options() -> 'email_codes', 'false'::jsonb, 'no real sender: not offered');
select is(pg_temp.ask('member@gmail.com'), 'not_configured', 'and not asked for');
update private.email_sender set name = null;
select is(public.get_sign_in_options() -> 'email_codes', 'false'::jsonb, 'the hook never ran here: not offered');

select * from finish();
rollback;
