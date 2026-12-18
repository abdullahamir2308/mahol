-- Audience and hide_from_men on every Phase 2 read path (docs/00-overview.md §3.5). Each gendered
-- plan also has a stale approved row for someone of the other gender (e.g. after an admin
-- corrected a gender): it must never open chat, ratings, follows, crews, confirmations, share links
-- or notifications for that plan. hide_from_men still hides women from men through the new profile
-- connections (follows, crews).
begin;
select plan(23);
-- The seed raises the abuse limits for e2e; tests use the production defaults.
update public.app_settings set rate_limits = '{}'::jsonb;

select tests.create_user('au_host_m', 'male');
select tests.create_user('au_m', 'male');
select tests.create_user('au_f_stale', 'female');
select tests.create_user('au_host_f', 'female');
select tests.create_user('au_f', 'female');
select tests.create_user('au_m_stale', 'male');
select tests.create_user('au_hidden', 'female');
select tests.create_user('au_m2', 'male');

-- men_only plan with a stale woman; women_only plan with a stale man. Both finished yesterday.
select tests.create_plan('AU men', 'au_host_m', 'men_only', p_status => 'completed', p_starts_at => now() - interval '1 day');
select tests.add_member('AU men', 'au_m', 'approved');
insert into public.plan_members (plan_id, user_id, role, status, attended)
values (tests.plan_id('AU men'), tests.user_id('au_f_stale'), 'member', 'approved', true);
select tests.create_plan('AU women', 'au_host_f', 'women_only', p_status => 'completed', p_starts_at => now() - interval '1 day');
select tests.add_member('AU women', 'au_f', 'approved');
insert into public.plan_members (plan_id, user_id, role, status, attended)
values (tests.plan_id('AU women'), tests.user_id('au_m_stale'), 'member', 'approved', true);
-- An upcoming women_only plan (confirmations, share links).
select tests.create_plan('AU women next', 'au_host_f', 'women_only', p_starts_at => now() + interval '2 days');
insert into public.plan_members (plan_id, user_id, role, status)
values (tests.plan_id('AU women next'), tests.user_id('au_m_stale'), 'member', 'approved');
-- A family plan with a hide_from_men woman (crews and follows across genders).
select tests.create_plan('AU family', 'au_host_f', 'family', p_status => 'completed', p_starts_at => now() - interval '1 day');
select tests.add_member('AU family', 'au_m2', 'approved');
select tests.add_member('AU family', 'au_hidden', 'approved');
update public.profiles set hide_from_men = true where id = tests.user_id('au_hidden');

insert into public.messages (plan_id, sender_id, body) values
  (tests.plan_id('AU men'), tests.user_id('au_m'), 'men chat'),
  (tests.plan_id('AU women'), tests.user_id('au_f'), 'women chat');

-- ======================================== chat =================================================
select tests.authenticate_as('au_m_stale');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('AU women')), 0, 'chat: women_only chat never readable by a man');
select throws_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'x') $$, tests.plan_id('AU women')),
  '42501', null, 'chat: ... nor writable');
select tests.authenticate_as('au_f_stale');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('AU men')), 0, 'chat: men_only chat never readable by a woman');
select throws_ok(format($$ insert into public.messages (plan_id, body) values (%L, 'x') $$, tests.plan_id('AU men')),
  '42501', null, 'chat: ... nor writable');

-- ======================================== ratings ==============================================
select tests.authenticate_as('au_m_stale');
select throws_ok(format($$ insert into public.ratings (plan_id, rater_id, score) values (%L, auth.uid(), 5) $$, tests.plan_id('AU women')),
  '42501', null, 'ratings: a man cannot rate a women_only plan');
select tests.authenticate_as('au_f_stale');
select throws_ok(format($$ insert into public.ratings (plan_id, rater_id, score) values (%L, auth.uid(), 5) $$, tests.plan_id('AU men')),
  '42501', null, 'ratings: a woman cannot rate a men_only plan');
select tests.authenticate_as('au_f');
select lives_ok(format($$ insert into public.ratings (plan_id, rater_id, score) values (%L, auth.uid(), 5) $$, tests.plan_id('AU women')),
  'ratings: control, a woman rates the women_only plan');

-- ======================================== follows ==============================================
select tests.authenticate_as('au_m_stale');
select throws_ok(format($$ insert into public.follows (follower_id, followee_id) values (auth.uid(), %L) $$, tests.user_id('au_f')),
  '42501', null, 'follows: a women_only plan is no connection for a man');
select tests.authenticate_as('au_m2');
select throws_ok(format($$ insert into public.follows (follower_id, followee_id) values (auth.uid(), %L) $$, tests.user_id('au_hidden')),
  '42501', null, 'follows: hide_from_men, even after a shared family plan');

-- ======================================== crews and profiles ===================================
select tests.authenticate_as('au_m_stale');
select throws_ok(format($$ select public.create_crew_from_plan(%L) $$, tests.plan_id('AU women')), 'P0002', 'plan_not_found',
  'crews: a man cannot start a crew from a women_only plan');
select tests.authenticate_as('au_f');
select lives_ok(format($$ select public.create_crew_from_plan(%L) $$, tests.plan_id('AU women')), 'crews: control, a woman can');
select tests.clear_authentication();
select is((select count(*)::int from public.crew_members cm join public.crews c on c.id = cm.crew_id
            where c.created_from_plan_id = tests.plan_id('AU women') and cm.user_id = tests.user_id('au_m_stale')), 0,
  'crews: the stale man is not added to a women_only plan''s crew');
select tests.authenticate_as('au_host_f');
select lives_ok(format($$ select public.create_crew_from_plan(%L) $$, tests.plan_id('AU family')), 'crews: a family plan''s crew');
select tests.authenticate_as('au_m2');
select is((select count(*)::int from public.crew_members where user_id = tests.user_id('au_hidden')), 1,
  'crews: crew-mates see each other''s membership rows');
select is((select count(*)::int from public.get_public_profiles(array[tests.user_id('au_hidden')])), 0,
  'profiles: a crew connection still respects hide_from_men');
select tests.authenticate_as('au_f');
select is((select count(*)::int from public.get_public_profiles(array[tests.user_id('au_m_stale')])), 0,
  'profiles: no connection through a women_only plan the man shouldn''t be in');

-- ======================================== confirm and share ====================================
select tests.authenticate_as('au_m_stale');
select throws_ok(format($$ select public.confirm_plan(%L) $$, tests.plan_id('AU women next')), 'P0002', 'membership_not_found',
  'confirm_plan: a man cannot confirm a women_only plan');
select throws_ok(format($$ select * from public.create_family_link(%L) $$, tests.plan_id('AU women next')), 'P0002', 'plan_not_found',
  'create_family_link: a man cannot share a women_only plan');
select throws_ok(format($$ select public.report_content('plan', %L, 'spam') $$, tests.plan_id('AU women next')), 'P0002', 'target_not_found',
  'report_content: a man cannot probe a women_only plan');

-- ======================================== notifications ========================================
select tests.clear_authentication();
select private.run_plan_reminders(now() + interval '1 day 1 hour');
update public.plans set title = 'AU women next (moved)' where id = tests.plan_id('AU women next');
update public.plans set status = 'cancelled' where id = tests.plan_id('AU women next');
select is((select count(*)::int from public.notifications where user_id = tests.user_id('au_m_stale')), 0,
  'notifications: a man gets nothing about women_only plans (reminders, updates, cancellation, chat)');
select is((select count(*)::int from public.notifications where user_id = tests.user_id('au_f_stale')), 0,
  'notifications: a woman gets nothing about men_only plans');
select ok(not exists (select 1 from public.notifications n
                      where n.user_id <> tests.user_id('au_host_f')
                        and n.payload ->> 'plan_title' like 'AU women%'
                        and n.user_id not in (select id from public.profiles where gender = 'female')),
  'notifications: no women_only plan title in anyone else''s payload');
select tests.authenticate_as('au_m_stale');
select is((select count(*)::int from public.notifications), 0, 'notifications: and the man''s own list is empty');

select * from finish();
rollback;
