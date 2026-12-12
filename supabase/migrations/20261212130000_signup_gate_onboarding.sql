-- Sign-up gate and atomic onboarding (W1.4, PR #16 review). Forward-only, additive.
--
--  1. public.app_settings: one row of server-side switches. `public_signup` defaults to FALSE
--     (invite-only); seed.sql opens it for local/CI only. No client access except admins.
--  2. public.signup_invites: phone allowlist used while sign-up is closed. Admins only.
--  3. private.hook_before_user_created(jsonb): Supabase Auth "Before User Created" hook
--     (wired in supabase/config.jsonc and in each hosted project). Every new account needs a
--     Pakistani mobile number (+923XXXXXXXXX), and either public_signup on or an invite.
--     The PostHog flag `public_signup` only drives the UI: open both to open sign-up
--     (docs/runbooks/deploy.md, "Opening public sign-up").
--  4. public.complete_onboarding(...): S3 onboarding in one transaction (profile + interests),
--     for the signed-in user only, with the same rules as packages/core onboardingSchema.
--
-- Error codes (message): not_authenticated (42501), account_inactive (42501), under_18 (22023),
-- gender_locked (42501), invalid_input (22023, detail = field: first_name | last_initial |
-- gender | city | interests | locale).

-- =============================================================================================
-- 1. app_settings
-- =============================================================================================
create table public.app_settings (
  id boolean primary key default true check (id),
  public_signup boolean not null default false,
  updated_at timestamptz not null default now()
);

comment on table public.app_settings is
  'Single-row server switches. public_signup: anyone with a +92 mobile may create an account.';

create trigger app_settings_set_updated_at before update on public.app_settings
  for each row execute function private.set_updated_at();

insert into public.app_settings (id) values (true);

alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
grant select, update (public_signup) on public.app_settings to authenticated;

create policy app_settings_admin_select on public.app_settings
  for select to authenticated using ((select private.is_admin()));
create policy app_settings_admin_update on public.app_settings
  for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- =============================================================================================
-- 2. signup_invites
-- =============================================================================================
create table public.signup_invites (
  phone text primary key check (phone ~ '^\+923[0-9]{9}$'),
  invited_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.signup_invites is
  'Phones (E.164, +923XXXXXXXXX) allowed to create an account while public_signup is off.';

create trigger signup_invites_set_updated_at before update on public.signup_invites
  for each row execute function private.set_updated_at();

alter table public.signup_invites enable row level security;
revoke all on public.signup_invites from anon, authenticated;
grant select, insert, delete on public.signup_invites to authenticated;

create policy signup_invites_admin_select on public.signup_invites
  for select to authenticated using ((select private.is_admin()));
create policy signup_invites_admin_insert on public.signup_invites
  for insert to authenticated with check ((select private.is_admin()));
create policy signup_invites_admin_delete on public.signup_invites
  for delete to authenticated using ((select private.is_admin()));

-- =============================================================================================
-- 3. Before User Created hook
-- =============================================================================================
-- Event: { "user": { "phone": "923001234567", ... }, ... }. Return {} to allow, or
-- { "error": { "http_code": ..., "message": ... } } to reject (the client sees the message).
create function private.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_digits text := regexp_replace(coalesce(event -> 'user' ->> 'phone', ''), '^\+', '');
begin
  if v_digits !~ '^923[0-9]{9}$' then
    return jsonb_build_object('error',
      jsonb_build_object('http_code', 400, 'message', 'invalid_phone'));
  end if;

  if coalesce((select s.public_signup from public.app_settings s where s.id), false)
     or exists (select 1 from public.signup_invites i where i.phone = '+' || v_digits) then
    return '{}'::jsonb;
  end if;

  return jsonb_build_object('error',
    jsonb_build_object('http_code', 403, 'message', 'signup_closed'));
end;
$$;

revoke execute on function private.hook_before_user_created(jsonb) from public, anon, authenticated;
grant usage on schema private to supabase_auth_admin;
grant execute on function private.hook_before_user_created(jsonb) to supabase_auth_admin;

-- =============================================================================================
-- 4. complete_onboarding
-- =============================================================================================
create function public.complete_onboarding(
  p_first_name text,
  p_last_initial text,
  p_gender public.gender,
  p_is_adult boolean,
  p_city_id uuid,
  p_interest_ids uuid[],
  p_locale text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles;
  v_first text := regexp_replace(btrim(coalesce(p_first_name, '')), '\s+', ' ', 'g');
  v_initial text := btrim(coalesce(p_last_initial, ''));
  v_ids uuid[] := array(select distinct x from unnest(coalesce(p_interest_ids, '{}')) as x where x is not null);
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  select * into v_profile from public.profiles p where p.id = v_uid for update;
  if not found or v_profile.deleted_at is not null or v_profile.status <> 'active' then
    raise exception 'account_inactive' using errcode = '42501';
  end if;

  -- 18+ only (docs/00-overview.md §1.3): nothing is written for anyone who says they are younger.
  if p_is_adult is distinct from true then
    raise exception 'under_18' using errcode = '22023';
  end if;

  -- Letters (any script), spaces, apostrophes, hyphens, dots; the client schema is stricter.
  if char_length(v_first) not between 1 and 50
     or v_first ~ '[[:digit:][:cntrl:]<>@#$%^&*_=+|\\/:;"!?(){}~`]|\[|\]' then
    raise exception 'invalid_input' using errcode = '22023', detail = 'first_name';
  end if;
  if char_length(v_initial) <> 1 or v_initial ~ '[[:digit:][:punct:][:space:][:cntrl:]]' then
    raise exception 'invalid_input' using errcode = '22023', detail = 'last_initial';
  end if;
  if p_gender is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'gender';
  end if;
  -- Gender drives audience visibility and is locked once set (profiles_guard does the same for
  -- direct writes; this function runs as its owner, so it checks here).
  if v_profile.gender is not null and v_profile.gender <> p_gender then
    raise exception 'gender_locked' using errcode = '42501';
  end if;
  if p_locale is null or p_locale not in ('en', 'ur') then
    raise exception 'invalid_input' using errcode = '22023', detail = 'locale';
  end if;
  if p_city_id is null
     or not exists (select 1 from public.cities c where c.id = p_city_id and c.is_live) then
    raise exception 'invalid_input' using errcode = '22023', detail = 'city';
  end if;
  if cardinality(v_ids) not between 3 and 20
     or (select count(*) from public.interests i
           join public.categories c on c.id = i.category_id and c.is_live
          where i.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'invalid_input' using errcode = '22023', detail = 'interests';
  end if;

  delete from public.user_interests ui
   where ui.user_id = v_uid and ui.interest_id <> all (v_ids);
  insert into public.user_interests (user_id, interest_id)
  select v_uid, x from unnest(v_ids) as x
  on conflict (user_id, interest_id) do nothing;

  update public.profiles
     set first_name = v_first,
         last_initial = upper(v_initial),
         gender = p_gender,
         is_18_confirmed = true,
         city_id = p_city_id,
         locale = p_locale
   where id = v_uid;
end;
$$;

revoke execute on function public.complete_onboarding(text, text, public.gender, boolean, uuid, uuid[], text)
  from public, anon;
grant execute on function public.complete_onboarding(text, text, public.gender, boolean, uuid, uuid[], text)
  to authenticated;
