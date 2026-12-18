-- Attendance, reliability, crews, follows, ratings, the multi-day rule, the per-day plan limit and
-- on-behalf plan creation (20261219100200_p2_social).
begin;
select plan(84);
-- The seed raises the abuse limits for e2e; tests use the production defaults.
update public.app_settings set rate_limits = '{}'::jsonb;

select tests.create_user('so_host', 'female');
select tests.create_user('so_a', 'female');
select tests.create_user('so_b', 'female');
select tests.create_user('so_c', 'female');
select tests.create_user('so_out', 'female');
select tests.create_user('so_m', 'male');
select tests.create_user('so_hidden', 'female');
select tests.create_user('so_admin', 'male', 'admin');
select tests.create_user('so_mod', 'male', 'moderator');
select tests.create_user('so_rel', 'male');
select tests.create_user('so_amb', 'male', 'ambassador');
select tests.create_user('so_vhost', 'female');
select tests.create_user('so_spam', 'male');
update public.profiles set is_verified_host = true where id = tests.user_id('so_vhost');
update public.profiles set hide_from_men = true where id = tests.user_id('so_hidden');

-- ======================================== confirm_plan =========================================
select tests.create_plan('SO soon', 'so_host', 'family', p_starts_at => now() + interval '1 day');
select tests.add_member('SO soon', 'so_a', 'approved');
select tests.add_member('SO soon', 'so_b', 'requested');
select tests.authenticate_as('so_a');
select isnt((public.confirm_plan(tests.plan_id('SO soon'))).confirmed_at, null, 'confirm_plan: an approved member confirms');
select tests.authenticate_as('so_b');
select throws_ok(format($$ select public.confirm_plan(%L) $$, tests.plan_id('SO soon')), 'P0002', 'membership_not_found',
  'confirm_plan: a requested member cannot confirm');
select tests.authenticate_as('so_out');
select throws_ok(format($$ select public.confirm_plan(%L) $$, tests.plan_id('SO soon')), 'P0002', 'membership_not_found',
  'confirm_plan: outsiders cannot confirm');

-- ======================================== mark_attendance ======================================
select tests.clear_authentication();
select tests.create_plan('SO played', 'so_host', 'family', p_starts_at => now() - interval '3 hours');
select tests.add_member('SO played', 'so_a', 'approved');
select tests.add_member('SO played', 'so_b', 'approved');
select tests.add_member('SO played', 'so_c', 'waitlisted');
select tests.create_plan('SO future', 'so_host', 'family');
select tests.add_member('SO future', 'so_a', 'approved');
select tests.create_plan('SO old', 'so_host', 'family', p_starts_at => now() - interval '20 days');
select tests.add_member('SO old', 'so_a', 'approved');

select tests.authenticate_as('so_host');
select is(public.mark_attendance(tests.plan_id('SO played'), array[tests.user_id('so_a')], true), 1,
  'mark_attendance: host marks an attendee');
select is(public.mark_attendance(tests.plan_id('SO played'), array[tests.user_id('so_b')], false), 1,
  'mark_attendance: host marks a no-show');
select throws_ok(format($$ select public.mark_attendance(%L, array[%L]::uuid[], true) $$,
  tests.plan_id('SO played'), tests.user_id('so_c')), 'P0002', 'member_not_found',
  'mark_attendance: only approved members can be marked');
select throws_ok(format($$ select public.mark_attendance(%L, array[%L]::uuid[], true) $$,
  tests.plan_id('SO future'), tests.user_id('so_a')), 'P0001', 'plan_not_started',
  'mark_attendance: not before the start');
select throws_ok(format($$ select public.mark_attendance(%L, array[%L]::uuid[], true) $$,
  tests.plan_id('SO old'), tests.user_id('so_a')), 'P0001', 'attendance_closed',
  'mark_attendance: closed 14 days after the end');
select throws_ok(format($$ select public.mark_attendance(%L, '{}'::uuid[], true) $$, tests.plan_id('SO played')),
  '22023', 'invalid_input', 'mark_attendance: needs at least one id');
select tests.authenticate_as('so_a');
select throws_ok(format($$ select public.mark_attendance(%L, array[%L]::uuid[], false) $$,
  tests.plan_id('SO played'), tests.user_id('so_b')), 'P0002', 'plan_not_found',
  'mark_attendance: members cannot mark others');
select tests.authenticate_as('so_admin');
select is(public.mark_attendance(tests.plan_id('SO played'), array[tests.user_id('so_b')], false), 1,
  'mark_attendance: admins can mark');
select tests.clear_authentication();
select is((select reliability_score from public.profiles where id = tests.user_id('so_a')), 100.00::numeric,
  'reliability: attended once -> 100 (+2, clamped)');
select is((select reliability_score from public.profiles where id = tests.user_id('so_b')), 85.00::numeric,
  'reliability: one no-show -> 85');
select is((select reliability_score from public.profiles where id = tests.user_id('so_out')), null,
  'reliability: no history -> NULL ("New")');

-- ======================================== reliability formula ==================================
-- so_rel: attended, no-show, attended, late cancel, in start order -> 100, 85, 87, 82.
select tests.create_plan('REL 1', 'so_host', 'family', p_starts_at => now() - interval '10 days');
select tests.create_plan('REL 2', 'so_host', 'family', p_starts_at => now() - interval '9 days');
select tests.create_plan('REL 3', 'so_host', 'family', p_starts_at => now() - interval '8 days');
select tests.create_plan('REL 4', 'so_host', 'family', p_starts_at => now() + interval '1 hour');
select tests.add_member('REL 1', 'so_rel', 'approved');
select tests.add_member('REL 2', 'so_rel', 'approved');
select tests.add_member('REL 3', 'so_rel', 'approved');
select tests.add_member('REL 4', 'so_rel', 'approved');
update public.plan_members set attended = true where id = tests.member_id('REL 3', 'so_rel');
update public.plan_members set attended = false where id = tests.member_id('REL 2', 'so_rel');
update public.plan_members set attended = true where id = tests.member_id('REL 1', 'so_rel');
select is((select reliability_score from public.profiles where id = tests.user_id('so_rel')), 87.00::numeric,
  'reliability: applied in plan start order, not marking order (100 -> 85 -> 87)');
select tests.authenticate_as('so_rel');
select is((public.cancel_membership(tests.plan_id('REL 4'), 'sick')).late_cancel, true,
  'late cancel: an approved member leaving within 2 hours of the start is flagged');
select is((select reliability_score from public.profiles where id = auth.uid()), 82.00::numeric,
  'reliability: late cancel -5 -> 82');
select is(public.recalc_reliability(auth.uid()), 82.00::numeric, 'recalc_reliability: the user can recompute their own');
select throws_ok(format($$ select public.recalc_reliability(%L) $$, tests.user_id('so_a')), '42501', 'forbidden',
  'recalc_reliability: not for someone else');
select tests.clear_authentication();
select tests.create_plan('REL far', 'so_host', 'family', p_starts_at => now() + interval '5 hours');
select tests.add_member('REL far', 'so_a', 'approved');
select tests.add_member('REL far', 'so_b', 'requested');
select tests.authenticate_as('so_a');
select is((public.cancel_membership(tests.plan_id('REL far'), null)).late_cancel, false,
  'late cancel: more than 2 hours before the start is not late');
select tests.authenticate_as('so_b');
select is((public.cancel_membership(tests.plan_id('REL far'), null)).late_cancel, false,
  'late cancel: withdrawing a request is never a late cancel');
select tests.clear_authentication();
-- Clamp at 0: seven no-shows.
select tests.create_plan('NS ' || n, 'so_host', 'family', p_starts_at => now() - make_interval(days => 30 + n))
from generate_series(1, 7) n;
select tests.add_member('NS ' || n, 'so_spam', 'approved') from generate_series(1, 7) n;
update public.plan_members set attended = false
 where user_id = tests.user_id('so_spam') and plan_id in (select id from public.plans where title like 'NS %');
select is((select reliability_score from public.profiles where id = tests.user_id('so_spam')), 0.00::numeric,
  'reliability: clamped at 0');
select tests.authenticate_as('so_rel');
select throws_ok($$ update public.profiles set reliability_score = 100 where id = auth.uid() $$, '42501', 'protected_column',
  'reliability: users cannot set their own score');

-- ======================================== crews ================================================
select tests.clear_authentication();
select tests.create_plan('CR source', 'so_host', 'family', p_status => 'completed', p_starts_at => now() - interval '1 day');
select tests.add_member('CR source', 'so_a', 'approved');
select tests.add_member('CR source', 'so_b', 'approved');
select tests.add_member('CR source', 'so_c', 'approved');
update public.plan_members set attended = true where id = tests.member_id('CR source', 'so_a');
update public.plan_members set attended = false where id = tests.member_id('CR source', 'so_b');
insert into public.blocks (blocker_id, blocked_id) values (tests.user_id('so_c'), tests.user_id('so_a'));

select tests.authenticate_as('so_b');
select throws_ok(format($$ select public.create_crew_from_plan(%L) $$, tests.plan_id('CR source')), '42501', 'not_eligible',
  'create_crew_from_plan: a no-show cannot start a crew');
select tests.authenticate_as('so_out');
select throws_ok(format($$ select public.create_crew_from_plan(%L) $$, tests.plan_id('CR source')), 'P0002', 'plan_not_found',
  'create_crew_from_plan: outsiders cannot');
select tests.authenticate_as('so_a');
select throws_ok(format($$ select public.create_crew_from_plan(%L) $$, tests.plan_id('SO future')), 'P0001', 'invalid_state',
  'create_crew_from_plan: not before the plan has started');
select is((public.create_crew_from_plan(tests.plan_id('CR source'), '  Sunday   ballers ')).name, 'Sunday ballers',
  'create_crew_from_plan: a participant creates a crew (name tidied)');
select is((select count(*)::int from public.crew_members cm join public.crews c on c.id = cm.crew_id
            where c.created_from_plan_id = tests.plan_id('CR source')), 2,
  'crews: members are the caller and the host (no-show and blocked people left out)');
select tests.authenticate_as('so_host');
select is((public.create_crew_from_plan(tests.plan_id('CR source'))).name, 'Sunday ballers',
  'create_crew_from_plan: one crew per plan (a second tap returns it)');
select is((select count(*)::int from public.crews), 1, 'crews: members can read the crew');
select is((select count(*)::int from public.crew_members), 2, 'crew_members: members see each other');
select is(tests.rows_affected($$ update public.crews set name = 'Renamed' $$), 0, 'crews: only the owner renames');
select isnt((select id from public.notifications where user_id = auth.uid() and type = 'crew_invite' limit 1), null,
  'crews: added members get crew_invite');
select tests.authenticate_as('so_out');
select is((select count(*)::int from public.crews), 0, 'crews: outsiders see nothing');
select is((select count(*)::int from public.crew_members), 0, 'crew_members: outsiders see nothing');
select tests.authenticate_as('so_c');
select is((select count(*)::int from public.crews), 0, 'crews: someone blocked with the creator is not in it');
select tests.authenticate_as('so_mod');
select is((select count(*)::int from public.crews), 1, 'crews: moderators can read crews');
select tests.authenticate_as('so_a');
select is(tests.rows_affected($$ update public.crews set name = 'Renamed' $$), 1, 'crews: the owner can rename');
select throws_ok($$ update public.crews set owner_id = null $$, '42501', null, 'crews: only the name is editable');
select throws_ok($$ insert into public.crew_members (crew_id, user_id) select id, auth.uid() from public.crews $$,
  '42501', null, 'crew_members: no direct inserts');
-- Crew plans: members may set crew_id; publishing invites the crew.
select lives_ok($$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, status, crew_id)
  select auth.uid(), (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
         'CR next', now() + interval '4 days', 6, 'family', 'published', c.id from public.crews c $$,
  'crew plan: a crew member can create a plan for the crew');
select tests.clear_authentication();
select is((select count(*)::int from public.notifications n
            where n.user_id = tests.user_id('so_host') and n.type = 'crew_invite' and n.payload ? 'plan_id'), 1,
  'crew plan: publishing it sends crew_invite (with plan_id) to the crew');
select tests.authenticate_as('so_a');
select is(tests.rows_affected('delete from public.crew_members where user_id = auth.uid()'), 1, 'crew_members: the owner can leave');
select tests.authenticate_as('so_host');
select is((select owner_id from public.crews), tests.user_id('so_host'), 'crews: ownership passes to the remaining member');
select is((select role::text from public.crew_members where user_id = auth.uid()), 'owner', 'crew_members: ... with the owner role');

-- ======================================== follows ==============================================
select tests.clear_authentication();
select tests.create_plan('FO meet', 'so_host', 'family', p_starts_at => now() - interval '2 days', p_status => 'completed');
select tests.add_member('FO meet', 'so_m', 'approved');
select tests.add_member('FO meet', 'so_hidden', 'approved');
select tests.add_member('FO meet', 'so_c', 'approved');
select tests.authenticate_as('so_m');
select lives_ok(format($$ insert into public.follows (follower_id, followee_id) values (auth.uid(), %L) $$, tests.user_id('so_host')),
  'follows: follow someone you met in a plan');
select throws_ok(format($$ insert into public.follows (follower_id, followee_id) values (auth.uid(), %L) $$, tests.user_id('so_hidden')),
  '42501', null, 'follows: a man cannot follow a woman with hide_from_men');
select throws_ok(format($$ insert into public.follows (follower_id, followee_id) values (auth.uid(), %L) $$, tests.user_id('so_out')),
  '42501', null, 'follows: not someone you never met');
select throws_ok(format($$ insert into public.follows (follower_id, followee_id) values (%L, %L) $$,
  tests.user_id('so_c'), tests.user_id('so_host')), '42501', null, 'follows: not on someone else''s behalf');
select tests.authenticate_as('so_c');
select lives_ok(format($$ insert into public.follows (follower_id, followee_id) values (auth.uid(), %L) $$, tests.user_id('so_hidden')),
  'follows: a woman can follow a woman with hide_from_men');
select throws_ok(format($$ insert into public.follows (follower_id, followee_id) values (auth.uid(), %L) $$, tests.user_id('so_a')),
  '42501', null, 'follows: not across a block');
select tests.authenticate_as('so_host');
select is((select count(*)::int from public.follows), 1, 'follows: the followee sees their follower');
select isnt((select id from public.notifications where user_id = auth.uid() and type = 'new_follower' limit 1), null,
  'follows: new_follower notification');
select tests.authenticate_as('so_out');
select is((select count(*)::int from public.follows), 0, 'follows: others see nothing');
select tests.authenticate_as('so_host');
select is(tests.rows_affected('delete from public.follows'), 1, 'follows: the followee can remove a follower');

-- ======================================== ratings ==============================================
select tests.clear_authentication();
insert into public.plans (host_id, category_id, city_id, title, starts_at, ends_at, capacity, audience, status)
values (tests.user_id('so_host'), (select id from public.categories where slug = 'sports'),
        (select id from public.cities where slug = 'lahore'), 'RA done', now() - interval '5 hours',
        now() - interval '3 hours', 10, 'family', 'completed');
select tests.add_member('RA done', 'so_a', 'approved');
select tests.add_member('RA done', 'so_b', 'approved');
select tests.add_member('RA done', 'so_c', 'requested');
update public.plan_members set attended = false where id = tests.member_id('RA done', 'so_b');
select tests.add_member('SO future', 'so_b', 'approved');

select tests.authenticate_as('so_a');
select lives_ok(format($$ insert into public.ratings (plan_id, rater_id, score, comment) values (%L, auth.uid(), 5, '  Great  ') $$,
  tests.plan_id('RA done')), 'ratings: a participant rates a finished plan');
select is((select comment from public.ratings), 'Great', 'ratings: owner reads their rating (comment trimmed)');
select throws_ok(format($$ insert into public.ratings (plan_id, rater_id, score) values (%L, auth.uid(), 4) $$,
  tests.plan_id('RA done')), '23505', null, 'ratings: once per plan');
select is(tests.rows_affected('update public.ratings set score = 4'), 1, 'ratings: the rater can change their score');
select throws_ok(format($$ update public.ratings set plan_id = %L $$, tests.plan_id('SO soon')), '42501', null,
  'ratings: plan_id cannot change');
select throws_ok(format($$ insert into public.ratings (plan_id, rater_id, score) values (%L, auth.uid(), 6) $$,
  tests.plan_id('SO played')), '23514', null, 'ratings: score is 1..5');
select tests.authenticate_as('so_b');
select throws_ok(format($$ insert into public.ratings (plan_id, rater_id, score) values (%L, auth.uid(), 1) $$,
  tests.plan_id('RA done')), '42501', null, 'ratings: a no-show cannot rate');
select throws_ok(format($$ insert into public.ratings (plan_id, rater_id, score) values (%L, auth.uid(), 3) $$,
  tests.plan_id('SO future')), '42501', null, 'ratings: not before the plan ends');
select is((select count(*)::int from public.ratings), 0, 'ratings: others'' ratings are not readable');
select tests.authenticate_as('so_c');
select throws_ok(format($$ insert into public.ratings (plan_id, rater_id, score) values (%L, auth.uid(), 3) $$,
  tests.plan_id('RA done')), '42501', null, 'ratings: a requested (not approved) member cannot rate');
select tests.authenticate_as('so_a');
select throws_ok(format($$ insert into public.ratings (plan_id, rater_id, score) values (%L, auth.uid(), 3) $$,
  tests.plan_id('SO old')), '42501', null, 'ratings: closed 14 days after the end');
select throws_ok(format($$ select * from public.get_plan_rating_summary(%L) $$, tests.plan_id('RA done')), 'P0002', 'plan_not_found',
  'get_plan_rating_summary: not for members');
select tests.authenticate_as('so_host');
select is((select count(*)::int from public.ratings), 0, 'ratings: the host cannot read rows (raters stay anonymous)');
select is((select (ratings_count, average_score) from public.get_plan_rating_summary(tests.plan_id('RA done'))), (1, 4.00::numeric),
  'get_plan_rating_summary: the host gets count and average');
select is((select comments from public.get_plan_rating_summary(tests.plan_id('RA done'))), array['Great'],
  'get_plan_rating_summary: ... and comments without raters');
select tests.authenticate_as('so_mod');
select is((select count(*)::int from public.ratings), 1, 'ratings: moderators can read ratings');
select tests.authenticate_as_anon();
select throws_ok($$ select count(*) from public.ratings $$, '42501', null, 'ratings: anon has no access');

-- ======================================== multi-day ============================================
select tests.authenticate_as('so_a');
select throws_ok($$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, is_multi_day)
  values (auth.uid(), (select id from public.categories where slug = 'travel-trips'), (select id from public.cities where slug = 'lahore'),
          'MD trip', now() + interval '3 days', 6, 'family', true) $$,
  '42501', 'verified_host_required', 'multi-day: an unverified host cannot create one');
select throws_ok($$ insert into public.plans (host_id, category_id, city_id, title, starts_at, ends_at, capacity, audience)
  values (auth.uid(), (select id from public.categories where slug = 'travel-trips'), (select id from public.cities where slug = 'lahore'),
          'MD sneaky', now() + interval '3 days', now() + interval '5 days', 6, 'family') $$,
  '42501', 'verified_host_required', 'multi-day: longer than 24 hours counts as multi-day');
select lives_ok($$ insert into public.plans (host_id, category_id, city_id, title, starts_at, ends_at, capacity, audience)
  values (auth.uid(), (select id from public.categories where slug = 'travel-trips'), (select id from public.cities where slug = 'lahore'),
          'Day trip', now() + interval '3 days', now() + interval '3 days 10 hours', 6, 'family') $$,
  'multi-day: a same-day plan needs no verification');
select throws_ok($$ update public.plans set is_multi_day = true where title = 'Day trip' $$, '42501', 'verified_host_required',
  'multi-day: cannot switch a plan to multi-day without verification');
select tests.authenticate_as('so_vhost');
select lives_ok($$ insert into public.plans (host_id, category_id, city_id, title, starts_at, ends_at, capacity, audience)
  values (auth.uid(), (select id from public.categories where slug = 'travel-trips'), (select id from public.cities where slug = 'lahore'),
          'MD verified', now() + interval '3 days', now() + interval '6 days', 6, 'family') $$,
  'multi-day: a verified host can create one');
select is((select is_multi_day from public.plans where title = 'MD verified'), true, 'multi-day: the flag is set from the dates');

-- ======================================== plans per day ========================================
select tests.authenticate_as('so_spam');
select lives_ok($$
  insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
  select auth.uid(), (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
         'Spam ' || n, now() + interval '2 days', 5, 'men_only'
  from generate_series(1, 10) n $$, 'plan limit: 10 plans in a day are fine');
select throws_ok($$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
  values (auth.uid(), (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
          'Spam 11', now() + interval '2 days', 5, 'men_only') $$,
  'PT429', 'rate_limited', 'plan limit: the 11th plan in a day is refused');

-- ======================================== on behalf ============================================
select tests.authenticate_as('so_amb');
select lives_ok(format($$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, status)
  values (%L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
          'Amb plan', now() + interval '2 days', 5, 'women_only', 'draft') $$, tests.user_id('so_vhost')),
  'on behalf: an ambassador creates a plan for a verified host (her audience rules)');
select throws_ok(format($$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
  values (%L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
          'Amb unverified', now() + interval '2 days', 5, 'family') $$, tests.user_id('so_a')),
  '42501', null, 'on behalf: not for an unverified host');
select tests.authenticate_as('so_a');
select throws_ok(format($$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
  values (%L, (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
          'User on behalf', now() + interval '2 days', 5, 'family') $$, tests.user_id('so_vhost')),
  '42501', null, 'on behalf: regular users cannot');
select tests.clear_authentication();
select is((select count(*)::int from public.audit_log where action = 'plan.create_on_behalf' and actor_id = tests.user_id('so_amb')), 1,
  'on behalf: audited');

select * from finish();
rollback;
