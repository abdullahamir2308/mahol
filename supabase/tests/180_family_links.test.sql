-- Family share links (20261219100600_p2_family_links): who can create, token shape and storage
-- (hash only, unguessable), anon resolution with safe fields, and nothing for expired, revoked or
-- restricted links.
begin;
select plan(35);
-- The seed raises the abuse limits for e2e; tests use the production defaults.
update public.app_settings set rate_limits = '{}'::jsonb;

select tests.create_user('fl_host', 'female');
select tests.create_user('fl_a', 'female');
select tests.create_user('fl_hidden', 'female');
select tests.create_user('fl_req', 'female');
select tests.create_user('fl_out', 'female');
select tests.create_user('fl_male', 'male');

select tests.create_plan('FL women', 'fl_host', 'women_only');
select tests.create_plan('FL draft', 'fl_host', 'family', p_status => 'draft');
select tests.create_plan('FL past', 'fl_host', 'family', p_starts_at => now() - interval '1 day');
select tests.add_member('FL women', 'fl_a', 'approved');
select tests.add_member('FL women', 'fl_hidden', 'approved');
select tests.add_member('FL women', 'fl_req', 'requested');
select tests.add_member('FL past', 'fl_a', 'approved');
update public.profiles set hide_from_men = true where id = tests.user_id('fl_hidden');
update public.plans set area_name = 'Gulberg' where id = tests.plan_id('FL women');

create temp table links (who text, token text, id uuid, expires_at timestamptz) on commit drop;
grant all on links to authenticated, anon;

-- ======================================== create ===============================================
select tests.authenticate_as('fl_a');
insert into links select 'a', l.token, l.id, l.expires_at from public.create_family_link(tests.plan_id('FL women')) l;
insert into links select 'a2', l.token, l.id, l.expires_at from public.create_family_link(tests.plan_id('FL women')) l;
select ok((select token ~ '^[A-Za-z0-9_-]{43}$' from links where who = 'a'), 'create_family_link: 43-character url-safe token (32 bytes)');
select isnt((select token from links where who = 'a'), (select token from links where who = 'a2'), 'create_family_link: every token is new');
select ok((select expires_at > now() and expires_at <= now() + interval '7 days' from links where who = 'a'),
  'create_family_link: expires within 7 days');
select ok((select expires_at = p.starts_at + interval '15 hours' from links, public.plans p where who = 'a' and p.id = tests.plan_id('FL women')),
  'create_family_link: ... 12 hours after the plan ends (no end time: start + 3 h)');
select is((select count(*)::int from public.family_share_links), 2, 'family_share_links: the creator lists their links');
select ok(not exists (select 1 from public.family_share_links l join links on true
                      where position(convert_to(links.token, 'utf8') in l.token_hash) > 0 or l.token_hash = convert_to(links.token, 'utf8')),
  'family_share_links: the token itself is not stored');
select ok((select l.token_hash = extensions.digest(links.token, 'sha256') from public.family_share_links l join links on links.id = l.id where who = 'a'),
  'family_share_links: only its SHA-256 is');
select throws_ok(format($$ select * from public.create_family_link(%L) $$, tests.plan_id('FL past')), 'P0001', 'plan_not_joinable',
  'create_family_link: not for a plan that has ended');
select throws_ok($$ insert into public.family_share_links (token_hash, plan_id, created_by, expires_at)
  values (extensions.digest('x', 'sha256'), gen_random_uuid(), auth.uid(), now() + interval '1 day') $$, '42501', null,
  'family_share_links: no direct inserts');
select tests.authenticate_as('fl_host');
insert into links select 'host', l.token, l.id, l.expires_at from public.create_family_link(tests.plan_id('FL women')) l;
select is((select count(*)::int from links where who = 'host'), 1, 'create_family_link: the host can create one');
select is((select count(*)::int from public.family_share_links), 3, 'family_share_links: the host lists every link to their plan');
select tests.authenticate_as('fl_req');
select is((select count(*)::int from public.family_share_links), 0, 'family_share_links: others'' links are not listed');
select tests.authenticate_as('fl_host');
select throws_ok(format($$ select * from public.create_family_link(%L) $$, tests.plan_id('FL draft')), 'P0001', 'plan_not_joinable',
  'create_family_link: not for a draft');
select tests.authenticate_as('fl_req');
select throws_ok(format($$ select * from public.create_family_link(%L) $$, tests.plan_id('FL women')), 'P0002', 'plan_not_found',
  'create_family_link: a requested member cannot');
select tests.authenticate_as('fl_male');
select throws_ok(format($$ select * from public.create_family_link(%L) $$, tests.plan_id('FL women')), 'P0002', 'plan_not_found',
  'create_family_link: someone outside the audience cannot');
select tests.authenticate_as_anon();
select throws_ok(format($$ select * from public.create_family_link(%L) $$, tests.plan_id('FL women')), '42501', null,
  'create_family_link: anon cannot');

-- ======================================== resolve (anon) =======================================
select is((select plan_title from public.resolve_family_link((select token from links where who = 'a'))), 'FL women',
  'resolve_family_link: anon opens a valid link');
select is((select (area_name, venue, city_name_en, host_first_name, host_last_initial)
           from public.resolve_family_link((select token from links where who = 'a'))),
  ('Gulberg'::text, 'Exact spot for FL women'::text, 'Lahore'::text, 'Fl Host'::text, 'T'::text),
  'resolve_family_link: area, venue, city, host first name + last initial');
select is((select member_first_names from public.resolve_family_link((select token from links where who = 'a'))), array['Fl A'],
  'resolve_family_link: approved members'' first names (hide_from_men and requested left out)');
select is((select audience::text from public.resolve_family_link((select token from links where who = 'a'))), 'women_only',
  'resolve_family_link: the audience is shown (women-only plans can be shared with family by a member)');
select is((select count(*)::int from public.resolve_family_link('short')), 0, 'resolve_family_link: malformed token -> nothing');
select is((select count(*)::int from public.resolve_family_link(repeat('A', 43))), 0, 'resolve_family_link: unknown token -> nothing');
select is((select count(*)::int from public.resolve_family_link(null)), 0, 'resolve_family_link: null -> nothing');
select tests.authenticate_as('fl_male');
select is((select count(*)::int from public.resolve_family_link((select token from links where who = 'a'))), 1,
  'resolve_family_link: works for any holder of the link (signed in or not)');

-- ======================================== revoked, expired, restricted =========================
select tests.authenticate_as('fl_out');
select throws_ok(format($$ select public.revoke_family_link(%L) $$, (select id from links where who = 'a2')), 'P0002', 'link_not_found',
  'revoke_family_link: only the creator');
select tests.authenticate_as('fl_a');
select is(public.revoke_family_link((select id from links where who = 'a2')), true, 'revoke_family_link: the creator revokes');
select tests.authenticate_as_anon();
select is((select count(*)::int from public.resolve_family_link((select token from links where who = 'a2'))), 0,
  'resolve_family_link: revoked -> nothing');
select tests.clear_authentication();
update public.family_share_links set created_at = now() - interval '2 days', expires_at = now() - interval '1 second'
 where id = (select id from links where who = 'host');
select tests.authenticate_as_anon();
select is((select count(*)::int from public.resolve_family_link((select token from links where who = 'host'))), 0,
  'resolve_family_link: expired -> nothing');
-- The creator leaves the plan: their link stops working.
select tests.authenticate_as('fl_a');
select public.cancel_membership(tests.plan_id('FL women'), null);
select tests.authenticate_as_anon();
select is((select count(*)::int from public.resolve_family_link((select token from links where who = 'a'))), 0,
  'resolve_family_link: creator no longer a member -> nothing');
select tests.clear_authentication();
update public.plan_members set status = 'approved' where id = tests.member_id('FL women', 'fl_a');
select tests.authenticate_as_anon();
select is((select count(*)::int from public.resolve_family_link((select token from links where who = 'a'))), 1,
  'control: back in the plan -> the link works again');
select tests.clear_authentication();
update public.profiles set status = 'banned' where id = tests.user_id('fl_host');
select tests.authenticate_as_anon();
select is((select count(*)::int from public.resolve_family_link((select token from links where who = 'a'))), 0,
  'resolve_family_link: banned host -> nothing');
select tests.clear_authentication();
update public.profiles set status = 'active' where id = tests.user_id('fl_host');
update public.plans set status = 'cancelled' where id = tests.plan_id('FL women');
select tests.authenticate_as_anon();
select is((select count(*)::int from public.resolve_family_link((select token from links where who = 'a'))), 0,
  'resolve_family_link: cancelled plan -> nothing');
select tests.clear_authentication();
update public.plans set status = 'published' where id = tests.plan_id('FL women');
update public.profiles set gender = 'male' where id = tests.user_id('fl_a');
select tests.authenticate_as_anon();
select is((select count(*)::int from public.resolve_family_link((select token from links where who = 'a'))), 0,
  'resolve_family_link: creator no longer allowed by the audience -> nothing');
select ok(has_function_privilege('anon', 'public.resolve_family_link(text)', 'execute'), 'resolve_family_link: anon may execute');
select ok(not has_function_privilege('anon', 'public.create_family_link(uuid)', 'execute'), 'create_family_link: anon may not');

select * from finish();
rollback;
