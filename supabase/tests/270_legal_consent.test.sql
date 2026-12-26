-- Phase 2.5 G1 part B (20261226110200): legal versions, acceptances, account status, onboarding with
-- a version, the export, and the lock on public sign-up while the text is a placeholder.
begin;
select plan(66);

select tests.create_user('lc_user', 'female');
select tests.create_user('lc_other', 'female');
select tests.create_user('lc_susp', 'male');
select tests.create_user('lc_ban', 'male');
select tests.create_user('lc_gone', 'male');
select tests.create_user('lc_admin', 'male', 'admin');
select tests.create_user('lc_new', null, 'user', false);
update public.profiles set status = 'suspended' where id = tests.user_id('lc_susp');
update public.profiles set status = 'banned' where id = tests.user_id('lc_ban');
update public.profiles set deleted_at = now() where id = tests.user_id('lc_gone');

-- ======================================== structure ============================================
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.legal_document_sets'::regclass, 'public.legal_acceptances'::regclass)),
  'RLS is on for both tables');
select ok(not has_table_privilege(r, 'public.' || t, 'insert, update, delete, truncate'), r || ' can''t write ' || t)
  from unnest(array['anon', 'authenticated']) r, unnest(array['legal_document_sets', 'legal_acceptances']) t;
select ok(not has_table_privilege('anon', 'public.legal_acceptances', 'select'), 'anon can''t read acceptances');
select ok(not has_function_privilege(r, f, 'execute'), r || ' can''t execute ' || f)
  from unnest(array['anon', 'authenticated']) r,
       unnest(array['private.publish_legal_version(text, boolean)', 'private.record_legal_acceptance(uuid, text, text)']) f;
select ok(not has_function_privilege('anon', 'public.accept_legal_terms(text, text)', 'execute')
          and not has_function_privilege('anon', 'public.get_my_account_status()', 'execute')
          and has_function_privilege('anon', 'public.get_legal_version()', 'execute'), 'anon: only get_legal_version');
select is_empty($$ select p.oid::regprocedure::text from pg_proc p
  where p.proname in ('check_signup_legal', 'publish_legal_version', 'legal_acceptances_append_only', 'record_legal_acceptance',
    'accept_legal_terms', 'get_legal_version', 'get_my_account_status', 'complete_onboarding', 'export_my_data')
    and not (p.prosecdef and 'search_path=""' = any (p.proconfig)) $$, 'definer with an empty search_path');
select is((select count(*)::int from pg_proc where proname = 'complete_onboarding'), 1, 'complete_onboarding has one signature (no ambiguous overload)');

-- Everyone reads every version straight from the table (policy legal_document_sets_select_all), nobody writes.
insert into public.legal_document_sets (version, is_placeholder) values ('2026-old', false);
create function pg_temp.sets() returns text language sql as $$
  select string_agg(version || ':' || is_placeholder, ',' order by version) from public.legal_document_sets where version in ('draft-1', '2026-old') $$;
select tests.authenticate_as_anon();
select is(pg_temp.sets(), '2026-old:false,draft-1:true', 'legal_document_sets: anon reads every version directly');
select throws_ok($$ update public.legal_document_sets set is_placeholder = false $$, '42501', null, 'legal_document_sets: anon can''t change one');
select tests.authenticate_as('lc_user');
select is(pg_temp.sets(), '2026-old:false,draft-1:true', 'legal_document_sets: so does a signed-in person');
select tests.authenticate_as('lc_ban');
select is(pg_temp.sets(), '2026-old:false,draft-1:true', 'legal_document_sets: and a banned one, who must be able to read the terms');
select tests.authenticate_as('lc_admin');
select throws_ok($$ insert into public.legal_document_sets (version) values ('2028-01') $$, '42501', null, 'legal_document_sets: not even an admin adds one through the API');
select tests.clear_authentication();
select policies_are('public', 'legal_document_sets', array['legal_document_sets_select_all'], 'legal_document_sets: one policy, read only');

-- ======================================== accepting ============================================
select tests.authenticate_as_anon();
select results_eq($$ select version, is_placeholder from public.get_legal_version() $$, $$ values ('draft-1'::text, true) $$,
  'get_legal_version: anon reads the current version');
select throws_ok($$ select public.accept_legal_terms('draft-1', 'en') $$, '42501', null, 'accept: not anon');
select tests.authenticate_as('lc_user');
select is(public.get_my_account_status(), '{"status": "active", "legal_version": "draft-1", "legal_accepted": false}'::jsonb,
  'status: active, not accepted yet');
select throws_ok($$ select public.accept_legal_terms('draft-0', 'en') $$, 'P0001', 'legal_version_outdated', 'accept: only the current version');
select throws_ok($$ select public.accept_legal_terms(null, 'en') $$, 'P0001', 'legal_version_outdated', 'accept: a version is required');
select throws_ok($$ select public.accept_legal_terms('draft-1', 'fr') $$, '22023', 'invalid_input', 'accept: en or ur');
select lives_ok($$ select public.accept_legal_terms('draft-1', 'ur') $$, 'accept: the current version');
select lives_ok($$ select public.accept_legal_terms('draft-1', 'en') $$, 'accept: twice is harmless');
select results_eq($$ select version, locale from public.legal_acceptances $$, $$ values ('draft-1'::text, 'ur'::text) $$,
  'the owner reads one row: the first acceptance counts');
select ok((select accepted_at = now() from public.legal_acceptances), 'with the time');
select is(public.get_my_account_status() ->> 'legal_accepted', 'true', 'status: accepted');
select is(public.export_my_data() -> 'legal_acceptances' -> 0 ->> 'version', 'draft-1', 'export_my_data includes it');
select throws_ok($$ insert into public.legal_acceptances (user_id, version, locale) values (auth.uid(), 'draft-1', 'en') $$, '42501', null,
  'no direct insert');
select throws_ok($$ delete from public.legal_acceptances $$, '42501', null, 'no direct delete');
select tests.authenticate_as('lc_other');
select is((select count(*)::int from public.legal_acceptances), 0, 'nobody reads someone else''s acceptance');
select is(public.export_my_data() -> 'legal_acceptances', '[]'::jsonb, 'export: empty for someone who hasn''t accepted');
select tests.authenticate_as('lc_admin');
select is((select count(*)::int from public.legal_acceptances), 0, 'not even an admin, through the API');
select tests.clear_authentication();
select throws_ok($$ update public.legal_acceptances set locale = 'en' $$, '42501', 'legal_acceptances_append_only', 'append-only: no update by any role');
select throws_ok($$ delete from public.legal_acceptances $$, '42501', 'legal_acceptances_append_only', 'append-only: no delete by any role');

-- ======================================== account status =======================================
select tests.authenticate_as('lc_susp');
select is(public.get_my_account_status() ->> 'status', 'suspended', 'status: suspended');
select is((select array_agg(k order by k) from jsonb_object_keys(public.get_my_account_status()) k), array['legal_accepted', 'legal_version', 'status'],
  'status: no reason, note or moderator');
select tests.authenticate_as('lc_ban');
select is(public.get_my_account_status() ->> 'status', 'banned', 'status: banned');
select tests.authenticate_as('lc_gone');
select is(public.get_my_account_status() ->> 'status', 'deleted', 'status: deleted');
select throws_ok($$ select public.accept_legal_terms('draft-1', 'en') $$, '42501', 'account_inactive', 'accept: not after deletion');
select tests.authenticate_as_anon();
select throws_ok($$ select public.get_my_account_status() $$, '42501', null, 'status: not anon');

-- ======================================== onboarding ===========================================
create function pg_temp.interests() returns uuid[] language sql security definer as $$
  select array_agg(id) from (select i.id from public.interests i join public.categories c on c.id = i.category_id and c.is_live order by i.slug limit 3) x $$;
create function pg_temp.lahore() returns uuid language sql security definer as $$ select id from public.cities where slug = 'lahore' $$;
select tests.authenticate_as('lc_new');
select throws_ok($$ select public.complete_onboarding('Sana', 'K', 'female', true, pg_temp.lahore(), pg_temp.interests(), 'en', 'draft-0') $$,
  'P0001', 'legal_version_outdated', 'onboarding: an old version is refused');
select is((select gender from public.profiles where id = auth.uid()), null, 'onboarding: and nothing is saved');
select lives_ok($$ select public.complete_onboarding('Sana', 'K', 'female', true, pg_temp.lahore(), pg_temp.interests(), 'en') $$,
  'onboarding: the old call (no version) keeps working');
select is((select count(*)::int from public.legal_acceptances), 0, 'onboarding: without a version nothing is recorded');
select lives_ok($$ select public.complete_onboarding('Sana', 'K', 'female', true, pg_temp.lahore(), pg_temp.interests(), 'en', p_legal_version => 'draft-1') $$,
  'onboarding: with the current version');
select is((select version || '|' || locale from public.legal_acceptances), 'draft-1|en', 'onboarding: records the acceptance');
select tests.clear_authentication();
select lives_ok($$ delete from auth.users where id = tests.user_id('lc_new') $$, 'deleting the account works with an acceptance');

-- ======================================== the sign-up lock =====================================
update public.app_settings set public_signup = false;
update public.app_settings set allow_placeholder_legal = false;
-- A draft can't be passed off as reviewed text to get past the lock.
select throws_ok($$ select private.publish_legal_version('draft-2027', p_is_placeholder => false) $$, '22023', 'legal_draft_version',
  'a version named draft... is never reviewed text');
select throws_ok($$ select private.publish_legal_version('draft-1', false) $$, '22023', 'legal_draft_version', 'nor is the current draft');
select throws_ok($$ update public.legal_document_sets set is_placeholder = false where version = 'draft-1' $$, '23514', null, 'nor by a direct update');
select is((select legal_version || ':' || (select is_placeholder from public.legal_document_sets where version = legal_version) from public.app_settings),
  'draft-1:true', 'after the refusals the current text is still the placeholder');
select tests.authenticate_as('lc_admin');
select throws_ok($$ update public.app_settings set public_signup = true $$, '23514', 'legal_placeholder', 'an admin can''t open sign-up on placeholder text');
select throws_ok($$ update public.app_settings set allow_placeholder_legal = true $$, '42501', null, 'nor switch the exception on through the API');
select throws_ok($$ update public.app_settings set legal_version = 'draft-1' $$, '42501', null, 'nor change the version');
select tests.clear_authentication();
select lives_ok($$ update public.app_settings set public_signup = true, allow_placeholder_legal = true $$, 'local, CI, staging: allowed with the explicit setting');
select throws_ok($$ update public.app_settings set allow_placeholder_legal = false $$, '23514', 'legal_placeholder', 'the setting can''t be dropped while sign-up is open');
select lives_ok($$ select private.publish_legal_version('2027-01', false) $$, 'publishing reviewed text');
select is((select count(*)::int from public.app_settings where legal_version = '2027-01'), 1, 'makes it the current version');
select tests.authenticate_as('lc_user');
select is(public.get_my_account_status(), '{"status": "active", "legal_version": "2027-01", "legal_accepted": false}'::jsonb,
  'a new version asks people again');
select tests.clear_authentication();
select lives_ok($$ update public.app_settings set allow_placeholder_legal = false $$, 'with reviewed text sign-up can be open without the exception');
select throws_ok($$ select private.publish_legal_version('draft-2', true) $$, '23514', 'legal_placeholder', 'placeholder text can''t go live under open sign-up');
select throws_ok($$ update public.legal_document_sets set is_placeholder = true where version = '2027-01' $$, '23514', 'legal_placeholder',
  'nor can the current text be turned back into a placeholder');

select * from finish();
rollback;
