-- PR #52 review fixes: reliability bands instead of raw scores, Web Push hosts, blocking can't
-- dodge a late cancel, crew removal tombstones and blocks, admin attendance audit, reporters
-- can't read handling columns, family link member names, host revokes links, and no API-role
-- access to pg_net / Vault / private config.
begin;
select plan(54);
-- The seed raises the abuse limits for e2e; tests use the production defaults.
update public.app_settings set rate_limits = '{}'::jsonb;

select tests.create_user('rv_viewer', 'female');
select tests.create_user('rv_target', 'female');
select tests.create_user('rv_host2', 'female');
select tests.create_user('rv_admin', 'male', 'admin');

-- ======================================== 1. reliability band ==================================
select is(private.reliability_band(null, 0), 'new', 'band: no score yet -> new');
select is(private.reliability_band(100, 2), 'new', 'band: fewer than 3 attended plans -> new');
select is(private.reliability_band(95, 3), 'very_reliable', 'band: >= 95 with 3 attended -> very_reliable');
select is(private.reliability_band(80, 10), 'reliable', 'band: 80..94 -> reliable');
select is(private.reliability_band(79.9, 10), null, 'band: below 80 -> no badge');
select is(private.reliability_band(60, 1), null, 'band: a low score is never shown as new');

select tests.create_plan('RV visible', 'rv_target', 'family');
select tests.create_plan('RV past 1', 'rv_host2', 'family', p_status => 'completed', p_starts_at => now() - interval '3 days');
select tests.create_plan('RV past 2', 'rv_host2', 'family', p_status => 'completed', p_starts_at => now() - interval '4 days');
select tests.create_plan('RV past 3', 'rv_host2', 'family', p_status => 'completed', p_starts_at => now() - interval '5 days');
select tests.add_member('RV past 1', 'rv_target', 'approved');
select tests.add_member('RV past 2', 'rv_target', 'approved');
update public.plan_members set attended = true
 where user_id = tests.user_id('rv_target') and plan_id in (tests.plan_id('RV past 1'), tests.plan_id('RV past 2'));

select tests.authenticate_as('rv_viewer');
select is((select reliability_score::text || '|' || coalesce(reliability_band, '-')
           from public.get_public_profiles(array[tests.user_id('rv_target')])), null,
  'get_public_profiles: no raw score for someone else');
select is((select reliability_band from public.get_public_profiles(array[tests.user_id('rv_target')])), 'new',
  'get_public_profiles: 2 attended plans -> band new');
select tests.clear_authentication();
select tests.add_member('RV past 3', 'rv_target', 'approved');
update public.plan_members set attended = true where id = tests.member_id('RV past 3', 'rv_target');
select tests.authenticate_as('rv_viewer');
select is((select coalesce(reliability_score::text, 'null') || '|' || reliability_band
           from public.get_public_profiles(array[tests.user_id('rv_target')])), 'null|very_reliable',
  'get_public_profiles: 3 attended, score 100 -> very_reliable, score still hidden');
select tests.authenticate_as('rv_target');
select is((select reliability_score from public.get_public_profiles(array[tests.user_id('rv_target')])), 100.00::numeric,
  'get_public_profiles: you see your own score');
select tests.authenticate_as('rv_admin');
select is((select reliability_score from public.get_public_profiles(array[tests.user_id('rv_target')])), 100.00::numeric,
  'get_public_profiles: admins see the score');

-- ======================================== 2. Web Push hosts ====================================
select tests.create_user('wp_user', 'female');
select tests.authenticate_as('wp_user');
select throws_ok(format($$ insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (%L, 'https://evil.example.com/hook', 'p', 'a') $$, tests.user_id('wp_user')), '23514', null,
  'push: direct insert with an unknown host is refused');
select throws_ok($$ select public.register_push_subscription('webpush', 'https://fcm.googleapis.com.evil.com/x', 'p', 'a') $$,
  '22023', 'invalid_input', 'push: register refuses look-alike hosts');
select throws_ok($$ select public.claim_push_subscription('https://169.254.169.254/latest', 'p', 'a') $$,
  '22023', 'invalid_input', 'push: claim refuses arbitrary URLs');
select lives_ok($$ select public.register_push_subscription('webpush', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'p', 'a') $$,
  'push: Firefox push service accepted');
select lives_ok($$ select public.claim_push_subscription('https://wns2-par02p.notify.windows.com/w/?token=abc', 'p', 'a') $$,
  'push: Windows (WNS) accepted');
select lives_ok($$ select public.register_push_subscription('webpush', 'https://web.push.apple.com/QGx', 'p', 'a') $$,
  'push: Safari (web.push.apple.com) accepted');
select lives_ok($$ select public.register_push_subscription('webpush', 'https://fcm.googleapis.com/fcm/send/abc', 'p', 'a') $$,
  'push: Chrome/Edge (FCM) accepted');

-- ======================================== 3. block vs late cancel ==============================
select tests.create_user('bl_host', 'female');
select tests.create_user('bl_late', 'female');
select tests.create_user('bl_early', 'female');
select tests.create_user('bl_victim', 'female');
select tests.create_plan('BL soon', 'bl_host', 'family', p_starts_at => now() + interval '1 hour');
select tests.create_plan('BL later', 'bl_host', 'family', p_starts_at => now() + interval '2 days');
select tests.add_member('BL soon', 'bl_late', 'approved');
select tests.add_member('BL later', 'bl_early', 'approved');
select tests.add_member('BL later', 'bl_victim', 'approved');
select tests.authenticate_as('bl_late');
select public.block_user(tests.user_id('bl_host'));
select tests.clear_authentication();
select is((select status::text || ':' || late_cancel from public.plan_members where id = tests.member_id('BL soon', 'bl_late')),
  'cancelled:true', 'block: blocking the host inside 2 h is your own late cancel');
select is((select reliability_score from public.profiles where id = tests.user_id('bl_late')), 95.00::numeric,
  'block: ... and costs the late-cancel penalty');
select tests.authenticate_as('bl_early');
select public.block_user(tests.user_id('bl_host'));
select tests.clear_authentication();
select is((select status::text || ':' || late_cancel from public.plan_members where id = tests.member_id('BL later', 'bl_early')),
  'cancelled:false', 'block: earlier than 2 h it is a normal cancel');
select tests.authenticate_as('bl_host');
select public.block_user(tests.user_id('bl_victim'));
select tests.clear_authentication();
select is((select status::text || ':' || late_cancel from public.plan_members where id = tests.member_id('BL later', 'bl_victim')),
  'removed:false', 'block: someone the host blocks is removed, without a penalty');

-- ======================================== 4. crew tombstones and blocks ========================
select tests.create_user('cr_host', 'female');
select tests.create_user('cr_a', 'female');
select tests.create_user('cr_b', 'female');
select tests.create_user('cr_c', 'female');
select tests.create_plan('CR plan', 'cr_host', 'family', p_status => 'completed', p_starts_at => now() - interval '1 day');
select tests.add_member('CR plan', 'cr_a', 'approved');
select tests.add_member('CR plan', 'cr_b', 'approved');
select tests.add_member('CR plan', 'cr_c', 'approved');
select tests.authenticate_as('cr_host');
select lives_ok(format($$ select public.create_crew_from_plan(%L) $$, tests.plan_id('CR plan')), 'crew: created with the group');
select is(tests.rows_affected(format($$ delete from public.crew_members where user_id = %L $$, tests.user_id('cr_a'))), 1,
  'crew: the owner removes someone');
select tests.authenticate_as('cr_a');
select throws_ok(format($$ select public.create_crew_from_plan(%L) $$, tests.plan_id('CR plan')), '42501', 'not_eligible',
  'crew: a removed member cannot re-add themselves');
select tests.authenticate_as('cr_b');
select is(tests.rows_affected(format($$ delete from public.crew_members where user_id = %L $$, tests.user_id('cr_b'))), 1,
  'crew: a member leaves');
select lives_ok(format($$ select public.create_crew_from_plan(%L) $$, tests.plan_id('CR plan')),
  'crew: leaving on your own leaves no tombstone (re-tap rejoins)');
select tests.authenticate_as('cr_c');
select is(tests.rows_affected(format($$ delete from public.crew_members where user_id = %L $$, tests.user_id('cr_c'))), 1,
  'crew: another member leaves');
select tests.authenticate_as('cr_b');
select public.block_user(tests.user_id('cr_c'));
select tests.authenticate_as('cr_c');
select throws_ok(format($$ select public.create_crew_from_plan(%L) $$, tests.plan_id('CR plan')), '42501', 'not_eligible',
  'crew: cannot rejoin across a block with a member');
select tests.authenticate_as('cr_b');
select lives_ok(format($$ select public.create_crew_from_plan(%L) $$, tests.plan_id('CR plan')),
  'crew: an existing member''s re-tap still returns the crew');
select ok(not has_table_privilege('authenticated', 'private.crew_removals', 'select'), 'crew_removals: not readable by API roles');
select tests.authenticate_as('cr_host');
select is(tests.rows_affected(format($$ delete from public.crews where created_from_plan_id = %L $$, tests.plan_id('CR plan'))), 1,
  'crew: deleting the crew still works (tombstones cascade)');

-- ======================================== 5. attendance audit ==================================
select tests.create_user('ma_host', 'female');
select tests.create_user('ma_m', 'female');
select tests.create_plan('MA plan', 'ma_host', 'family', p_status => 'completed', p_starts_at => now() - interval '1 day');
select tests.add_member('MA plan', 'ma_m', 'approved');
select tests.authenticate_as('ma_host');
select public.mark_attendance(tests.plan_id('MA plan'), array[tests.user_id('ma_m')], true);
select tests.clear_authentication();
select is((select count(*)::int from public.audit_log where action = 'plan.mark_attendance' and target_id = tests.plan_id('MA plan')), 0,
  'attendance: the host marking their own plan is not an admin action');
select tests.authenticate_as('rv_admin');
select public.mark_attendance(tests.plan_id('MA plan'), array[tests.user_id('ma_m')], false);
select tests.clear_authentication();
select is((select actor_id::text || '|' || (metadata ->> 'attended') from public.audit_log
            where action = 'plan.mark_attendance' and target_id = tests.plan_id('MA plan')),
  tests.user_id('rv_admin')::text || '|false', 'attendance: an admin marking someone else''s plan is audited');

-- ======================================== 6. report columns ====================================
select tests.create_user('rp_user', 'female');
select tests.create_user('rp_mod', 'male', 'moderator');
select tests.authenticate_as('rp_user');
select public.report_content('plan', tests.plan_id('RV visible'), 'spam');
select tests.authenticate_as('rp_mod');
select public.moderate_report((select id from public.reports where reporter_id = tests.user_id('rp_user')), 'dismiss', 'private note');
select is((select resolution_note || '|' || (handled_by = tests.user_id('rp_mod'))::text
           from public.list_reports('dismissed') where reporter_id = tests.user_id('rp_user')), 'private note|true',
  'list_reports: moderators read the handling columns');
select tests.authenticate_as('rp_user');
select is((select status::text || ':' || resolution_action from public.reports), 'dismissed:dismiss',
  'reports: the reporter reads the outcome');
select throws_ok($$ select handled_by from public.reports $$, '42501', null, 'reports: the reporter cannot read handled_by');
select throws_ok($$ select resolution_note from public.reports $$, '42501', null, 'reports: ... nor resolution_note');
select throws_ok($$ select * from public.list_reports() $$, '42501', 'forbidden', 'list_reports: moderators only');

-- ======================================== 7, 8. family links ===================================
select tests.clear_authentication();
select tests.create_user('fl2_host', 'female');
select tests.create_user('fl2_a', 'female');
select tests.create_user('fl2_b', 'female');
select tests.create_user('fl2_m', 'male');
select tests.create_plan('FL2 women', 'fl2_host', 'women_only');
select tests.add_member('FL2 women', 'fl2_a', 'approved');
select tests.add_member('FL2 women', 'fl2_b', 'approved');
insert into public.plan_members (plan_id, user_id, role, status)
values (tests.plan_id('FL2 women'), tests.user_id('fl2_m'), 'member', 'approved');
insert into public.blocks (blocker_id, blocked_id) values (tests.user_id('fl2_b'), tests.user_id('fl2_a'));
select is((select count(*)::int from public.plan_members m where m.plan_id = tests.plan_id('FL2 women') and m.status = 'approved')
          + (select count(*)::int from public.blocks where blocker_id = tests.user_id('fl2_b')), 5,
  'fixture: the stale man and the block are in place');
select tests.authenticate_as('fl2_a');
create temp table fl2 on commit drop as select * from public.create_family_link(tests.plan_id('FL2 women'));
grant select on fl2 to anon, authenticated;
select tests.clear_authentication();
create temp table fl2_want on commit drop as
  select array[first_name] as names from public.profiles where id = tests.user_id('fl2_a');
grant select on fl2_want to anon;
select tests.authenticate_as_anon();
select is((select member_first_names from public.resolve_family_link((select token from fl2))),
  (select names from fl2_want),
  'resolve_family_link: names leave out people outside the audience and people blocked with the sharer');
select tests.authenticate_as('fl2_b');
select throws_ok(format($$ select public.revoke_family_link(%L) $$, (select id from fl2)), 'P0002', 'link_not_found',
  'revoke_family_link: another member cannot revoke');
select tests.authenticate_as('fl2_host');
select is((select count(*)::int from public.family_share_links where plan_id = tests.plan_id('FL2 women')), 1,
  'family_share_links: the host lists links to their plan');
select is(public.revoke_family_link((select id from fl2)), true, 'revoke_family_link: the host revokes any link to their plan');
select tests.authenticate_as_anon();
select is((select count(*)::int from public.resolve_family_link((select token from fl2))), 0, 'resolve_family_link: revoked by the host');

-- ======================================== 10. pg_net, Vault, private ===========================
select tests.clear_authentication();
-- pg_net's own grants (supabase_admin) can't be revoked by migrations; net is not an API schema.
-- Tripwire: nothing the API roles can call or read in public reaches net.
select ok(not exists (
    select 1 from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prosrc ~* '\mnet\.'
      and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))),
  'net: no API-callable public function calls pg_net');
select ok(not exists (
    select 1 from pg_depend d
    join pg_rewrite r on r.oid = d.objid
    join pg_class v on v.oid = r.ev_class and v.relnamespace = 'public'::regnamespace
    join pg_class t on t.oid = d.refobjid and t.relnamespace = 'net'::regnamespace),
  'net: no public view reads pg_net tables');
select ok(not exists (
    select 1 from pg_proc p
    where p.pronamespace = 'private'::regnamespace
      and p.prosrc ~* '\mnet\.http_'
      and (p.proowner <> 'postgres'::regrole or not p.prosecdef
           or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))),
  'net: only postgres-owned definer functions, not granted to API roles, send HTTP');
select ok(not has_schema_privilege('anon', 'vault', 'usage') and not has_schema_privilege('authenticated', 'vault', 'usage'),
  'vault: no schema usage for API roles');
select ok(not has_table_privilege('authenticated', 'vault.decrypted_secrets', 'select'), 'vault: secrets not readable');
select ok(not has_function_privilege('authenticated', 'private.vault_secret(text)', 'execute')
          and not has_function_privilege('anon', 'private.vault_secret(text)', 'execute'),
  'private.vault_secret: not callable by API roles');
select ok(not has_function_privilege('authenticated', 'private.post_notification(uuid)', 'execute'),
  'private.post_notification: not callable by API roles');
select ok(not has_table_privilege('authenticated', 'public.app_settings', 'select')
          or not exists (select 1 from pg_policies where tablename = 'app_settings' and 'authenticated' = any (roles)
                         and qual not like '%is_admin%'),
  'app_settings (rate limit config): admins only');
select ok(not has_function_privilege('authenticated', 'private.rate_limit_for(text, integer)', 'execute')
          and not has_table_privilege('authenticated', 'private.rate_limits', 'select'),
  'rate limits: config and counters not reachable by API roles');

select * from finish();
rollback;
