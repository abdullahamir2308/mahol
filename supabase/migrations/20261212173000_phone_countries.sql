-- Allowed phone countries are configuration, not a hard-coded +92 rule (W1.8). Forward-only, additive.
--
--  1. public.allowed_phone_countries: one row per country (ISO code, E.164 calling code, i18n name
--     key, optional national-number regex, max national digits, enabled flag). Admin-only (RLS).
--     Seeded with Pakistan enabled (92, mobiles 3XXXXXXXXX), so behaviour is unchanged.
--  2. private.phone_is_allowed(text): true when a phone (E.164, with or without "+") belongs to an
--     enabled country and its national part matches that country's pattern.
--  3. public.list_phone_countries(): the enabled countries for the sign-in UI (anon + authenticated).
--  4. private.hook_before_user_created(jsonb): now validates against the enabled countries. The
--     invite / public_signup logic is unchanged.
--
-- Enabling a country is a data change (admin UPDATE), not a migration. Twilio Geo Permissions must
-- allow the same countries (docs/ops.md §16).

-- =============================================================================================
-- 1. allowed_phone_countries
-- =============================================================================================
create table public.allowed_phone_countries (
  iso_code text primary key check (iso_code ~ '^[A-Z]{2}$'),
  -- E.164 country calling code, digits only (no "+"): 92, 971, 1.
  calling_code text not null check (calling_code ~ '^[1-9][0-9]{0,2}$'),
  -- Catalog key for the country name: auth.countries.<name_key> in packages/i18n.
  name_key text not null check (name_key ~ '^[a-z][a-z0-9_]{1,31}$'),
  -- Anchored POSIX regex for the national significant number (after the calling code, no trunk 0),
  -- e.g. '^3[0-9]{9}$' for Pakistani mobiles. Null = any 4..14 digits. Keep it to the syntax that
  -- Postgres and JavaScript share (anchors, [0-9], {m,n}, |, groups): the web app reuses it.
  national_pattern text check (
    national_pattern is null
    or (
      char_length(national_pattern) between 3 and 200
      and national_pattern ~ '^\^.*\$$'
      and ('' ~ national_pattern) is not null -- raises 2201B on an invalid regex
    )
  ),
  -- Longest national number accepted (the sign-in field stops there). E.164 caps the whole number
  -- at 15 digits, calling code included.
  national_max_digits smallint not null check (national_max_digits between 4 and 14),
  enabled boolean not null default false,
  sort smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint allowed_phone_countries_e164_length
    check (char_length(calling_code) + national_max_digits <= 15)
);

comment on table public.allowed_phone_countries is
  'Countries whose phone numbers may sign up and sign in. Only enabled rows count. Admin-only; '
  'clients read the enabled list through public.list_phone_countries().';

create trigger allowed_phone_countries_set_updated_at before update on public.allowed_phone_countries
  for each row execute function private.set_updated_at();

insert into public.allowed_phone_countries
  (iso_code, calling_code, name_key, national_pattern, national_max_digits, enabled, sort)
values ('PK', '92', 'pk', '^3[0-9]{9}$', 10, true, 0);

alter table public.allowed_phone_countries enable row level security;
revoke all on public.allowed_phone_countries from anon, authenticated;
grant select, insert, delete on public.allowed_phone_countries to authenticated;
grant update (calling_code, name_key, national_pattern, national_max_digits, enabled, sort)
  on public.allowed_phone_countries to authenticated;

create policy allowed_phone_countries_admin_select on public.allowed_phone_countries
  for select to authenticated using ((select private.is_admin()));
create policy allowed_phone_countries_admin_insert on public.allowed_phone_countries
  for insert to authenticated with check ((select private.is_admin()));
create policy allowed_phone_countries_admin_update on public.allowed_phone_countries
  for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy allowed_phone_countries_admin_delete on public.allowed_phone_countries
  for delete to authenticated using ((select private.is_admin()));

-- =============================================================================================
-- 2. private.phone_is_allowed
-- =============================================================================================
-- E.164 allows at most 15 digits. Several enabled countries may share a calling code (e.g. 1);
-- the phone is allowed if any of them matches.
create function private.phone_is_allowed(p_phone text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '^\+', '');
begin
  if v_digits !~ '^[1-9][0-9]{7,14}$' then
    return false;
  end if;

  return exists (
    select 1
      from public.allowed_phone_countries c
     where c.enabled
       and left(v_digits, char_length(c.calling_code)) = c.calling_code
       and char_length(v_digits) - char_length(c.calling_code) <= c.national_max_digits
       and substr(v_digits, char_length(c.calling_code) + 1)
           ~ coalesce(c.national_pattern, '^[0-9]{4,14}$')
  );
end;
$$;

revoke execute on function private.phone_is_allowed(text) from public, anon, authenticated;

-- =============================================================================================
-- 3. public.list_phone_countries
-- =============================================================================================
-- No inputs and no per-user data: the same short list for everyone, logged in or not. Security
-- definer only so callers need no access to the table (which also holds disabled rows).
create function public.list_phone_countries()
returns table (
  iso_code text,
  calling_code text,
  name_key text,
  national_pattern text,
  national_max_digits smallint
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.iso_code, c.calling_code, c.name_key, c.national_pattern, c.national_max_digits
    from public.allowed_phone_countries c
   where c.enabled
   order by c.sort, c.iso_code;
$$;

revoke execute on function public.list_phone_countries() from public;
grant execute on function public.list_phone_countries() to anon, authenticated;

-- =============================================================================================
-- 4. Before User Created hook: enabled countries instead of a fixed +923 rule
-- =============================================================================================
-- Same signature, so the existing grants (supabase_auth_admin only) stay as they are.
create or replace function private.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_digits text := regexp_replace(coalesce(event -> 'user' ->> 'phone', ''), '^\+', '');
begin
  if v_digits !~ '^[1-9][0-9]{7,14}$' or not private.phone_is_allowed(v_digits) then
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

comment on table public.app_settings is
  'Single-row server switches. public_signup: anyone with a phone from an enabled country '
  '(allowed_phone_countries) may create an account.';
