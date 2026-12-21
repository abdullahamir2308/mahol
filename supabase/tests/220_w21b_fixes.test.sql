-- W2.1b (20261221100000): account deletion through the auth.users cascade, hide_from_men only
-- for women, and list_my_blocks().
begin;
select plan(45);
update public.app_settings set rate_limits = '{}'::jsonb;

-- ======================================== account deletion =====================================
-- auth.admin.deleteUser runs `delete from auth.users` as supabase_auth_admin. The cascade's
-- AFTER triggers fire as that role, which holds USAGE on private (for the Auth hooks) but no
-- EXECUTE on the private helpers. The test session can't become supabase_auth_admin, so a twin
-- role with the same rights on public/private deletes the profile (the first cascade hop): every
-- trigger on profiles and on the tables below it then fires exactly as on the real path. The
-- integration test packages/db/test/integration/account-deletion.test.ts covers the real call.
create role tests_auth_admin_twin nologin noinherit;
grant tests_auth_admin_twin to postgres with set true;
grant usage on schema private to tests_auth_admin_twin;
grant usage on schema tests to tests_auth_admin_twin;
grant select, delete on public.profiles to tests_auth_admin_twin;
create policy tests_twin_all on public.profiles for all to tests_auth_admin_twin using (true);

create function tests.w21b_try_delete(p_id uuid) returns text language plpgsql set search_path = '' as $$
begin
  delete from public.profiles where id = p_id;
  return 'ok';
exception when others then
  return sqlstate || ': ' || sqlerrm;
end;
$$;
create temp table w21b_res (k text primary key, res text) on commit drop;
grant all on w21b_res to public;

select ok(not has_function_privilege('tests_auth_admin_twin', 'private.is_api_role()', 'execute'),
  'deletion: the twin, like supabase_auth_admin, cannot execute private helpers');
select ok(not has_function_privilege('supabase_auth_admin', 'private.is_api_role()', 'execute')
          and not has_function_privilege('supabase_auth_admin', 'private.audit_admin_row(text, text, jsonb, jsonb)', 'execute'),
  'deletion: no grants were widened for supabase_auth_admin');
select ok(not has_function_privilege('anon', 'private.audit_api_write()', 'execute')
          and not has_function_privilege('anon', 'private.is_api_role()', 'execute'),
  'deletion: anon still has no EXECUTE on the audit trigger or its helper');

select tests.create_user('dl_host', 'female');
select tests.create_user('dl_peer', 'female');
select tests.create_user('dl_m', 'male');
select tests.create_user('dl_mod', 'male', 'moderator');
select tests.create_plan('DL hosted', 'dl_host', 'women_only');
select tests.add_member('DL hosted', 'dl_peer', 'approved');
select tests.create_plan('DL other', 'dl_peer', 'family', p_status => 'completed', p_starts_at => now() - interval '2 days');
select tests.add_member('DL other', 'dl_host', 'approved');
select tests.add_member('DL other', 'dl_mod', 'approved');
insert into public.messages (plan_id, sender_id, kind, body)
values (tests.plan_id('DL other'), tests.user_id('dl_host'), 'user', 'See you there'),
       (tests.plan_id('DL other'), tests.user_id('dl_mod'), 'user', 'On my way');
insert into public.ratings (plan_id, rater_id, score) values (tests.plan_id('DL other'), tests.user_id('dl_host'), 5);
insert into public.follows (follower_id, followee_id) values
  (tests.user_id('dl_host'), tests.user_id('dl_peer')), (tests.user_id('dl_peer'), tests.user_id('dl_host'));
insert into public.blocks (blocker_id, blocked_id) values
  (tests.user_id('dl_host'), tests.user_id('dl_m')), (tests.user_id('dl_m'), tests.user_id('dl_host'));
insert into public.reports (reporter_id, target_type, target_id, reason, status, handled_by, handled_at, resolution_action) values
  (tests.user_id('dl_host'), 'user', tests.user_id('dl_m'), 'harassment', 'actioned', tests.user_id('dl_mod'), now(), 'warn'),
  (tests.user_id('dl_peer'), 'user', tests.user_id('dl_host'), 'spam', 'open', null, null, null);
insert into public.crews (id, name, owner_id, category_id, city_id) values
  ('c0000000-0000-4000-8000-000000000220', 'DL crew', tests.user_id('dl_host'),
   (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'));
insert into public.crew_members (crew_id, user_id, role) values
  ('c0000000-0000-4000-8000-000000000220', tests.user_id('dl_host'), 'owner'),
  ('c0000000-0000-4000-8000-000000000220', tests.user_id('dl_peer'), 'member');
insert into public.family_share_links (token_hash, plan_id, created_by, expires_at)
values (decode(repeat('ab', 32), 'hex'), tests.plan_id('DL other'), tests.user_id('dl_host'), now() + interval '1 day');
insert into public.host_verifications (user_id, cnic_front_path, cnic_back_path, selfie_path)
values (tests.user_id('dl_host'), tests.user_id('dl_host') || '/dlfiles001-front.jpg', tests.user_id('dl_host') || '/dlfiles001-back.jpg', tests.user_id('dl_host') || '/dlfiles001-selfie.jpg');
insert into public.host_verifications (user_id, cnic_front_path, cnic_back_path, selfie_path, status, reviewed_by, reviewed_at)
values (tests.user_id('dl_peer'), tests.user_id('dl_peer') || '/dlfiles001-front.jpg', tests.user_id('dl_peer') || '/dlfiles001-back.jpg',
        tests.user_id('dl_peer') || '/dlfiles001-selfie.jpg', 'approved', tests.user_id('dl_mod'), now());
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
values (tests.user_id('dl_host'), 'https://fcm.googleapis.com/fcm/send/dl220', 'p', 'a');
insert into public.notifications (user_id, type, payload) values (tests.user_id('dl_host'), 'new_follower', '{}');
insert into public.signup_invites (phone, invited_by) values ('+923001112220', tests.user_id('dl_host')),
                                                            ('+923001112221', tests.user_id('dl_mod'));
insert into public.user_interests (user_id, interest_id)
select tests.user_id('dl_host'), id from public.interests limit 1;
select private.write_audit(tests.user_id('dl_mod'), 'test.w21b', 'user', tests.user_id('dl_m'), '{}');

-- PL/pgSQL checks EXECUTE on a helper when it first plans the expression, then reuses the plan
-- for the rest of the transaction. GoTrue's delete is the first use in its transaction; here the
-- fixture above already ran the triggers as postgres. Re-creating every invoker trigger function
-- (same definition, owner and grants) drops those plans, so they are planned again as the twin.
do $$
declare
  v_fn regprocedure;
begin
  for v_fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prorettype = 'trigger'::regtype and not p.prosecdef
  loop
    execute pg_get_functiondef(v_fn);
  end loop;
end;
$$;
select set_config('role', 'tests_auth_admin_twin', true);
insert into w21b_res values ('host', tests.w21b_try_delete(tests.user_id('dl_host')));
insert into w21b_res values ('mod', tests.w21b_try_delete(tests.user_id('dl_mod')));
reset role;

select is((select res from w21b_res where k = 'host'), 'ok',
  'deletion: a host with plans, chat, follows, blocks, reports, crew, links, verification and push is deleted');
select is((select res from w21b_res where k = 'mod'), 'ok',
  'deletion: a moderator who handled reports, reviewed verifications and is in the audit log is deleted');
select is((select count(*)::int from public.profiles where id in (tests.user_id('dl_host'), tests.user_id('dl_mod'))), 0,
  'deletion: both profiles are gone');
select is((select count(*)::int from public.plans where title = 'DL hosted'), 0, 'deletion: hosted plans go with the host');
select is((select count(*)::int from public.plan_members where plan_id = tests.plan_id('DL other')), 1,
  'deletion: memberships elsewhere are removed (only the other host remains)');
select is((select count(*)::int from public.messages where plan_id = tests.plan_id('DL other') and sender_id is null and kind = 'user'), 2,
  'deletion: chat messages stay, sender cleared');
select is((select count(*)::int from public.follows f where tests.user_id('dl_peer') in (f.follower_id, f.followee_id)), 0,
  'deletion: follows both ways removed');
select is((select count(*)::int from public.blocks where tests.user_id('dl_m') in (blocker_id, blocked_id)), 0,
  'deletion: blocks both ways removed');
select is((select count(*)::int from public.reports where reporter_id is null and handled_by is null and reason = 'harassment'), 1,
  'deletion: reports stay, reporter and handler cleared');
select is((select owner_id from public.crews where id = 'c0000000-0000-4000-8000-000000000220'), tests.user_id('dl_peer'),
  'deletion: the crew stays and passes to the remaining member');
select is((select count(*)::int from public.family_share_links where plan_id = tests.plan_id('DL other')), 0,
  'deletion: family links they created are removed');
select is((select reviewed_by from public.host_verifications where user_id = tests.user_id('dl_peer')), null,
  'deletion: reviewed verifications stay, reviewer cleared');
select is((select count(*)::int from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/dl220'), 0,
  'deletion: push subscriptions removed');
select is((select count(*)::int from public.signup_invites where phone in ('+923001112220', '+923001112221') and invited_by is null), 2,
  'deletion: invites stay, inviter cleared');
select is((select count(*)::int from public.audit_log where action = 'test.w21b' and actor_id is null), 1,
  'deletion: audit rows stay, actor cleared');
select is((select count(*)::int from public.audit_log where target_type in ('profiles', 'plans', 'plan_private', 'crews', 'signup_invites')
            and created_at = now()), 0,
  'deletion: the cascade is a system write, not an audited admin action');

-- The audit trigger still records API-role admin writes (moved from is_api_role() to an inline check).
select tests.create_user('dl_admin', 'male', 'admin');
select tests.authenticate_as('dl_admin');
update public.categories set sort = sort where slug = 'sports';
update public.categories set name_en = name_en || ' ' where slug = 'sports';
select tests.clear_authentication();
select is((select count(*)::int from public.audit_log where actor_id = tests.user_id('dl_admin') and target_type = 'categories'), 1,
  'audit: an admin''s Data API write is still audited (no-op updates are not)');

-- ======================================== hide_from_men ========================================
select tests.create_user('hm_f', 'female');
select tests.create_user('hm_m', 'male');
select tests.create_user('hm_new', null, p_complete => false);
select ok((select convalidated from pg_constraint where conname = 'profiles_hide_from_men_women_only'),
  'hide_from_men: the constraint is validated');
select tests.authenticate_as('hm_f');
select is(tests.rows_affected('update public.profiles set hide_from_men = true where id = auth.uid()'), 1,
  'hide_from_men: a woman can turn it on');
select is(tests.rows_affected('update public.profiles set hide_from_men = false where id = auth.uid()'), 1,
  'hide_from_men: ... and off');
select tests.authenticate_as('hm_m');
select throws_ok($$ update public.profiles set hide_from_men = true where id = auth.uid() $$, '23514', null,
  'hide_from_men: a man cannot turn it on');
select tests.authenticate_as('hm_new');
select throws_ok($$ update public.profiles set hide_from_men = true where id = auth.uid() $$, '23514', null,
  'hide_from_men: nobody before gender is set');
select tests.clear_authentication();
select throws_ok(format($$ update public.profiles set hide_from_men = true where id = %L $$, tests.user_id('hm_m')),
  '23514', null, 'hide_from_men: enforced for system writes too');
update public.profiles set hide_from_men = true where id = tests.user_id('hm_f');
select throws_ok(format($$ update public.profiles set gender = 'male' where id = %L $$, tests.user_id('hm_f')),
  '23514', null, 'hide_from_men: a profile with it on cannot become non-female');

-- ======================================== list_my_blocks =======================================
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.list_my_blocks()'::regprocedure),
  'list_my_blocks: security definer with an empty search_path');
select tests.create_user('lb_f', 'female');
select tests.create_user('lb_m', 'male');
select tests.create_user('lb_everyone', 'female');
select tests.create_user('lb_hidden', 'female');
select tests.create_user('lb_women', 'female');
select tests.create_user('lb_member', 'male');
select tests.create_user('lb_stranger', 'male');
select tests.create_user('lb_nobody', 'female');
select tests.create_user('lb_banned', 'male');
select tests.create_user('lb_susp', 'female');
update public.profiles set first_name = 'Ayesha', last_initial = 'R', photo_visibility = 'everyone', avatar_path = 'a/everyone.webp'
 where id = tests.user_id('lb_everyone');
update public.profiles set first_name = 'Hina', last_initial = 'S', photo_visibility = 'everyone', avatar_path = 'a/hidden.webp',
       hide_from_men = true where id = tests.user_id('lb_hidden');
update public.profiles set first_name = 'Zara', photo_visibility = 'women', avatar_path = 'a/women.webp' where id = tests.user_id('lb_women');
update public.profiles set first_name = 'Bilal', photo_visibility = 'members', avatar_path = 'a/member.webp' where id = tests.user_id('lb_member');
update public.profiles set first_name = 'Omar', photo_visibility = 'members', avatar_path = 'a/stranger.webp' where id = tests.user_id('lb_stranger');
update public.profiles set first_name = 'Nida', photo_visibility = 'nobody', avatar_path = 'a/nobody.webp' where id = tests.user_id('lb_nobody');
update public.profiles set first_name = 'Kamran', status = 'banned', photo_visibility = 'everyone', avatar_path = 'a/banned.webp'
 where id = tests.user_id('lb_banned');
update public.profiles set status = 'suspended' where id = tests.user_id('lb_susp');
-- lb_f and lb_member were approved together in a family plan.
select tests.create_plan('LB family', 'lb_f', 'family');
select tests.add_member('LB family', 'lb_member', 'approved');
insert into public.blocks (blocker_id, blocked_id, created_at)
select tests.user_id('lb_f'), tests.user_id(k), now() - make_interval(mins => n)
from (values ('lb_everyone', 1), ('lb_hidden', 2), ('lb_women', 3), ('lb_member', 4), ('lb_stranger', 5),
             ('lb_nobody', 6), ('lb_banned', 7)) v(k, n);
insert into public.blocks (blocker_id, blocked_id) values
  (tests.user_id('lb_m'), tests.user_id('lb_hidden')), (tests.user_id('lb_m'), tests.user_id('lb_women')),
  (tests.user_id('lb_susp'), tests.user_id('lb_everyone')), (tests.user_id('lb_everyone'), tests.user_id('lb_m'));

create function tests.lb(p_key text) returns text language sql set search_path = '' as $$
  select coalesce(b.display_name, '-') || '|' || coalesce(b.avatar_path, '-')
  from public.list_my_blocks() b where b.blocked_id = tests.user_id(p_key);
$$;

select tests.authenticate_as('lb_f');
select is((select array_agg(blocked_id order by blocked_at desc) from public.list_my_blocks()),
  array[tests.user_id('lb_everyone'), tests.user_id('lb_hidden'), tests.user_id('lb_women'), tests.user_id('lb_member'),
        tests.user_id('lb_stranger'), tests.user_id('lb_nobody'), tests.user_id('lb_banned')],
  'list_my_blocks: only the caller''s own blocks');
select is((select array_agg(blocked_id) from public.list_my_blocks()),
  (select array_agg(blocked_id order by blocked_at desc) from public.list_my_blocks()), 'list_my_blocks: newest first');
select is((select blocked_at from public.list_my_blocks() where blocked_id = tests.user_id('lb_everyone')),
  (select created_at from public.blocks where blocker_id = tests.user_id('lb_f') and blocked_id = tests.user_id('lb_everyone')),
  'list_my_blocks: blocked_at is when the block was made');
select is(tests.lb('lb_everyone'), 'Ayesha R.|a/everyone.webp', 'list_my_blocks: first name + last initial, photo for everyone');
select is(tests.lb('lb_hidden'), 'Hina S.|a/hidden.webp', 'list_my_blocks: a woman sees a hide_from_men profile');
select is(tests.lb('lb_women'), 'Zara T.|a/women.webp', 'list_my_blocks: a woman sees a women-only photo');
select is(tests.lb('lb_member'), 'Bilal T.|a/member.webp', 'list_my_blocks: members-only photo when you shared a plan');
select is(tests.lb('lb_stranger'), 'Omar T.|-', 'list_my_blocks: no members-only photo without a shared plan');
select is(tests.lb('lb_nobody'), 'Nida T.|-', 'list_my_blocks: no photo when visibility is nobody');
select is(tests.lb('lb_banned'), '-|-', 'list_my_blocks: a banned profile is listed (so it can be unblocked) without name or photo');

select tests.authenticate_as('lb_m');
select is((select count(*)::int from public.list_my_blocks()), 2, 'list_my_blocks: a second blocker sees only his rows');
select is(tests.lb('lb_hidden'), '-|-', 'list_my_blocks: a man gets no name or photo for a hide_from_men profile');
select is(tests.lb('lb_women'), 'Zara T.|-', 'list_my_blocks: a man gets no women-only photo');

select tests.authenticate_as('lb_everyone');
select is((select array_agg(blocked_id) from public.list_my_blocks()), array[tests.user_id('lb_m')],
  'list_my_blocks: being blocked by others never shows up');
select tests.authenticate_as('lb_susp');
select is((select count(*)::int from public.list_my_blocks()), 0, 'list_my_blocks: suspended callers get nothing');
select tests.authenticate_as_anon();
select throws_ok($$ select * from public.list_my_blocks() $$, '42501', null, 'list_my_blocks: anon cannot call it');
select tests.clear_authentication();
select throws_ok($$ select * from public.list_my_blocks() $$, '42501', 'not_authenticated',
  'list_my_blocks: no user, no rows (service calls without a JWT are refused)');

select * from finish();
rollback;
