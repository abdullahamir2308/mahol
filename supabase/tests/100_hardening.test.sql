-- PR #3 review hardening: inactive users lose RLS access, public_profiles onboarding rules,
-- crew_id, decide_request timing, and the listed test gaps.
begin;
select plan(55);

select tests.create_user('host', 'female');
select tests.create_user('admin', 'male', 'admin');
select tests.create_user('active_f', 'female');
select tests.create_user('susp_f', 'female');
select tests.create_user('banned_m', 'male');
select tests.create_user('deleted_f', 'female');
select tests.create_user('host_banned', 'male');
select tests.create_user('host_susp', 'female');
select tests.create_user('male', 'male');
select tests.create_user('female', 'female');

select tests.create_plan('Family P', 'host', 'family', p_capacity => 6);
select tests.add_member('Family P', 'active_f', 'approved');
select tests.add_member('Family P', 'susp_f', 'approved');
select tests.add_member('Family P', 'banned_m', 'approved');
select tests.add_member('Family P', 'deleted_f', 'approved');
select tests.create_plan('Banned host plan', 'host_banned', 'family');
select tests.create_plan('Banned host draft', 'host_banned', 'family', p_status => 'draft');
select tests.create_plan('Banned host bare', 'host_banned', 'family');
delete from public.plan_private where plan_id = tests.plan_id('Banned host bare');
select tests.create_plan('Suspended host plan', 'host_susp', 'family');

update public.profiles set status = 'suspended' where id in (tests.user_id('susp_f'), tests.user_id('host_susp'));
update public.profiles set status = 'banned' where id in (tests.user_id('banned_m'), tests.user_id('host_banned'));
update public.profiles set deleted_at = now() where id = tests.user_id('deleted_f');

-- ======================================== 1. inactive callers lose access ======================
select tests.authenticate_as('active_f');
select is((select count(*)::int from public.plans where id = tests.plan_id('Family P')), 1, 'control: active member sees the plan');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Family P')), 1, 'control: active member sees the meeting point');
select ok((select private.is_approved_member(tests.plan_id('Family P'))), 'control: is_approved_member true for an active member');

select tests.authenticate_as('susp_f');
select is((select count(*)::int from public.plans), 0, 'suspended: plans returns nothing');
select is((select count(*)::int from public.plan_private), 0, 'suspended: plan_private returns nothing');
select is((select count(*)::int from public.plan_members), 0, 'suspended: plan_members returns nothing (not even own row)');
select ok(not (select private.is_approved_member(tests.plan_id('Family P'))), 'suspended: is_approved_member is false');
select ok(not (select private.is_active_caller()), 'suspended: is_active_caller is false');

select tests.authenticate_as('banned_m');
select is((select count(*)::int from public.plans), 0, 'banned: plans returns nothing');
select is((select count(*)::int from public.plan_private), 0, 'banned: plan_private returns nothing');
select is((select count(*)::int from public.plan_members), 0, 'banned: plan_members returns nothing');

select tests.authenticate_as('deleted_f');
select is((select count(*)::int from public.plans), 0, 'soft-deleted: plans returns nothing');
select is((select count(*)::int from public.plan_private), 0, 'soft-deleted: plan_private returns nothing');
select is((select count(*)::int from public.plan_members), 0, 'soft-deleted: plan_members returns nothing');

select tests.authenticate_as('host_banned');
select is((select count(*)::int from public.plans where host_id = auth.uid()), 0, 'banned host: cannot see own plans');
select ok(not (select private.is_plan_host(tests.plan_id('Banned host plan'))), 'banned host: is_plan_host is false');
select is(tests.rows_affected($$ update public.plans set title = 'Banned edit' where id = tests.plan_id('Banned host plan') $$), 0,
  'banned host: cannot update own plan');
select is(tests.rows_affected($$ delete from public.plans where id = tests.plan_id('Banned host draft') $$), 0,
  'banned host: cannot delete own draft');
select is(tests.rows_affected($$ update public.plan_private set meeting_point_text = 'x' where plan_id = tests.plan_id('Banned host plan') $$), 0,
  'banned host: cannot update own plan_private');
select is(tests.rows_affected($$ delete from public.plan_private where plan_id = tests.plan_id('Banned host plan') $$), 0,
  'banned host: cannot delete own plan_private');
select throws_ok(
  $$ insert into public.plan_private (plan_id, meeting_point_text) values (tests.plan_id('Banned host bare'), 'x') $$,
  '42501', null, 'banned host: cannot insert plan_private');

select tests.authenticate_as('host_susp');
select is(tests.rows_affected($$ update public.plans set title = 'Suspended edit' where id = tests.plan_id('Suspended host plan') $$), 0,
  'suspended host: cannot update own plan');
select is(tests.rows_affected($$ update public.plan_private set meeting_point_text = 'x' where plan_id = tests.plan_id('Suspended host plan') $$), 0,
  'suspended host: cannot update own plan_private');

select tests.clear_authentication();
select is((select title from public.plans where id = tests.plan_id('Banned host plan')), 'Banned host plan', 'inactive hosts left their plans unchanged');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Banned host plan')), 1, 'inactive host did not delete plan_private');

-- RPCs still let a suspended member leave.
select tests.authenticate_as('susp_f');
select is((public.cancel_membership(tests.plan_id('Family P'), null)).status::text, 'cancelled', 'suspended member can still leave a plan');

-- ======================================== 3. public_profiles onboarding rules ===================
select tests.clear_authentication();
select tests.create_user('viewer_nogender', null, 'user', false);
select tests.create_user('viewer_not18', 'female', 'user', false);
update public.profiles set gender = 'female' where id = tests.user_id('viewer_not18');
select tests.create_user('row_noname', 'female');
update public.profiles set first_name = null where id = tests.user_id('row_noname');
select tests.create_user('row_not18', 'female');
update public.profiles set is_18_confirmed = false where id = tests.user_id('row_not18');
select tests.create_user('row_hidden', 'female');
update public.profiles set hide_from_men = true where id = tests.user_id('row_hidden');
select tests.create_user('admin_nogender', null, 'admin', false);

-- get_public_profiles only returns people the viewer is related to: female hosts a family plan
-- every row below requested, and row_hidden hosts a family plan the man can see.
select tests.create_plan('Profiles P', 'female', 'family');
select tests.add_member('Profiles P', k, 'requested')
from unnest(array['active_f', 'row_noname', 'row_not18', 'susp_f', 'banned_m', 'deleted_f', 'row_hidden']) as k;
select tests.create_plan('Hidden host P', 'row_hidden', 'family');

create function tests.pp_count(p_keys text[])
returns integer language sql set search_path = '' as $$
  select count(*)::int from public.get_public_profiles(
    array(select tests.user_id(k) from unnest(p_keys) as k));
$$;
grant execute on function tests.pp_count(text[]) to authenticated;

select tests.authenticate_as('viewer_nogender');
select is(tests.pp_count(array['active_f', 'female', 'row_hidden']), 0, 'get_public_profiles: viewer without gender sees nothing');
select tests.authenticate_as('viewer_not18');
select is(tests.pp_count(array['active_f', 'female', 'row_hidden']), 0, 'get_public_profiles: viewer without 18+ confirmation sees nothing');
select tests.authenticate_as('susp_f');
select is(tests.pp_count(array['active_f', 'female', 'host']), 0, 'get_public_profiles: suspended viewer sees nothing');
select tests.authenticate_as('banned_m');
select is(tests.pp_count(array['active_f', 'female', 'host']), 0, 'get_public_profiles: banned viewer sees nothing');

select tests.authenticate_as('female');
select is(tests.pp_count(array['active_f']), 1, 'get_public_profiles: active onboarded row visible');
select is(tests.pp_count(array['row_noname']), 0, 'get_public_profiles: row without first_name hidden');
select is(tests.pp_count(array['row_not18']), 0, 'get_public_profiles: row without 18+ confirmation hidden');
select is(tests.pp_count(array['susp_f']), 0, 'get_public_profiles: suspended row hidden');
select is(tests.pp_count(array['banned_m']), 0, 'get_public_profiles: banned row hidden');
select is(tests.pp_count(array['deleted_f']), 0, 'get_public_profiles: deleted row hidden');
select is(tests.pp_count(array['row_hidden']), 1, 'get_public_profiles: hide_from_men row visible to a woman');
select tests.authenticate_as('male');
select is(tests.pp_count(array['row_hidden']), 0, 'get_public_profiles: hide_from_men host hidden from a man who can see her plan');
select tests.authenticate_as('admin_nogender');
select is(tests.pp_count(array['row_hidden']), 1, 'get_public_profiles: active admin needs no onboarding');

-- ======================================== 6. crew_id ===========================================
-- Phase 2 (crews exist): a crew_id the caller isn't a member of is refused instead of nulled
-- (20261219100200_p2_social; crew members are tested in 150_social).
select tests.authenticate_as('female');
select throws_ok(
  $$ insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, crew_id)
     values (auth.uid(), (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
             'Crew plan', now() + interval '2 days', 5, 'family', gen_random_uuid()) $$,
  'P0002', 'crew_not_found', 'crew_id: API insert with a crew the caller is not in is refused');
insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
values (auth.uid(), (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'),
        'Crew plan', now() + interval '2 days', 5, 'family');
select throws_ok($$ update public.plans set crew_id = gen_random_uuid() where title = 'Crew plan' $$,
  'P0002', 'crew_not_found', 'crew_id: API update to a crew the caller is not in is refused');
select is((select crew_id from public.plans where title = 'Crew plan'), null, '... and crew_id stays NULL');

-- ======================================== 8. decide_request after start ========================
select tests.clear_authentication();
select tests.create_plan('Soon', 'host', 'family');
select tests.add_member('Soon', 'female', 'requested');
select tests.add_member('Soon', 'male', 'requested');
update public.plans set starts_at = now() - interval '1 minute' where id = tests.plan_id('Soon');
select tests.authenticate_as('host');
select throws_ok($$ select public.decide_request(tests.member_id('Soon', 'female'), true) $$, 'P0001', 'plan_started',
  'decide_request: cannot approve once the plan has started');
select is((public.decide_request(tests.member_id('Soon', 'male'), false)).status::text, 'declined',
  'decide_request: declining after start is still allowed');

-- ======================================== 12. test gaps ========================================
-- admin and user_interests
select tests.clear_authentication();
insert into public.interests (category_id, slug, name_en, name_ur)
select id, 'test-chess', 'Chess', 'شطرنج' from public.categories where slug = 'sports';
insert into public.user_interests (user_id, interest_id)
select tests.user_id('female'), id from public.interests where slug = 'test-chess';
select tests.authenticate_as('admin');
select lives_ok(
  $$ insert into public.user_interests (user_id, interest_id) select auth.uid(), id from public.interests where slug = 'test-chess' $$,
  'user_interests: admin can insert their own');
select throws_ok(
  $$ insert into public.user_interests (user_id, interest_id) select tests.user_id('male'), id from public.interests where slug = 'test-chess' $$,
  '42501', null, 'user_interests: admin cannot insert for someone else');
select is(tests.rows_affected($$ delete from public.user_interests where user_id = tests.user_id('female') $$), 1,
  'user_interests: admin can delete someone else''s (moderation)');

-- cancelled / declined members lose the meeting point
select tests.clear_authentication();
select tests.create_plan('Meet', 'host', 'family');
select tests.add_member('Meet', 'female', 'approved');
select tests.add_member('Meet', 'male', 'approved');
update public.plan_members set status = 'cancelled' where id = tests.member_id('Meet', 'female');
update public.plan_members set status = 'declined' where id = tests.member_id('Meet', 'male');
select tests.authenticate_as('female');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Meet')), 0, 'cancelled member loses plan_private');
select tests.authenticate_as('male');
select is((select count(*)::int from public.plan_private where plan_id = tests.plan_id('Meet')), 0, 'declined member loses plan_private');

-- promote_waitlist skips a waitlisted user whose gender no longer matches
select tests.clear_authentication();
select tests.create_user('w1', 'female');
select tests.create_user('w2', 'female');
select tests.create_user('w3', 'female');
select tests.create_plan('Women one spot', 'host', 'women_only', p_capacity => 1, p_join_mode => 'open');
do $$
declare k text;
begin
  foreach k in array array['w1', 'w2', 'w3'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', tests.user_id(k))::text, true);
    perform public.join_plan(tests.plan_id('Women one spot'));
  end loop;
  perform set_config('request.jwt.claims', '', true);
end;
$$;
update public.profiles set gender = 'male' where id = tests.user_id('w2');  -- admin correction
select tests.authenticate_as('w1');
select is((public.cancel_membership(tests.plan_id('Women one spot'), null)).status::text, 'cancelled', 'w1 leaves the women_only plan');
select tests.clear_authentication();
select is(tests.member_status('Women one spot', 'w2'), 'waitlisted', 'promotion skips w2 (gender no longer matches)');
select is(tests.member_status('Women one spot', 'w3'), 'approved', 'promotion picks the next eligible user (w3)');

-- hide_from_men member in a family roster, seen by a male member
select tests.create_plan('Mixed roster', 'host', 'family');
select tests.add_member('Mixed roster', 'row_hidden', 'approved');
select tests.add_member('Mixed roster', 'male', 'approved');
select tests.authenticate_as('male');
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('Mixed roster')), 3,
  'roster: male member sees all approved rows (host, hidden member, self)');
select is(tests.pp_count(array['row_hidden']), 0,
  'roster: ... but the hide_from_men member''s profile is not returned to him');
select tests.authenticate_as('host');
select is(tests.pp_count(array['row_hidden']), 1,
  'roster: a female host does see that profile');

select tests.clear_authentication();
select * from finish();
rollback;
