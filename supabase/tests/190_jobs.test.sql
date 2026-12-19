-- Scheduled jobs (20261219100800_p2_jobs), run at shifted times through their p_now argument:
-- reminders (24 h, 2 h, confirm request), auto-complete 6 h after the end, family link expiry,
-- verification file purge 30 days after the decision (with the Storage API deletion queue), and
-- rate-limit cleanup.
begin;
select plan(45);
-- The seed raises the abuse limits for e2e; tests use the production defaults.
update public.app_settings set rate_limits = '{}'::jsonb;

delete from vault.secrets where name in ('project_url', 'service_role_key', 'purge_url', 'purge_secret');
create temp table q0 on commit drop as select coalesce(max(id), 0) as m from net.http_request_queue;
-- Requests the purge job could send: a DELETE (the old Storage API call) or one carrying the purge header.
-- Other jobs and triggers queue unrelated requests in the same table.
create temp view purge_requests as
  select r.* from net.http_request_queue r
  where r.id > (select m from q0) and (r.method = 'DELETE' or r.headers ? 'x-purge-secret');

select tests.create_user('jb_host', 'female');
select tests.create_user('jb_conf', 'female');
select tests.create_user('jb_unconf', 'female');
select tests.create_user('jb_wait', 'female');
select tests.create_user('jb_male', 'male');
select tests.create_user('jb_ver_old', 'female');
select tests.create_user('jb_ver_new', 'female');
select tests.create_user('jb_ver_pending', 'female');
select tests.create_user('jb_mod', 'male', 'moderator');

-- A plan three days out (all reminders are reached by shifting p_now forward).
select tests.create_plan('JB plan', 'jb_host', 'women_only', p_starts_at => now() + interval '3 days');
select tests.add_member('JB plan', 'jb_conf', 'approved');
select tests.add_member('JB plan', 'jb_unconf', 'approved');
select tests.add_member('JB plan', 'jb_wait', 'waitlisted');
-- A stale approved row for a man: reminders must never reach him.
insert into public.plan_members (plan_id, user_id, role, status)
values (tests.plan_id('JB plan'), tests.user_id('jb_male'), 'member', 'approved');
update public.plan_members set confirmed_at = now() where id = tests.member_id('JB plan', 'jb_conf');

-- Seed plans exist too, so assertions look at this file's plans, not at the jobs' return counts.
create function tests.jb_count() returns integer language sql set search_path = '' as $$
  select count(*)::int from public.notifications n where n.payload ->> 'plan_id' = tests.plan_id('JB plan')::text;
$$;
create function tests.jb_status(p_title text) returns text language sql set search_path = '' as $$
  select status::text from public.plans where id = tests.plan_id(p_title);
$$;

create function tests.jb_types(p_key text) returns text[] language sql set search_path = '' as $$
  select coalesce(array_agg(n.type order by n.type), '{}') from public.notifications n
  where n.user_id = tests.user_id(p_key) and n.payload ->> 'plan_id' = tests.plan_id('JB plan')::text;
$$;

-- ======================================== reminders ============================================
select private.run_plan_reminders(now());
select is(tests.jb_count(), 0, 'reminders: nothing three days out');
select private.run_plan_reminders(now() + interval '2 days 1 hour');
select is(tests.jb_count(), 3, 'reminders: 23 hours before -> reminder_24h for host + approved members');
select is(tests.jb_types('jb_unconf'), array['reminder_24h'], 'reminders: member got reminder_24h');
select is(tests.jb_types('jb_host'), array['reminder_24h'], 'reminders: host got reminder_24h');
select is(tests.jb_types('jb_wait'), '{}'::text[], 'reminders: waitlisted people get none');
select is(tests.jb_types('jb_male'), '{}'::text[], 'reminders audience: never to a man for a women_only plan');
select private.run_plan_reminders(now() + interval '2 days 2 hours');
select is(tests.jb_count(), 3, 'reminders: reminder_24h is sent once');
select private.run_plan_reminders(now() + interval '2 days 23 hours');
select is(tests.jb_count(), 6, 'reminders: 1 hour before -> the 2-hour round');
select is(tests.jb_types('jb_unconf'), array['confirm_request', 'reminder_24h'], 'reminders: unconfirmed member gets confirm_request');
select is(tests.jb_types('jb_conf'), array['reminder_24h', 'reminder_2h'], 'reminders: confirmed member gets reminder_2h');
select is(tests.jb_types('jb_host'), array['reminder_24h', 'reminder_2h'], 'reminders: host gets reminder_2h');
update public.plan_members set confirmed_at = now() where id = tests.member_id('JB plan', 'jb_unconf');
select private.run_plan_reminders(now() + interval '2 days 23 hours 30 minutes');
select is(tests.jb_count(), 6, 'reminders: one 2-hour notification per person (confirming later doesn''t add reminder_2h)');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('JB plan') and body = 'plan_starting_soon'), 1,
  'reminders: one plan_starting_soon chat message');
select private.run_plan_reminders(now() + interval '3 days 1 minute');
select is(tests.jb_count(), 6, 'reminders: nothing once the plan has started');

-- ======================================== auto-complete ========================================
select tests.add_member('JB plan', 'jb_ver_new', 'approved');
update public.plan_members set attended = false where id = tests.member_id('JB plan', 'jb_ver_new');
select private.auto_complete_plans(now() + interval '3 days 8 hours');
select is(tests.jb_status('JB plan'), 'published', 'auto-complete: not 8 h after the start (end = start + 3 h, + 6 h = 9 h)');
select private.auto_complete_plans(now() + interval '3 days 9 hours');
select is(tests.jb_status('JB plan'), 'completed', 'auto-complete: completed 6 h after the end');
select is(tests.jb_types('jb_conf'), array['rate_plan', 'reminder_24h', 'reminder_2h'], 'auto-complete: participants get rate_plan');
select ok(not ('rate_plan' = any (tests.jb_types('jb_ver_new'))), 'auto-complete: no-shows get no rate_plan');
select ok(not ('rate_plan' = any (tests.jb_types('jb_male'))), 'auto-complete audience: never to a man for a women_only plan');
insert into public.plans (host_id, category_id, city_id, title, starts_at, ends_at, capacity, audience, status)
values (tests.user_id('jb_host'), (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
        'JB ends', now() + interval '1 day', now() + interval '1 day 2 hours', 5, 'family', 'published');
select tests.create_plan('JB draft', 'jb_host', 'family', p_status => 'draft', p_starts_at => now() + interval '1 day');
select tests.create_plan('JB cancelled', 'jb_host', 'family', p_status => 'cancelled', p_starts_at => now() + interval '1 day');
select private.auto_complete_plans(now() + interval '1 day 7 hours 59 minutes');
select is(tests.jb_status('JB ends'), 'published', 'auto-complete: uses ends_at when set (not yet)');
select private.auto_complete_plans(now() + interval '1 day 8 hours');
select is(tests.jb_status('JB ends'), 'completed', 'auto-complete: ends_at + 6 h');
select private.auto_complete_plans(now() + interval '30 days');
select is(tests.jb_status('JB draft') || ',' || tests.jb_status('JB cancelled'), 'draft,cancelled', 'auto-complete: drafts and cancelled plans are left alone');

-- ======================================== family links =========================================
select tests.create_plan('JB share', 'jb_host', 'family', p_starts_at => now() + interval '2 days');
select tests.authenticate_as('jb_host');
create temp table jl on commit drop as select * from public.create_family_link(tests.plan_id('JB share'));
select tests.clear_authentication();
select is(private.expire_family_links(now()), 0, 'expire links: a live link stays');
select is(private.expire_family_links((select expires_at from jl) + interval '1 second'), 1, 'expire links: deleted once expired');
select is((select count(*)::int from public.resolve_family_link((select token from jl))), 0, 'expire links: the token no longer resolves');

-- ======================================== verification purge ===================================
insert into storage.objects (bucket_id, name, created_at) values
  ('host-verifications', tests.user_id('jb_ver_old') || '/oldfiles01-front.jpg', now() - interval '40 days'),
  ('host-verifications', tests.user_id('jb_ver_old') || '/oldfiles01-back.jpg', now() - interval '40 days'),
  ('host-verifications', tests.user_id('jb_ver_old') || '/oldfiles01-selfie.jpg', now() - interval '40 days'),
  ('host-verifications', tests.user_id('jb_ver_new') || '/newfiles01-front.jpg', now() - interval '10 days'),
  ('host-verifications', tests.user_id('jb_ver_new') || '/newfiles01-back.jpg', now() - interval '10 days'),
  ('host-verifications', tests.user_id('jb_ver_new') || '/newfiles01-selfie.jpg', now() - interval '10 days'),
  ('host-verifications', tests.user_id('jb_ver_pending') || '/pendfile01-front.jpg', now() - interval '45 days'),
  ('host-verifications', tests.user_id('jb_ver_pending') || '/pendfile01-back.jpg', now() - interval '45 days'),
  ('host-verifications', tests.user_id('jb_ver_pending') || '/pendfile01-selfie.jpg', now() - interval '45 days'),
  ('host-verifications', tests.user_id('jb_ver_pending') || '/abandoned1-front.jpg', now() - interval '45 days');
insert into public.host_verifications (user_id, cnic_front_path, cnic_back_path, selfie_path, status, reviewed_by, reviewed_at, reject_reason) values
  (tests.user_id('jb_ver_old'), tests.user_id('jb_ver_old') || '/oldfiles01-front.jpg', tests.user_id('jb_ver_old') || '/oldfiles01-back.jpg',
   tests.user_id('jb_ver_old') || '/oldfiles01-selfie.jpg', 'rejected', tests.user_id('jb_mod'), now() - interval '31 days', 'blurry'),
  (tests.user_id('jb_ver_new'), tests.user_id('jb_ver_new') || '/newfiles01-front.jpg', tests.user_id('jb_ver_new') || '/newfiles01-back.jpg',
   tests.user_id('jb_ver_new') || '/newfiles01-selfie.jpg', 'approved', tests.user_id('jb_mod'), now() - interval '29 days', null);
insert into public.host_verifications (user_id, cnic_front_path, cnic_back_path, selfie_path) values
  (tests.user_id('jb_ver_pending'), tests.user_id('jb_ver_pending') || '/pendfile01-front.jpg',
   tests.user_id('jb_ver_pending') || '/pendfile01-back.jpg', tests.user_id('jb_ver_pending') || '/pendfile01-selfie.jpg');

select is(private.purge_verification_files(now()), 1, 'purge: one decision is older than 30 days');
select is((select (cnic_front_path, cnic_back_path, selfie_path) is null and files_purged_at is not null
           from public.host_verifications where user_id = tests.user_id('jb_ver_old')), true,
  'purge: its paths are cleared and files_purged_at set');
select is((select status::text || ':' || reject_reason from public.host_verifications where user_id = tests.user_id('jb_ver_old')),
  'rejected:blurry', 'purge: the decision itself is kept');
select is((select cnic_front_path is not null from public.host_verifications where user_id = tests.user_id('jb_ver_new')), true,
  'purge: a decision 29 days old keeps its files');
select is((select cnic_front_path is not null from public.host_verifications where user_id = tests.user_id('jb_ver_pending')), true,
  'purge: a pending verification keeps its files, however old');
select is((select array_agg(split_part(object_name, '/', 2) order by split_part(object_name, '/', 2)) from private.storage_deletions where done_at is null),
  array['abandoned1-front.jpg', 'oldfiles01-back.jpg', 'oldfiles01-front.jpg', 'oldfiles01-selfie.jpg'],
  'purge: the decided files and an abandoned upload are queued for deletion');
select is((select count(*)::int from purge_requests), 0,
  'purge: without Vault purge_url/purge_secret nothing is sent');
select is(private.purge_verification_files(now() + interval '2 days'), 1, 'purge (time-shifted +2 days): the 29-day decision is now due');
select is((select files_purged_at is not null from public.host_verifications where user_id = tests.user_id('jb_ver_new')), true,
  'purge (time-shifted): files_purged_at set');
-- The old project_url/service_role_key secrets are not read any more: nothing is sent with only those.
select vault.create_secret('https://example.test', 'project_url');
select vault.create_secret('test-service-key', 'service_role_key');
select private.purge_verification_files(now() + interval '2 days');
select is((select count(*)::int from purge_requests), 0,
  'purge: Vault project_url/service_role_key are no longer used');
-- With purge_url and purge_secret the purge-verifications Edge Function is woken: one POST per run.
select vault.create_secret('https://example.test/functions/v1/purge-verifications', 'purge_url');
select vault.create_secret('test-purge-secret', 'purge_secret');
select private.purge_verification_files(now() + interval '2 days');
select is((select count(*)::int from purge_requests
           where method = 'POST' and url = 'https://example.test/functions/v1/purge-verifications'), 1,
  'purge: one POST wakes the purge-verifications function');
select ok((select headers ->> 'x-purge-secret' = 'test-purge-secret'
                  and not (headers ? 'Authorization') and not (headers ? 'apikey')
                  and position('test-service-key' in headers::text || convert_from(body, 'utf8')) = 0
                  and convert_from(body, 'utf8')::jsonb = '{}'::jsonb
           from purge_requests),
  'purge: the request carries only the purge secret and an empty body: no service key, no object path');
-- The function claims the queue (this is what counts an attempt), then nothing is due for an hour.
select is((select count(*)::int from public.claim_storage_deletions('host-verifications', 100)), 7,
  'purge: the function claims all seven queued objects');
select private.purge_verification_files(now() + interval '10 minutes');
select is((select count(*)::int from purge_requests), 1,
  'purge: a batch that was just claimed is not announced again within the hour');
select private.purge_verification_files(now() + interval '2 hours');
select is((select count(*)::int from purge_requests), 2,
  'purge: still pending after the retry window (the function did not finish): announced again');
-- The Storage API deleted the objects (simulated): the next run marks the queue done.
set local storage.allow_delete_query = 'true';
delete from storage.objects where bucket_id = 'host-verifications'
  and name in (select object_name from private.storage_deletions);
select private.purge_verification_files(now() + interval '2 days 1 hour');
select is((select count(*)::int from private.storage_deletions where done_at is null), 0, 'purge: deletions confirmed once the objects are gone');
select is((select count(*)::int from storage.objects where bucket_id = 'host-verifications'), 3,
  'purge: only the pending verification''s files remain');
select ok(not has_function_privilege('authenticated', 'private.purge_verification_files(timestamptz)', 'execute'),
  'purge: not callable by API roles');

-- ======================================== rate-limit cleanup ===================================
select private.check_rate_limit('jb:cleanup', 1, interval '1 minute');
select is(private.cleanup_rate_limits(now()), 0, 'cleanup: current windows stay');
select ok(private.cleanup_rate_limits(now() + interval '9 days') >= 1, 'cleanup: windows older than 8 days are removed');

select * from finish();
rollback;
