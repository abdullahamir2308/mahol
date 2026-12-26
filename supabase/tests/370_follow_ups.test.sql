-- Phase 2.6 follow-ups (20261228110000): starter words, Google and the limit per mailbox, pasted addresses.
begin;
select no_plan();

-- ======================================== starter words =========================================
select is((select count(*)::int from public.moderation_terms
            where term in ('hookup', 'sugar daddy', 'escort', 'nudes', 'onlyfans', 'send pics') and is_active), 6,
  'words: every database starts with the six');
select tests.create_user('fu_mod');
update public.profiles set role = 'moderator' where id = tests.user_id('fu_mod');
select tests.authenticate_as('fu_mod');
delete from public.moderation_terms where term = 'escort';
select is((select metadata ->> 'key' from public.audit_log
            where actor_id = tests.user_id('fu_mod') and action = 'moderation_terms.delete'), 'escort', 'words: the audit log names the word');
select tests.clear_authentication();

-- ======================================== Google and the limit ==================================
update public.app_settings set signups_per_hour = 100, email_signups_per_hour = 50, signups_per_connection_per_hour = 100;
delete from private.signup_attempts;
-- As Auth does it: the account, its identity, then the confirmation of the address.
create function pg_temp.join_with(p_provider text, p_email text, p_google_email text default null, p_verified boolean default true)
returns text language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated', p_email, '{}',
          jsonb_build_object('provider', p_provider), now(), now());
  insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at)
  values (v, p_provider, v::text, jsonb_build_object('sub', v, 'email', coalesce(p_google_email, p_email), 'email_verified', p_verified), now(), now());
  update auth.users set email_confirmed_at = now() where id = v;
  return 'ok';
exception when insufficient_privilege then return sqlerrm;
end $$;
select is((select string_agg(public.reserve_email_signup('box+' || n || '@gmail.com', '198.51.100.7') ->> 'reason', ' ') from generate_series(1, 6) n),
  'ok ok ok ok ok ok', 'six codes asked for');
select is((select string_agg(pg_temp.join_with('email', 'box+' || n || '@gmail.com'), ' ' order by n) from generate_series(1, 3) n), 'ok ok ok', 'three e-mail accounts');
select is(pg_temp.join_with('google', 'box+4@gmail.com'), 'ok', 'Google: joins although the mailbox is full and a code was asked for before');
select is((select count(*)::int from private.signup_attempts where mailbox_hash is not null), 3, 'Google: doesn''t count for the mailbox');
select is(pg_temp.join_with('email', 'box+5@gmail.com'), 'mailbox_limit', 'the limit still holds for e-mail');
select isnt(pg_temp.join_with('google', 'box+6@gmail.com', 'other@gmail.com'), 'ok', 'a Google identity for another address is no way around it');
select is((select count(*)::int from auth.users where email in ('box+5@gmail.com', 'box+6@gmail.com')), 0, 'and neither account was made');

-- ======================================== pasted addresses ======================================
select results_eq($$ select private.clean_email(x) from unnest(array['Ali Khan<Ali@x.pk>', '"Khan, Ali" <mailto:ali@x.pk?subject=hi>', '<a@x.pk>', 'O''Neil@x.ie']) with ordinality u(x, n) order by n $$,
  $$ values ('ali@x.pk'), ('ali@x.pk'), ('a@x.pk'), ('o''neil@x.ie') $$, 'pasted: the part inside the brackets');
select is((select count(private.clean_email(x))::int from unnest(array['khan<ali@x.pk', 'ali@x.pk>', '<a@x.pk><b@x.pk>', '"ali"@x.pk', '''ali@x.pk''', 'ali@x''y.pk', 'ali[at]@x.pk', '(ali)@x.pk', '`ali`@x.pk', 'a{b}@x.pk', '<>']) x), 0,
  'pasted: brackets, quotes and backticks are refused otherwise');
select is(private.add_email_invite('Ali Khan<ali.fu@x.pk>') || ' ' || private.add_email_invite('khan<ali.fu@x.pk'), 'added invalid', 'invites: the same');
select is((select email from private.signup_email_invites where email like '%ali.fu%'), 'ali.fu@x.pk', 'invites: saved as the address');

-- ======================================== city names (20261228120000) ===========================
select tests.create_user('fu_admin');
update public.profiles set role = 'admin' where id = tests.user_id('fu_admin');
select tests.authenticate_as('fu_admin');
select throws_ok(format('select public.admin_add_city(%L, %L, %L, %L::text[])', en, ur, 'punjab', al), '23505', 'city_exists', 'add a city: ' || why)
  from (values ('Pindi', 'نیا نام', '{}', 'a spelling of a listed city'),
               ('d. i. KHAN', 'نیا نام', '{}', 'however it is typed'),
               ('Newplace', 'پنڈی', '{}', 'the Urdu name'),
               ('Newplace', 'نیا نام', '{Newtown,LAHORE}', 'one of the new spellings')) as t (en, ur, al, why);
select throws_ok($$ select public.admin_add_city(U&'New\200Bplace', 'نیا نام', 'punjab') $$, '22023', 'invalid_input', 'add a city: no invisible characters');
select lives_ok($$ select public.admin_add_city('Newplace', 'نیا نام', 'punjab', '{"New Place","..."}') $$, 'add a city: a new one, also with two spellings that are alike');
select throws_ok(format('select public.request_city(%L, (select id from public.cities where slug = %L))', n, 'lahore'), '22023', 'invalid_input', 'requests: refused: ' || why)
  from (values (U&'Kot\200BDiji', 'zero-width'), (U&'\202EKot Diji', 'direction'), (U&'Kot\2066Diji', 'isolate'), ('Kot/Diji', 'slash'),
               ('Chak 45/12', 'slash before a digit'), ('Chak EB/123', 'slash after a letter'), ('Chak 123//EB', 'two slashes'),
               ('Chak 123/ EB', 'slash before a space'), ('Chak 123 /EB', 'slash after a space'), ('Chak 123/', 'slash at the end'),
               ('/EB', 'slash at the start'), ('Chak 123/۴', 'slash before an Urdu digit')) as t (n, why);
select lives_ok(format('select public.request_city(%L, (select id from public.cities where slug = %L))', n, 'lahore'), 'requests: a village number: ' || n)
  from (values ('Chak No. 123/EB'), ('چک ۱۲۳/ای بی')) as t (n);
select tests.clear_authentication();

select * from finish();
rollback;
