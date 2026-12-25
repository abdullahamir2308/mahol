-- Phase 2.5 G1 part B (20261226110100): moderation notices, off (the switch set back) and on.
begin;
select plan(37);
update public.app_settings set rate_limits = '{}'::jsonb;
-- Only rows this file creates (see 145_notifications); pg_cron jobs wait for the rollback.
lock table public.notifications in exclusive mode;
delete from public.notifications;

select tests.create_user('mn_host', 'male');
select tests.create_user('mn_member', 'male');
select tests.create_user('mn_wait', 'male');
select tests.create_user('mn_mod', 'male', 'moderator');
select tests.create_user('mn_admin', 'male', 'admin');
select tests.create_plan('MN ' || n, 'mn_host', 'family') from generate_series(1, 8) n;
select tests.create_plan('MN mod own', 'mn_mod', 'family');
select tests.add_member('MN ' || n, 'mn_member', 'approved') from generate_series(1, 8) n;
select tests.add_member('MN mod own', 'mn_member', 'approved');
select tests.add_member('MN 2', 'mn_wait', 'waitlisted');
create temp table msg (n int, id uuid default gen_random_uuid());
insert into msg (n) select generate_series(1, 5);
insert into public.messages (id, plan_id, sender_id, body) select id, tests.plan_id('MN 5'), tests.user_id('mn_member'), 'mn ' || n from msg;
grant select on msg to authenticated;
create function pg_temp.report(p_type public.report_target, p_id uuid) returns uuid language plpgsql security definer as $$
declare v uuid;
begin
  insert into public.reports (reporter_id, target_type, target_id, reason, details)
  values (tests.user_id('mn_wait'), p_type, p_id, 'spam', 'SECRET REPORT DETAILS') returning id into v;
  return v;
end $$;
create function pg_temp.got(p_user text, p_type text) returns int language sql security definer as $$
  select count(*)::int from public.notifications where user_id = tests.user_id(p_user) and type = p_type $$;
create function pg_temp.clear() returns void language sql security definer as $$ delete from public.notifications $$;
create function pg_temp.act(p_type public.report_target, p_id uuid, p_action text) returns void language plpgsql as $$
begin
  perform tests.authenticate_as('mn_mod');
  perform public.moderate_report(pg_temp.report(p_type, p_id), p_action, 'SECRET NOTE');
  perform tests.clear_authentication();
end $$;
select pg_temp.clear();

-- ======================================== off: exactly as before ===============================
-- G4 (20261226120000) switched the notices on; the "off" section below is what setting it back gives.
select is((select moderation_notices from public.app_settings), true, 'notices are on after the G4 migration');
update public.app_settings set moderation_notices = false;
select pg_temp.act('plan', tests.plan_id('MN 1'), 'hide_content');
select is(pg_temp.got('mn_member', 'plan_cancelled'), 1, 'off: members of a hidden plan get plan_cancelled, as before');
select is((select payload ->> 'actor_id' from public.notifications where type = 'plan_cancelled'), tests.user_id('mn_host')::text,
  'off: the same payload as before');
select pg_temp.act('user', tests.user_id('mn_member'), 'warn');
select pg_temp.act('message', (select id from msg where n = 1), 'hide_content');
select is((select count(*)::int from public.notifications where type like 'moderation%' or type = 'plan_removed'), 0, 'off: none of the new types');
select is(pg_temp.got('mn_wait', 'report_actioned'), 3, 'off: the reporter still hears');

-- The setting is not an API switch.
select tests.authenticate_as('mn_admin');
select throws_ok($$ update public.app_settings set moderation_notices = true $$, '42501', null, 'the setting can''t be changed through the API');
select tests.clear_authentication();
select ok(not has_function_privilege('authenticated', 'private.moderation_notices_on()', 'execute')
          and not has_function_privilege('authenticated', 'private.messages_hidden_notify()', 'execute'), 'internals are not callable');

-- ======================================== on ===================================================
update public.app_settings set moderation_notices = true;
select pg_temp.clear();
select pg_temp.act('plan', tests.plan_id('MN 2'), 'hide_content');
select is(pg_temp.got('mn_member', 'plan_removed'), 1, 'hide plan: an approved member gets plan_removed');
select is(pg_temp.got('mn_wait', 'plan_removed'), 1, 'hide plan: so does someone on the waitlist');
select is((select count(*)::int from public.notifications where type = 'plan_cancelled'), 0, 'hide plan: nobody is told the host cancelled');
select is(pg_temp.got('mn_host', 'moderation_plan_hidden'), 1, 'hide plan: the host is told');
select is(pg_temp.got('mn_host', 'plan_removed'), 0, 'hide plan: the host gets only their own notice');
select is((select payload from public.notifications where user_id = tests.user_id('mn_member')),
  jsonb_build_object('plan_id', tests.plan_id('MN 2'), 'plan_title', 'MN 2'), 'plan_removed: plan id and title only');
select is((select payload from public.notifications where type = 'moderation_plan_hidden'),
  jsonb_build_object('plan_id', tests.plan_id('MN 2'), 'plan_title', 'MN 2'), 'moderation_plan_hidden: plan id and title only');

select pg_temp.clear();
select pg_temp.act('user', tests.user_id('mn_member'), 'warn');
select is(pg_temp.got('mn_member', 'moderation_warning'), 1, 'warn (user): the person is told');
select is((select payload from public.notifications where type = 'moderation_warning'), '{}'::jsonb, 'moderation_warning: empty payload');
select pg_temp.act('message', (select id from msg where n = 2), 'warn');
select is(pg_temp.got('mn_member', 'moderation_warning'), 2, 'warn (message): the sender is told');
select is((select hidden_at from public.messages where id = (select id from msg where n = 2)), null, 'warn hides nothing');
select pg_temp.act('plan', tests.plan_id('MN 3'), 'warn');
select is(pg_temp.got('mn_host', 'moderation_warning'), 1, 'warn (plan): the host is told');

select pg_temp.clear();
select pg_temp.act('message', (select id from msg where n = 3), 'hide_content');
select is(pg_temp.got('mn_member', 'moderation_message_hidden'), 1, 'hide message (report): the sender is told');
select is((select payload from public.notifications where type = 'moderation_message_hidden'),
  jsonb_build_object('plan_id', tests.plan_id('MN 5'), 'plan_title', 'MN 5'), 'moderation_message_hidden: plan id and title only');
select tests.authenticate_as('mn_mod');
select public.hide_message((select id from msg where n = 4), true, 'SECRET NOTE');
select public.hide_message((select id from msg where n = 4), true, 'SECRET NOTE');
select tests.clear_authentication();
select is(pg_temp.got('mn_member', 'moderation_message_hidden'), 2, 'hide_message: the sender is told once, however often it is hidden');
select is(pg_temp.got('mn_host', 'moderation_message_hidden'), 0, 'hide message: nobody else is told');
select tests.authenticate_as('mn_mod');
select public.hide_message((select id from msg where n = 4), false);
select tests.clear_authentication();
select is(pg_temp.got('mn_member', 'moderation_message_hidden'), 2, 'unhiding tells nobody');

select pg_temp.clear();
select pg_temp.act('plan', tests.plan_id('MN 4'), 'dismiss');
select is((select count(*)::int from public.notifications), 0, 'dismiss: nobody is told anything');

-- Who cancelled?
select tests.authenticate_as('mn_host');
update public.plans set status = 'cancelled' where id = tests.plan_id('MN 6');
select tests.clear_authentication();
select is(pg_temp.got('mn_member', 'plan_cancelled'), 1, 'a host cancelling their own plan still sends plan_cancelled');
select is(pg_temp.got('mn_member', 'plan_removed'), 0, 'and not plan_removed');
select pg_temp.clear();
select tests.authenticate_as('mn_admin');
update public.plans set status = 'cancelled' where id = tests.plan_id('MN 7');
select tests.clear_authentication();
select is(pg_temp.got('mn_member', 'plan_removed') * 10 + pg_temp.got('mn_member', 'plan_cancelled'), 10,
  'an admin cancelling someone else''s plan directly sends plan_removed');
select pg_temp.clear();
select tests.authenticate_as('mn_mod');
update public.plans set status = 'cancelled' where id = tests.plan_id('MN mod own');
select tests.clear_authentication();
select is(pg_temp.got('mn_member', 'plan_cancelled'), 1, 'a moderator cancelling their own plan is just a host');

-- Suspend and ban: no notification (the web app shows a screen), and the reporter is never named.
select pg_temp.clear();
select pg_temp.act('user', tests.user_id('mn_member'), 'suspend');
select is((select count(*)::int from public.notifications where user_id = tests.user_id('mn_member')), 0, 'suspend: no notification');
select pg_temp.act('message', (select id from msg where n = 5), 'warn');
select is(pg_temp.got('mn_member', 'moderation_warning'), 0, 'warning a suspended person sends nothing');
select pg_temp.act('user', tests.user_id('mn_member'), 'ban');
select is((select count(*)::int from public.notifications where user_id = tests.user_id('mn_member')), 0, 'ban: no notification');
update public.profiles set status = 'active' where id = tests.user_id('mn_member');
select pg_temp.act('user', tests.user_id('mn_member'), 'warn');
select pg_temp.act('plan', tests.plan_id('MN 8'), 'hide_content');
select ok(not exists (select 1 from public.notifications n where n.type in ('moderation_warning', 'moderation_message_hidden', 'moderation_plan_hidden', 'plan_removed')
    and (n.payload::text like '%SECRET%' or n.payload::text like '%' || tests.user_id('mn_wait') || '%'
         or n.payload::text like '%' || tests.user_id('mn_mod') || '%' or n.payload ? 'report_id' or n.payload ? 'actor_id')),
  'no payload holds the reporter, the moderator, the note or the report');
select ok((select convalidated from pg_constraint where conname = 'notifications_type_check'), 'the type check is validated');
select throws_ok($$ insert into public.notifications (user_id, type) values (tests.user_id('mn_host'), 'nonsense') $$, '23514', null,
  'unknown types are still refused');
select tests.authenticate_as('mn_member');
select ok((select count(*) from public.notifications where type = 'moderation_warning') = 1, 'the person reads their own notice');
select tests.authenticate_as('mn_host');
select is((select count(*)::int from public.notifications where type = 'moderation_warning'), 0, 'nobody else can read it');
select tests.clear_authentication();

select * from finish();
rollback;
