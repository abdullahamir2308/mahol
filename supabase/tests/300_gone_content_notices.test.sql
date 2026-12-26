-- Phase 2.5 G5 (20261226150400): "hide content", warn, suspend and ban on a reported message or plan
-- that is gone because the host deleted their account; and admin_evidence_status.
begin;
select plan(44);
update public.app_settings set rate_limits = '{}'::jsonb;
delete from public.reports;
delete from private.moderation_evidence;

select tests.create_user('gc_' || n, 'male') from unnest(array['host', 'host2', 'reporter', 'reporter2', 'hide', 'warn', 'susp', 'ban', 'left', 'off', 'early']) n;
select tests.create_user('gc_mod', 'male', 'moderator');
select tests.create_plan('GC gone', 'gc_host', 'family');
select tests.create_plan('GC live', 'gc_host2', 'family');
create temp table ids as select tests.plan_id('GC gone') as gone, tests.plan_id('GC live') as live, tests.user_id('gc_host') as host, tests.user_id('gc_left') as left_id;
create temp table rep (label text primary key, id uuid, target uuid);
grant select on ids, rep to authenticated, anon;
insert into public.messages (plan_id, sender_id, body)
select (select gone from ids), tests.user_id('gc_' || n), 'rude ' || n from unnest(array['hide', 'warn', 'susp', 'ban', 'left', 'off', 'early']) n;

create function pg_temp.rep(p_label text, p_type public.report_target, p_target uuid, p_reporter text default 'gc_reporter') returns void language plpgsql as $$
declare v uuid;
begin
  insert into public.reports (reporter_id, target_type, target_id, reason, details)
  values (tests.user_id(p_reporter), p_type, p_target, 'spam', 'SECRET details') returning id into v;
  insert into rep values (p_label, v, p_target);
end $$;
create function pg_temp.rid(p text) returns uuid language sql as $$ select id from rep where label = p $$;
create function pg_temp.act(p_label text, p_action text) returns text language plpgsql as $$
declare v public.reports;
begin
  perform tests.authenticate_as('gc_mod');
  v := public.moderate_report(pg_temp.rid(p_label), p_action, 'SECRET note');
  perform tests.clear_authentication();
  return v.status || ':' || v.resolution_action;
end $$;
create function pg_temp.got(p_user text, p_type text) returns int language sql security definer as $$
  select count(*)::int from public.notifications where user_id = tests.user_id(p_user) and type = p_type $$;

select pg_temp.rep(n, 'message', (select id from public.messages where body = 'rude ' || n)) from unnest(array['hide', 'warn', 'susp', 'ban', 'left', 'off', 'early']) n;
select pg_temp.rep('hide2', 'message', (select target from rep where label = 'hide'), 'gc_reporter2');
select pg_temp.rep('plan_gone', 'plan', (select gone from ids));
-- One message is hidden while it is still there: its sender hears it then.
select tests.authenticate_as('gc_mod');
select public.hide_message((select target from rep where label = 'early'), true);
select tests.clear_authentication();
select is(pg_temp.got('gc_early', 'moderation_message_hidden'), 1, 'hidden while it exists: told');

-- The host deletes the account; one sender does too.
delete from auth.users where id = (select left_id from ids);
delete from auth.users where id = (select host from ids);
select is((select count(*)::int from public.plans where id = (select gone from ids)), 0, 'the plan is gone');
select is((select count(*)::int from public.messages where plan_id = (select gone from ids)), 0, 'the chat is gone');
select is((select count(*)::int from private.moderation_evidence where target_type = 'message'), 7, 'each reported message has a copy');
select is((select count(*)::int from private.moderation_evidence where target_type = 'message' and plan_title = 'GC gone' and offender_id is not null), 7, 'which names the plan and the sender');
select is((select string_agg(message_body, ',') from private.moderation_evidence where target_type = 'message' and content_hidden_at is not null), 'rude early', 'and remembers what was hidden before');
select tests.authenticate_as('gc_mod');
select is((select plan_title || '|' || message_body from public.admin_view_evidence(array[pg_temp.rid('hide')])), 'GC gone|rude hide', 'the moderator sees the plan title with the message');
select tests.clear_authentication();
delete from public.notifications;

-- ======================================== the sender still has an account ======================
select is(pg_temp.act('hide', 'hide_content'), 'actioned:hide_content', 'hide: saved');
select is((select payload from public.notifications where user_id = tests.user_id('gc_hide') and type = 'moderation_message_hidden'),
  '{"plan_title": "GC gone"}'::jsonb, 'hide: the sender is told, with the title and no id of a missing plan, reporter or note');
select is((select count(*)::int from public.notifications where user_id not in (tests.user_id('gc_reporter'), tests.user_id('gc_reporter2'))), 1, 'hide: and nobody else, apart from the reporters');
select is(pg_temp.act('hide2', 'hide_content'), 'actioned:hide_content', 'hide: a second report of the same message can be closed');
select is(pg_temp.got('gc_hide', 'moderation_message_hidden'), 1, 'hide: the sender is told once');
select is(pg_temp.act('early', 'hide_content'), 'actioned:hide_content', 'hidden before: closed');
select is(pg_temp.got('gc_early', 'moderation_message_hidden'), 0, 'hidden before: not told again');
select is(pg_temp.act('warn', 'warn'), 'actioned:warn', 'warn: saved');
select is(pg_temp.got('gc_warn', 'moderation_warning'), 1, 'warn: the sender is told');
select is(pg_temp.act('susp', 'suspend'), 'actioned:suspend', 'suspend: saved');
select is((select status::text from public.profiles where id = tests.user_id('gc_susp')), 'suspended', 'suspend: the account screen tells them');
select is(pg_temp.act('ban', 'ban'), 'actioned:ban', 'ban: saved');
select is((select status::text from public.profiles where id = tests.user_id('gc_ban')), 'banned', 'ban: the account screen tells them');

-- ======================================== nobody to tell =======================================
delete from public.notifications;
select is(pg_temp.act('left', 'hide_content'), 'actioned:hide_content', 'sender deleted too: the report closes');
update public.profiles set status = 'suspended' where id = tests.user_id('gc_off');
select is(pg_temp.act('off', 'hide_content'), 'actioned:hide_content', 'sender suspended: the report closes');
select is(pg_temp.act('plan_gone', 'hide_content'), 'actioned:hide_content', 'plan of a deleted host: the report closes');
select is((select count(*)::int from public.notifications where user_id not in (tests.user_id('gc_reporter'), tests.user_id('gc_reporter2'))), 0, 'and no notice is written');

-- ======================================== a plan that is gone, its host is not =================
insert into public.messages (plan_id, sender_id, body) values ((select live from ids), tests.user_id('gc_warn'), 'rude again');
select pg_temp.rep('plan', 'plan', (select live from ids));
select pg_temp.rep('again', 'message', (select id from public.messages where body = 'rude again'));
delete from public.plans where id = (select live from ids);
select is((select plan_title from private.moderation_evidence where target_id = (select target from rep where label = 'again')), 'GC live', 'a plan deleted by itself: the message copy names it');
delete from public.notifications;
select is(pg_temp.act('plan', 'hide_content'), 'actioned:hide_content', 'plan gone: saved');
select is((select payload from public.notifications where user_id = tests.user_id('gc_host2') and type = 'moderation_plan_hidden'), '{"plan_title": "GC live"}'::jsonb, 'plan gone: the host is told, title only');
update public.app_settings set moderation_notices = false;
select is(pg_temp.act('again', 'hide_content'), 'actioned:hide_content', 'notices off: saved');
select is(pg_temp.got('gc_warn', 'moderation_message_hidden'), 0, 'notices off: nothing is sent');

-- ======================================== payload titles =======================================
create temp table n_w as select private.enqueue_notification(tests.user_id('gc_warn'), 'moderation_warning', '{"plan_title": "x", "actor_name": "y"}') as id;
select is((select payload from public.notifications where id = (select id from n_w)), '{}'::jsonb, 'other notices still drop a title given by the caller');
create temp table n_h as select private.enqueue_notification(tests.user_id('gc_warn'), 'moderation_message_hidden', '{"plan_title": "x", "actor_name": "y"}') as id;
select is((select payload from public.notifications where id = (select id from n_h)), '{"plan_title": "x"}'::jsonb, 'and this one still drops names');
select is(private.enqueue_notification(tests.user_id('gc_warn'), 'moderation_message_hidden', jsonb_build_object('plan_id', (select live from ids), 'plan_title', 'x')), null, 'an id of a missing plan is never delivered');

-- ======================================== admin_evidence_status ================================
select pg_temp.rep('u', 'user', tests.user_id('gc_warn'));
select pg_temp.rep('u2', 'user', tests.user_id('gc_hide'));
create temp table views as select count(*) as n from public.audit_log;
select tests.authenticate_as('gc_mod');
select results_eq($$ select kept from public.admin_evidence_status(array[pg_temp.rid('u'), pg_temp.rid('hide')]) $$, $$ values (true), (true) $$, 'status: a report-time copy and a deletion copy count');
select tests.clear_authentication();
update private.report_snapshots set captured_at = captured_at - interval '31 days', expires_at = expires_at - interval '31 days' where report_id = pg_temp.rid('u');
update private.moderation_evidence set captured_at = captured_at - interval '31 days', expires_at = expires_at - interval '31 days' where target_id = (select target from rep where label = 'hide');
delete from private.report_snapshots where report_id = pg_temp.rid('u2');
select tests.authenticate_as('gc_mod');
select is((select count(*)::int from public.admin_evidence_status(array[pg_temp.rid('u'), pg_temp.rid('u2'), pg_temp.rid('hide')]) where not kept), 3, 'status: expired and deleted copies do not');
select is_empty($$ select * from public.admin_evidence_status(array[gen_random_uuid()]) $$, 'status: an unknown report has no row');
select throws_ok($$ select * from public.admin_evidence_status('{}') $$, '22023', 'invalid_input', 'status: needs an id');
select throws_ok($$ select * from public.admin_evidence_status(null) $$, '22023', 'invalid_input', 'status: not null');
select throws_ok($$ select * from public.admin_evidence_status(array(select gen_random_uuid() from generate_series(1, 201))) $$, '22023', 'invalid_input', 'status: 200 at most');
select tests.clear_authentication();
select is((select count(*) from public.audit_log), (select n from views), 'status: not audited, it shows no content');
select tests.authenticate_as('gc_hide');
select throws_ok($$ select * from public.admin_evidence_status(array[gen_random_uuid()]) $$, '42501', null, 'status: refused for a member');
select tests.clear_authentication();
select ok(not has_function_privilege('anon', 'public.admin_evidence_status(uuid[])', 'execute'), 'status: not for anon');
select ok(not has_function_privilege(r, f, 'execute'), r || ' cannot call ' || f)
  from unnest(array['authenticated']) r, unnest(array['private.keep_evidence(public.report_target, uuid)', 'private.enqueue_notification(uuid, text, jsonb)']) f;
select ok(has_function_privilege('authenticated', 'public.moderate_report(uuid, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.moderate_report(uuid, text, text)', 'execute'), 'moderate_report keeps its grants');

select * from finish();
rollback;
