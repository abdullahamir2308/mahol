-- Phase 2.6 R2 (20261226160400): "hosts need a checked ID", enforced when a plan goes live. The migration's
-- own rule (on, but off for a seeded database) is in packages/db/test/integration/host-check-upgrade.test.ts.
begin;
select plan(17);
update public.app_settings set rate_limits = '{}'::jsonb, public_signup = false, hosts_need_checked_id = false;

-- Accounts as Supabase Auth makes them: user first, then the identity. Nothing here has a phone.
create function pg_temp.email_user(p_key text, p_email text, p_confirmed boolean default true) returns uuid language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', v, 'authenticated', 'authenticated', p_email, case when p_confirmed then now() end,
          jsonb_build_object('test_key', p_key), '{"provider":"email","providers":["email"]}', now(), now());
  insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at)
  values (v, 'email', v::text, jsonb_build_object('sub', v, 'email', p_email, 'email_verified', p_confirmed), now(), now());
  if p_confirmed then
    update public.profiles set first_name = 'Test', last_initial = 'T', gender = 'male', is_18_confirmed = true, birth_year = 1995 where id = v;
  end if;
  return v;
end $$;
create function pg_temp.link_google(p_user uuid, p_sub text, p_email text, p_verified boolean default true) returns void language sql as $$
  insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at)
  values (p_user, 'google', p_sub, jsonb_build_object('sub', p_sub, 'email', p_email, 'email_verified', p_verified), now(), now()) $$;
create function pg_temp.google_user(p_key text, p_sub text, p_email text) returns uuid language plpgsql as $$
declare v uuid := pg_temp.email_user(p_key, p_email);
begin
  delete from auth.identities where user_id = v;
  perform pg_temp.link_google(v, p_sub, p_email);
  return v;
end $$;
-- The hook event for a Google account, and what the caller reads ('ok' or the message).
create function pg_temp.google_event(p_sub text, p_email text, p_verified boolean default true, p_ip text default '203.0.113.9') returns jsonb language sql as $$
  select jsonb_build_object('metadata', jsonb_build_object('ip_address', p_ip),
    'user', jsonb_build_object('email', lower(p_email), 'phone', '', 'identities', '[]'::jsonb,
      'app_metadata', '{"provider":"google","providers":["google"]}'::jsonb,
      'user_metadata', jsonb_build_object('sub', p_sub, 'email', p_email, 'email_verified', p_verified))) $$;
create function pg_temp.email_event(p_email text, p_data jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object('metadata', '{"ip_address":"203.0.113.9"}'::jsonb,
    'user', jsonb_build_object('email', p_email, 'phone', '', 'identities', '[]'::jsonb,
      'app_metadata', '{"provider":"email","providers":["email"]}'::jsonb, 'user_metadata', p_data)) $$;
create function pg_temp.ask(p_event jsonb) returns text language plpgsql as $$
declare v jsonb := private.hook_before_user_created(p_event);
begin
  return case when v = '{}'::jsonb then 'ok' else (v -> 'error' ->> 'http_code') || ' ' || (v -> 'error' ->> 'message') end;
end $$;
create function pg_temp.reserve(p_email text, p_ip text default '203.0.113.9') returns text language sql as $$
  select public.reserve_email_signup(p_email, p_ip) ->> 'reason' $$;
create function pg_temp.blocked(p_kind text, p_value text) returns text language sql as $$
  select reason from private.phone_blocks where phone_hash = private.identity_hash(p_kind, p_value) and kind = p_kind $$;

select tests.create_user('hc_admin', 'male', 'admin');
select tests.create_user('hc_new', 'male');
select tests.create_user('hc_checked', 'male');
update public.profiles set is_verified_host = true where id = tests.user_id('hc_checked');
select tests.create_plan('Live before', 'hc_new', 'family');
select tests.create_plan('Draft before', 'hc_new', 'family', p_status => 'draft');
create function pg_temp.new_plan(p_title text, p_status text) returns void language sql as $$
  insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience, status)
  values (auth.uid(), (select id from public.categories where slug = 'sports'), (select id from public.cities where slug = 'lahore'), p_title, now() + interval '3 days', 5, 'family', p_status::public.plan_status) $$;
grant execute on function pg_temp.new_plan(text, text) to authenticated;

select is((select column_default from information_schema.columns where table_schema = 'public' and table_name = 'app_settings' and column_name = 'hosts_need_checked_id'), 'true', 'a new database starts with the check on');
select ok(not has_function_privilege('anon', 'public.get_my_hosting_status()', 'execute'), 'get_my_hosting_status: signed-in people only');

-- Off.
select tests.authenticate_as('hc_new');
select lives_ok($$ select pg_temp.new_plan('Off is fine', 'published') $$, 'off: anyone may publish');
select is(public.get_my_hosting_status(), '{"needs_checked_id": false, "checked": false}', 'off: the create page knows');
select is(tests.rows_affected('update public.app_settings set hosts_need_checked_id = true'), 0, 'setting: not an ordinary user');
select tests.authenticate_as('hc_admin');
select is(tests.rows_affected('update public.app_settings set hosts_need_checked_id = true'), 1, 'setting: an admin');

-- On.
select throws_ok($$ select pg_temp.new_plan('Admin too', 'published') $$, '42501', 'host_check_required', 'on: admins as well');
select tests.authenticate_as('hc_new');
select is(public.get_my_hosting_status(), '{"needs_checked_id": true, "checked": false}', 'on: the create page knows');
select throws_ok($$ select pg_temp.new_plan('Not yet', 'published') $$, '42501', 'host_check_required', 'on: an unchecked host can''t publish');
select lives_ok($$ select pg_temp.new_plan('As a draft', 'draft') $$, 'on: a draft can be saved');
select throws_ok($$ update public.plans set status = 'published' where title = 'Draft before' $$, '42501', 'host_check_required', 'on: a draft can''t go live');
select is(tests.rows_affected($$ update public.plans set title = 'Live after', capacity = 12 where title = 'Live before' $$), 1, 'on: a plan that is live can be edited');
select is((select status::text from public.plans where title = 'Live after'), 'published', 'on: and stays live');
select is(tests.rows_affected($$ update public.plans set status = 'cancelled' where title = 'Live after' $$), 1, 'on: and can be cancelled');
select tests.authenticate_as('hc_checked');
select lives_ok($$ select pg_temp.new_plan('Checked', 'published') $$, 'on: a checked host publishes');
select tests.clear_authentication();
select throws_ok($$ select tests.create_plan('Server too', 'hc_new', 'family') $$, '42501', 'host_check_required', 'on: also for the server');
update public.profiles set is_verified_host = true where id = tests.user_id('hc_new');
select tests.authenticate_as('hc_new');
select is(tests.rows_affected($$ update public.plans set status = 'published' where title = 'Draft before' $$), 1, 'after the check the draft goes live');

select * from finish();
rollback;
