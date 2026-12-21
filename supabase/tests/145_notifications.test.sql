-- Notifications and push subscriptions (Wave 1 contract): RLS allow/deny, the enqueue rules
-- (audience, blocks, inactive users, throttles, once-per-plan), pg_net dispatch through Vault
-- (no-op without it) and the retry / dead-letter sweep (time-shifted).
begin;
select plan(64);
-- The seed raises the abuse limits for e2e; tests use the production defaults.
update public.app_settings set rate_limits = '{}'::jsonb;

-- Isolation from the clock: the seed's plans start at fixed local hours, so whether pg_cron's
-- reminder job (every 5 min) has queued reminders for them depends on the time of day, and the
-- jobs can commit new rows mid-run. The table is locked for this transaction (the jobs wait, then
-- run after the rollback) and emptied (rolled back), so every assertion below sees only rows this
-- file creates. Times are relative to now(), which is fixed for the whole transaction.
lock table public.notifications in exclusive mode;
delete from public.notifications;
-- The seed's local Vault values are removed for this run (rolled back); queue rows are counted
-- from a snapshot because the seed and pg_cron may already have queued requests.
delete from vault.secrets where name in ('notify_url', 'notify_secret');
create temp table q0 on commit drop as select coalesce(max(id), 0) as m from net.http_request_queue;
grant select on q0 to public;

select tests.create_user('nt_host_f', 'female');
select tests.create_user('nt_f', 'female');
select tests.create_user('nt_m', 'male');
select tests.create_user('nt_susp', 'female');
select tests.create_user('nt_other', 'male');

select tests.create_plan('NT women', 'nt_host_f', 'women_only');
select tests.create_plan('NT family', 'nt_host_f', 'family');
update public.profiles set status = 'suspended' where id = tests.user_id('nt_susp');

-- Rows owned by nt_f and nt_m (as the owner role; real rows come from enqueue_notification).
insert into public.notifications (user_id, type, payload)
values (tests.user_id('nt_f'), 'new_follower', '{}'), (tests.user_id('nt_m'), 'new_follower', '{}');

-- ======================================== notifications RLS ====================================
select tests.authenticate_as('nt_f');
select is((select count(*)::int from public.notifications), 1, 'notifications: owner sees only their own rows');
select is(tests.rows_affected('update public.notifications set read_at = now()'), 1,
  'notifications: owner can mark their own as read');
select is(tests.rows_affected(format($$ update public.notifications set read_at = now() where user_id = %L $$,
  tests.user_id('nt_m'))), 0, 'notifications: cannot mark someone else''s');
select throws_ok($$ update public.notifications set delivery_status = 'sent' $$, '42501', null,
  'notifications: owner cannot change delivery_status (read_at only)');
select throws_ok($$ update public.notifications set payload = '{"x":1}' $$, '42501', null,
  'notifications: owner cannot change payload');
select throws_ok(format($$ insert into public.notifications (user_id, type) values (%L, 'new_follower') $$,
  tests.user_id('nt_f')), '42501', null, 'notifications: no direct inserts (enqueue_notification only)');
select throws_ok($$ delete from public.notifications $$, '42501', null, 'notifications: no deletes');
select throws_ok($$ select private.enqueue_notification(auth.uid(), 'new_follower', '{}') $$, '42501', null,
  'notifications: API roles cannot call enqueue_notification');
select tests.authenticate_as_anon();
select throws_ok($$ select count(*) from public.notifications $$, '42501', null, 'notifications: anon has no access');

-- ======================================== push_subscriptions RLS ===============================
select tests.authenticate_as('nt_f');
select lives_ok(format($$ insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (%L, 'https://fcm.googleapis.com/fcm/send/f1', 'p-key', 'a-key') $$, tests.user_id('nt_f')),
  'push_subscriptions: owner can add a Web Push subscription');
select throws_ok(format($$ insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (%L, 'https://fcm.googleapis.com/fcm/send/x', 'p', 'a') $$, tests.user_id('nt_m')),
  '42501', null, 'push_subscriptions: cannot add one for someone else');
select throws_ok(format($$ insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (%L, 'http://fcm.googleapis.com/fcm/send/x', 'p', 'a') $$, tests.user_id('nt_f')),
  '23514', null, 'push_subscriptions: Web Push endpoints must be https');
select throws_ok(format($$ insert into public.push_subscriptions (user_id, endpoint)
  values (%L, 'https://fcm.googleapis.com/fcm/send/nokeys') $$, tests.user_id('nt_f')),
  '23514', null, 'push_subscriptions: Web Push needs p256dh and auth');
select lives_ok(format($$ insert into public.push_subscriptions (user_id, kind, endpoint)
  values (%L, 'expo', 'ExponentPushToken[abcdefgh1234]') $$, tests.user_id('nt_f')),
  'push_subscriptions: Expo tokens are accepted');
select is((select failed_count from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/f1'), 0,
  'push_subscriptions: owner can read their subscription');
select throws_ok($$ update public.push_subscriptions set failed_count = 0 $$, '42501', null,
  'push_subscriptions: no updates from clients');
select tests.authenticate_as('nt_m');
select is((select count(*)::int from public.push_subscriptions), 0, 'push_subscriptions: others see nothing');
select is(tests.rows_affected('delete from public.push_subscriptions'), 0, 'push_subscriptions: others cannot delete');
select throws_ok($$ select public.register_push_subscription('webpush', 'https://fcm.googleapis.com/fcm/send/f1', 'other', 'keys') $$,
  '42501', 'endpoint_taken', 'register_push_subscription: someone else''s endpoint with other keys is refused');
select is((public.register_push_subscription('webpush', 'https://fcm.googleapis.com/fcm/send/f1', 'p-key', 'a-key', 'UA')).user_id,
  tests.user_id('nt_m'), 'register_push_subscription: same browser keys move the endpoint to the signed-in account');
select is((public.register_push_subscription('webpush', 'https://fcm.googleapis.com/fcm/send/m2', 'p2', 'a2')).failed_count, 0,
  'register_push_subscription: creates a new subscription');
select throws_ok($$ select public.register_push_subscription('webpush', 'ftp://bad', 'p', 'a') $$, '22023', 'invalid_input',
  'register_push_subscription: bad shape is invalid_input');
-- claim_push_subscription (shared device): kind inferred, endpoint reassigned to the caller.
select tests.authenticate_as('nt_other');
select throws_ok($$ select public.claim_push_subscription('https://fcm.googleapis.com/fcm/send/m2', 'p-x', 'a-x') $$,
  '42501', 'endpoint_taken', 'claim_push_subscription: another account''s endpoint without its keys is refused');
select is((select user_id::text || ':' || kind::text from public.claim_push_subscription('https://fcm.googleapis.com/fcm/send/m2', 'p2', 'a2', 'UA2')),
  tests.user_id('nt_other')::text || ':webpush', 'claim_push_subscription: same browser keys move it to the caller (webpush)');
select is((select kind::text from public.claim_push_subscription('ExponentPushToken[claimtok123]')), 'expo',
  'claim_push_subscription: Expo tokens are recognised');
select tests.authenticate_as('nt_m');
select is((select user_id from public.claim_push_subscription('ExponentPushToken[claimtok123]')), tests.user_id('nt_m'),
  'claim_push_subscription: an Expo token moves to whoever signs in on the device');
select is((select count(*)::int from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/m2'), 0,
  'claim_push_subscription: the previous owner no longer lists the endpoint');
select throws_ok($$ select public.claim_push_subscription(null) $$, '22023', 'invalid_input',
  'claim_push_subscription: endpoint required');
select tests.authenticate_as_anon();
select throws_ok($$ select public.claim_push_subscription('https://fcm.googleapis.com/fcm/send/anon', 'p', 'a') $$, '42501', null,
  'claim_push_subscription: anon cannot');
select tests.authenticate_as('nt_f');
select is((select count(*)::int from public.push_subscriptions), 1, 'push_subscriptions: the moved endpoint is no longer listed for the old owner');
select is(tests.rows_affected('delete from public.push_subscriptions'), 1, 'push_subscriptions: owner can delete their own');
select tests.authenticate_as('nt_susp');
select throws_ok(format($$ insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (%L, 'https://fcm.googleapis.com/fcm/send/s', 'p', 'a') $$, tests.user_id('nt_susp')),
  '42501', null, 'push_subscriptions: suspended users cannot subscribe');
select tests.authenticate_as_anon();
select throws_ok($$ select count(*) from public.push_subscriptions $$, '42501', null, 'push_subscriptions: anon has no access');

-- ======================================== enqueue rules ========================================
select tests.clear_authentication();
select isnt(private.enqueue_notification(tests.user_id('nt_f'), 'plan_updated',
  jsonb_build_object('plan_id', tests.plan_id('NT women'))), null,
  'enqueue: a woman can be told about a women_only plan');
select is(private.enqueue_notification(tests.user_id('nt_m'), 'plan_updated',
  jsonb_build_object('plan_id', tests.plan_id('NT women'))), null,
  'enqueue: a man is never told about a women_only plan (payload leak blocked)');
select is(private.enqueue_notification(tests.user_id('nt_susp'), 'new_follower', '{}'), null,
  'enqueue: suspended recipients get nothing');
select is(private.enqueue_notification(tests.user_id('nt_f'), 'plan_updated',
  jsonb_build_object('plan_id', tests.plan_id('NT women'))), null,
  'enqueue: plan_updated at most once per plan per user per 10 minutes');
select isnt(private.enqueue_notification(tests.user_id('nt_f'), 'chat_message',
  jsonb_build_object('plan_id', tests.plan_id('NT family'))), null, 'enqueue: first chat_message goes in');
select is(private.enqueue_notification(tests.user_id('nt_f'), 'chat_message',
  jsonb_build_object('plan_id', tests.plan_id('NT family'))), null, 'enqueue: chat_message throttled per plan (10 min)');
select isnt(private.enqueue_notification(tests.user_id('nt_f'), 'chat_message',
  jsonb_build_object('plan_id', tests.plan_id('NT women'))), null, 'enqueue: the chat throttle is per plan');
select isnt(private.enqueue_notification(tests.user_id('nt_f'), 'reminder_24h',
  jsonb_build_object('plan_id', tests.plan_id('NT family'))), null, 'enqueue: reminder goes in');
select is(private.enqueue_notification(tests.user_id('nt_f'), 'reminder_24h',
  jsonb_build_object('plan_id', tests.plan_id('NT family'))), null, 'enqueue: reminders are once per plan');
select throws_ok(format($$ select private.enqueue_notification(%L, 'not_a_type', '{}') $$, tests.user_id('nt_f')),
  '23514', null, 'enqueue: unknown types are refused');
select throws_ok(format($$ select private.enqueue_notification(%L, 'plan_updated', '{"plan_id":"nope"}') $$,
  tests.user_id('nt_f')), '22023', 'invalid_input', 'enqueue: malformed plan_id refused');
select is(private.enqueue_notification(tests.user_id('nt_f'), 'new_follower',
  jsonb_build_object('actor_id', tests.user_id('nt_f'))), null, 'enqueue: nobody is notified about their own action');
-- Display fields come from the database per recipient, never from the caller.
update public.profiles set first_name = 'Sana', last_initial = 'K' where id = tests.user_id('nt_host_f');
insert into public.crews (id, name, owner_id, category_id, city_id) values ('c0000000-0000-4000-8000-000000000145', 'Saturday walkers', tests.user_id('nt_host_f'),
  (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'));
insert into public.crew_members (crew_id, user_id, role) values
  ('c0000000-0000-4000-8000-000000000145', tests.user_id('nt_host_f'), 'owner'),
  ('c0000000-0000-4000-8000-000000000145', tests.user_id('nt_f'), 'member');
create temp table pl (k text primary key, id uuid) on commit drop;
insert into pl select 'approved', private.enqueue_notification(tests.user_id('nt_f'), 'request_approved',
  jsonb_build_object('plan_id', tests.plan_id('NT family'), 'actor_id', tests.user_id('nt_host_f'),
                     'plan_title', 'spoofed', 'actor_name', 'Spoofed Name'));
insert into pl select 'crew', private.enqueue_notification(tests.user_id('nt_f'), 'crew_invite',
  jsonb_build_object('crew_id', 'c0000000-0000-4000-8000-000000000145', 'actor_id', tests.user_id('nt_host_f')));
insert into pl select 'outsider', private.enqueue_notification(tests.user_id('nt_other'), 'new_follower',
  jsonb_build_object('crew_id', 'c0000000-0000-4000-8000-000000000145', 'crew_name', 'spoofed'));
update public.profiles set hide_from_men = true where id = tests.user_id('nt_host_f');
insert into pl select 'to_man', private.enqueue_notification(tests.user_id('nt_m'), 'new_follower',
  jsonb_build_object('actor_id', tests.user_id('nt_host_f')));
insert into pl select 'to_woman', private.enqueue_notification(tests.user_id('nt_f'), 'new_follower',
  jsonb_build_object('actor_id', tests.user_id('nt_host_f')));
create function tests.pl(p_k text) returns jsonb language sql set search_path = '' as $$
  select n.payload from public.notifications n join pl on pl.id = n.id where pl.k = p_k;
$$;
select is(tests.pl('approved') ->> 'plan_title' || '|' || (tests.pl('approved') ->> 'actor_name'), 'NT family|Sana K.',
  'payload: plan_title and actor_name (first name + last initial) are filled by the database');
select is(tests.pl('crew') ->> 'crew_name', 'Saturday walkers', 'payload: crew_name for a crew member');
select is(tests.pl('outsider') ? 'crew_name', false,
  'payload: no crew_name for someone outside the crew (and a caller-supplied one is dropped)');
select is(tests.pl('to_man') ? 'actor_name', false, 'payload: a hide_from_men actor''s name never reaches a man');
select is(tests.pl('to_woman') ->> 'actor_name', 'Sana K.', 'payload: ... but does reach a woman');
update public.profiles set hide_from_men = false where id = tests.user_id('nt_host_f');
-- Blocks: neither the actor nor a blocked host's plans reach the recipient.
insert into public.blocks (blocker_id, blocked_id) values (tests.user_id('nt_host_f'), tests.user_id('nt_other'));
select is(private.enqueue_notification(tests.user_id('nt_other'), 'plan_cancelled',
  jsonb_build_object('plan_id', tests.plan_id('NT family'))), null, 'enqueue: nothing about a plan whose host blocked you');
select is(private.enqueue_notification(tests.user_id('nt_host_f'), 'new_follower',
  jsonb_build_object('actor_id', tests.user_id('nt_other'))), null, 'enqueue: nothing from someone you blocked');
update public.profiles set status = 'banned' where id = tests.user_id('nt_host_f');
select is(private.enqueue_notification(tests.user_id('nt_f'), 'plan_cancelled',
  jsonb_build_object('plan_id', tests.plan_id('NT family'))), null, 'enqueue: nothing about a banned host''s plan');
update public.profiles set status = 'active' where id = tests.user_id('nt_host_f');

-- ======================================== dispatch =============================================
-- Only notify requests count: other jobs (the hourly purge) may queue their own requests mid-run.
select is((select count(*)::int from net.http_request_queue where id > (select m from q0) and headers ? 'x-notify-secret'), 0,
  'dispatch: without Vault notify_url/notify_secret nothing is posted');
select vault.create_secret('https://example.test/functions/v1/notify', 'notify_url');
select vault.create_secret('test-secret', 'notify_secret');
select isnt(private.enqueue_notification(tests.user_id('nt_f'), 'new_follower', '{}'), null, 'dispatch: enqueue with Vault set');
select is((select count(*)::int from net.http_request_queue where url = 'https://example.test/functions/v1/notify'), 1,
  'dispatch: AFTER INSERT posts once to notify_url');
select ok((select headers ->> 'x-notify-secret' = 'test-secret' and body is not null
             and convert_from(body, 'utf8')::jsonb ? 'notification_id'
           from net.http_request_queue where url = 'https://example.test/functions/v1/notify' order by id desc limit 1),
  'dispatch: body {notification_id} with header x-notify-secret');

-- ======================================== sweep (time-shifted) =================================
update q0 set m = (select coalesce(max(id), 0) from net.http_request_queue);
update public.notifications set delivery_status = 'failed', attempts = 5 where type = 'reminder_24h';
update public.notifications set delivery_status = 'pending', attempts = 2, deliver_after = now() - interval '25 hours'
 where type = 'chat_message' and payload ->> 'plan_id' = tests.plan_id('NT women')::text;
update public.notifications set delivery_status = 'sent' where type <> 'reminder_24h' and type <> 'chat_message';
-- Still pending (just inserted): the sweep leaves rows touched in the last 2 minutes alone.
select is(private.sweep_notifications(now()), 0,
  'sweep: nothing re-posted while rows are fresh');
select is((select delivery_status::text from public.notifications where type = 'reminder_24h'), 'dead',
  'sweep: 5 attempts -> dead (dead letter)');
select is((select delivery_status::text || ':' || last_error from public.notifications
  where type = 'chat_message' and payload ->> 'plan_id' = tests.plan_id('NT women')::text), 'dead:expired',
  'sweep: undelivered 24 h after deliver_after -> dead (expired)');
select is(private.sweep_notifications(now() + interval '10 minutes'),
  (select count(*)::int from public.notifications where delivery_status in ('pending', 'failed')),
  'sweep: 10 minutes later every pending/failed row under 5 attempts is re-posted');
select ok((select count(*) > 0 from net.http_request_queue where id > (select m from q0)
             and url = 'https://example.test/functions/v1/notify'), 'sweep: re-posts go through pg_net');
update public.notifications set deliver_after = now() + interval '9 hours' where delivery_status = 'pending';
select is(private.sweep_notifications(now() + interval '20 minutes'), 0,
  'sweep: rows deferred by quiet hours (deliver_after in the future) wait');
select is(private.sweep_notifications(now() + interval '9 hours 5 minutes'),
  (select count(*)::int from public.notifications where delivery_status = 'pending'),
  'sweep: ... and go out once deliver_after has passed');

select * from finish();
rollback;
