-- Plan chat (20261219100400_p2_chat): members-only read/write, the 14-day window, hidden and
-- blocked messages, moderators' review access, spoofing, the 10/min limit, the keyword filter,
-- system messages and chat notifications.
begin;
select plan(52);
-- The seed raises the abuse limits for e2e; tests use the production defaults.
update public.app_settings set rate_limits = '{}'::jsonb;

select tests.create_user('ch_host', 'female');
select tests.create_user('ch_a', 'female');
select tests.create_user('ch_b', 'female');
select tests.create_user('ch_req', 'female');
select tests.create_user('ch_out', 'female');
select tests.create_user('ch_male', 'male');
select tests.create_user('ch_mod', 'male', 'moderator');
select tests.create_user('ch_susp', 'female');

select tests.create_plan('CH women', 'ch_host', 'women_only');
select tests.add_member('CH women', 'ch_a', 'approved');
select tests.add_member('CH women', 'ch_b', 'approved');
select tests.add_member('CH women', 'ch_req', 'requested');
select tests.add_member('CH women', 'ch_susp', 'approved');
-- A stale approved row for a man (e.g. after an admin corrected someone's gender).
insert into public.plan_members (plan_id, user_id, role, status)
values (tests.plan_id('CH women'), tests.user_id('ch_male'), 'member', 'approved');
update public.profiles set status = 'suspended' where id = tests.user_id('ch_susp');

select tests.create_plan('CH old', 'ch_host', 'family', p_starts_at => now() - interval '20 days');
select tests.add_member('CH old', 'ch_a', 'approved');
select tests.create_plan('CH draft', 'ch_host', 'family', p_status => 'draft');
select tests.create_plan('CH cancelled', 'ch_host', 'family', p_status => 'cancelled');
select tests.add_member('CH cancelled', 'ch_a', 'approved');

-- The seed may already have some of these terms.
delete from public.moderation_terms;
insert into public.moderation_terms (term) values ('hookup'), ('sugar daddy'), ('رشتہ');

-- ======================================== system messages ======================================
select is((select count(*)::int from public.messages
            where plan_id = tests.plan_id('CH women') and kind = 'system' and body = 'member_joined'), 4,
  'system: member_joined is posted for each approved member');

-- ======================================== members read and write ===============================
select tests.authenticate_as('ch_a');
select lives_ok(format($$ insert into public.messages (plan_id, body) values (%L, '  Hello all  ') $$, tests.plan_id('CH women')),
  'chat: an approved member can post');
select is((select (sender_id, kind::text, body) from public.messages where kind = 'user'),
  (tests.user_id('ch_a'), 'user'::text, 'Hello all'::text), 'chat: sender, kind and trimmed body are set by the database');
select lives_ok(format($$ insert into public.messages (id, plan_id, body) values ('11111111-1111-4111-8111-111111111111', %L, 'Retry-safe') $$,
  tests.plan_id('CH women')), 'chat: clients may supply the message id');
select throws_ok(format($$ insert into public.messages (id, plan_id, body) values ('11111111-1111-4111-8111-111111111111', %L, 'Retry-safe') $$,
  tests.plan_id('CH women')), '23505', null, 'chat: a resend with the same id is a duplicate (idempotent)');
select lives_ok(format($$ insert into public.messages (plan_id, sender_id, kind, body, hidden_at) values (%L, %L, 'system', 'spoof', now()) $$,
  tests.plan_id('CH women'), tests.user_id('ch_b')), 'chat: spoofed sender/kind/hidden_at are overwritten ...');
select is((select (sender_id, kind::text, hidden_at) from public.messages where body = 'spoof'),
  (tests.user_id('ch_a'), 'user'::text, null::timestamptz), '... with the real sender, kind user, not hidden');
select throws_ok(format($$ insert into public.messages (plan_id, body) values (%L, '   ') $$, tests.plan_id('CH women')),
  '23514', null, 'chat: empty messages refused');
select throws_ok(format($$ insert into public.messages (plan_id, body) values (%L, %L) $$, tests.plan_id('CH women'), repeat('x', 2001)),
  '23514', null, 'chat: at most 2,000 characters');
select throws_ok($$ update public.messages set body = 'edited' $$, '42501', null, 'chat: messages cannot be edited');
select throws_ok($$ delete from public.messages $$, '42501', null, 'chat: messages cannot be deleted');
select tests.authenticate_as('ch_host');
select ok((select count(*) >= 3 from public.messages where plan_id = tests.plan_id('CH women') and kind = 'user'),
  'chat: the host reads the chat');
select lives_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'Host here') $$, tests.plan_id('CH women')),
  'chat: the host can post');

-- ======================================== who cannot ===========================================
select tests.authenticate_as('ch_req');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('CH women')), 0,
  'chat: a requested (not approved) member reads nothing');
select throws_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'let me in') $$, tests.plan_id('CH women')),
  '42501', null, 'chat: a requested member cannot post');
select tests.authenticate_as('ch_out');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('CH women')), 0, 'chat: outsiders read nothing');
select throws_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'hi') $$, tests.plan_id('CH women')),
  '42501', null, 'chat: outsiders cannot post');
select tests.authenticate_as('ch_male');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('CH women')), 0,
  'chat audience: a man with a stale approved row never reads a women_only chat');
select throws_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'hi') $$, tests.plan_id('CH women')),
  '42501', null, 'chat audience: ... nor posts to it');
select tests.authenticate_as('ch_susp');
select is((select count(*)::int from public.messages), 0, 'chat: suspended members read nothing');
select tests.authenticate_as_anon();
select throws_ok($$ select count(*) from public.messages $$, '42501', null, 'chat: anon has no access');

-- ======================================== window and status ====================================
select tests.clear_authentication();
insert into public.messages (plan_id, sender_id, body) values (tests.plan_id('CH old'), tests.user_id('ch_a'), 'from the day');
select tests.authenticate_as('ch_a');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('CH old')), 0,
  'chat window: closed 14 days after the plan ends (read)');
select throws_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'late') $$, tests.plan_id('CH old')),
  '42501', null, 'chat window: closed (write)');
select throws_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'x') $$, tests.plan_id('CH cancelled')),
  '42501', null, 'chat: no posting in a cancelled plan');
select tests.authenticate_as('ch_host');
select throws_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'x') $$, tests.plan_id('CH draft')),
  '42501', null, 'chat: no chat on a draft');

-- ======================================== hidden, blocked, moderators ==========================
select tests.clear_authentication();
update public.messages set hidden_at = now() where body = 'Host here';
insert into public.blocks (blocker_id, blocked_id) values (tests.user_id('ch_b'), tests.user_id('ch_a'));
select tests.authenticate_as('ch_b');
select is((select count(*)::int from public.messages where body = 'Host here'), 0, 'chat: hidden messages are invisible to members');
select is((select count(*)::int from public.messages where sender_id = tests.user_id('ch_a')), 0,
  'chat blocks: messages from someone you blocked are invisible');
select is((select count(*)::int from public.messages where metadata ->> 'user_id' = tests.user_id('ch_a')::text), 0,
  'chat blocks: system messages about them too');
select tests.authenticate_as('ch_a');
select is((select count(*)::int from public.messages where sender_id = tests.user_id('ch_b')
                                                     or metadata ->> 'user_id' = tests.user_id('ch_b')::text), 0,
  'chat blocks: symmetric (the blocked person doesn''t see the blocker either)');
select tests.authenticate_as('ch_mod');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('CH women')), 0,
  'moderators: no access to chats with nothing under review');

-- ======================================== keyword filter =======================================
select tests.authenticate_as('ch_b');
select lives_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'Anyone want a HOOKUP later?') $$,
  tests.plan_id('CH women')), 'keyword filter: matching messages are still accepted');
select is((select flag_reason from public.messages where body like 'Anyone want%'), 'keyword:hookup',
  'keyword filter: ... and flagged (case-insensitive)');
select lives_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'my sugar   daddy? no: sugar daddy!') $$,
  tests.plan_id('CH women')), 'keyword filter: phrases');
select is((select flag_reason from public.messages where body like 'my sugar%'), 'keyword:sugar daddy', 'keyword filter: phrase matched');
select lives_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'The hookups class is at 5') $$,
  tests.plan_id('CH women')), 'keyword filter: whole words only ...');
select is((select flag_reason from public.messages where body like 'The hookups%'), null, '... so "hookups" is not flagged');
select lives_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'کیا یہ رشتہ کے لیے ہے') $$,
  tests.plan_id('CH women')), 'keyword filter: Urdu text');
select is((select flag_reason from public.messages where body like 'کیا%'), 'keyword:رشتہ', 'keyword filter: Urdu term matched');
select tests.clear_authentication();
select is((select count(*)::int from public.reports where reason = 'keyword_filter' and reporter_id is null and status = 'open'), 3,
  'keyword filter: each flagged message opens a review report');
update public.moderation_terms set is_active = false where term = 'hookup';
select tests.authenticate_as('ch_b');
select lives_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'hookup again') $$, tests.plan_id('CH women')),
  'keyword filter: inactive terms ...');
select is((select flag_reason from public.messages where body = 'hookup again'), null, '... are ignored');
select tests.authenticate_as('ch_mod');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('CH women')), 3,
  'moderators: read only flagged or reported messages');
select tests.authenticate_as('ch_a');
select throws_ok($$ select public.hide_message((select id from public.messages where body = 'Hello all'), true) $$,
  '42501', 'forbidden', 'hide_message: members cannot hide');
select tests.authenticate_as('ch_mod');
select lives_ok($$ select public.hide_message((select id from public.messages where body like 'Anyone want%'), true, 'solicitation') $$,
  'hide_message: moderators hide a flagged message');
select is((select count(*)::int from public.messages where body like 'Anyone want%' and hidden_at is not null), 1,
  'hide_message: the moderator still sees it (hidden)');
select tests.authenticate_as('ch_host');
select is((select count(*)::int from public.messages where body like 'Anyone want%'), 0, 'hide_message: members no longer see it');
select tests.clear_authentication();
select is((select count(*)::int from public.audit_log where action = 'message.hide' and actor_id = tests.user_id('ch_mod')), 1,
  'hide_message: audited');

-- ======================================== rate limit and notifications =========================
select tests.authenticate_as('ch_host');
select lives_ok(format($$ insert into public.messages (plan_id, body) select %L, 'msg ' || n from generate_series(1, 9) n $$,
  tests.plan_id('CH women')), 'rate limit: up to 10 messages a minute (1 + 9)');
select throws_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'one too many') $$, tests.plan_id('CH women')),
  'PT429', 'rate_limited', 'rate limit: the 11th message in a minute is refused');
select tests.clear_authentication();
select is((select count(*)::int from public.notifications
            where type = 'chat_message' and payload ->> 'plan_id' = tests.plan_id('CH women')::text
              and user_id = tests.user_id('ch_b')), 1,
  'notifications: chat_message at most once per plan per 10 minutes');
select is((select count(*)::int from public.notifications where type = 'chat_message' and user_id = tests.user_id('ch_male')), 0,
  'notifications: never to a man for a women_only chat');
select is((select count(*)::int from public.notifications where type = 'chat_message' and user_id = tests.user_id('ch_req')), 0,
  'notifications: never to a requested member');

select * from finish();
rollback;
