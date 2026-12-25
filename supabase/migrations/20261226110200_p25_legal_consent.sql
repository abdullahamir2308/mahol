-- Phase 2.5, G1 part B, tasks 4 and 5: consent record, account status, and the legal lock on public
-- sign-up. Forward-only (expand).
-- contract: complete_onboarding is dropped and re-created in one transaction with one more optional argument (a second overload would make API calls ambiguous); every existing call keeps working.
--
--  * legal_document_sets: versions of terms + privacy + guidelines. app_settings.legal_version points
--    at the current one. A new version asks everyone again, so make one only when the terms change in
--    a way that matters; fixing a typo keeps the version. Published by migration:
--      select private.publish_legal_version('2027-01', p_is_placeholder => false);
--  * legal_acceptances: who accepted which version, in which language, when. Append-only.
--  * accept_legal_terms(version, locale), complete_onboarding(..., p_legal_version), get_legal_version(),
--    get_my_account_status(), export_my_data() + legal_acceptances.
--  * public_signup can't be on while the current text is a placeholder (error legal_placeholder),
--    unless app_settings.allow_placeholder_legal is on. That setting is off by default and not
--    writable through the API. seed.sql turns it on for local, CI and a freshly seeded staging; this
--    migration turns it on only where sign-up is ALREADY open (the existing staging project). A new
--    production project has sign-up closed here, so it starts locked.

-- Rather fail (and be run again) than queue behind a long transaction. One transaction per file.
set local lock_timeout = '3s';

create table public.legal_document_sets (
  version text primary key check (version ~ '^[a-z0-9][a-z0-9.-]{0,31}$'),
  is_placeholder boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger legal_document_sets_set_updated_at before update on public.legal_document_sets
  for each row execute function private.set_updated_at();
insert into public.legal_document_sets (version, is_placeholder) values ('draft-1', true);

alter table public.legal_document_sets enable row level security;
revoke all on public.legal_document_sets from anon, authenticated;
grant select on public.legal_document_sets to anon, authenticated;
create policy legal_document_sets_select_all on public.legal_document_sets
  for select to anon, authenticated using (true);

alter table public.app_settings
  add column legal_version text not null default 'draft-1' references public.legal_document_sets (version),
  add column allow_placeholder_legal boolean not null default false;
comment on column public.app_settings.allow_placeholder_legal is
  'Local, CI and staging only: lets public_signup be on while the legal text is a placeholder. Never set it in production.';

update public.app_settings set allow_placeholder_legal = true where public_signup;

-- =============================================================================================
-- Public sign-up needs real legal text
-- =============================================================================================
create function private.check_signup_legal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.app_settings s
               join public.legal_document_sets d on d.version = s.legal_version
              where s.public_signup and d.is_placeholder and not s.allow_placeholder_legal) then
    raise exception 'legal_placeholder' using errcode = '23514',
      detail = 'public_signup needs reviewed legal text';
  end if;
  return null;
end;
$$;

revoke all on function private.check_signup_legal() from public, anon, authenticated;

create trigger app_settings_check_signup_legal after insert or update on public.app_settings
  for each row execute function private.check_signup_legal();
create trigger legal_document_sets_check_signup_legal after update on public.legal_document_sets
  for each row execute function private.check_signup_legal();

-- For migrations only. Adds the version if it is new and makes it the current one.
create function private.publish_legal_version(p_version text, p_is_placeholder boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_version is null or p_is_placeholder is null then
    raise exception 'invalid_input' using errcode = '22023', detail = 'p_version and p_is_placeholder are required';
  end if;
  insert into public.legal_document_sets (version, is_placeholder) values (p_version, p_is_placeholder)
  on conflict (version) do update set is_placeholder = excluded.is_placeholder;
  update public.app_settings set legal_version = p_version where id;
end;
$$;

revoke all on function private.publish_legal_version(text, boolean) from public, anon, authenticated;

-- =============================================================================================
-- Acceptances
-- =============================================================================================
create table public.legal_acceptances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  version text not null references public.legal_document_sets (version),
  locale text not null check (locale in ('en', 'ur')),
  accepted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint legal_acceptances_user_version_key unique (user_id, version)
);
create index legal_acceptances_version_idx on public.legal_acceptances (version);

alter table public.legal_acceptances enable row level security;
revoke all on public.legal_acceptances from anon, authenticated;
grant select on public.legal_acceptances to authenticated;
create policy legal_acceptances_select_own on public.legal_acceptances
  for select to authenticated using (user_id = (select auth.uid()));

-- Append-only for every role. The one exception: the cascade when the account itself is deleted.
create function private.legal_acceptances_append_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and not exists (select 1 from public.profiles p where p.id = old.user_id) then
    return old;
  end if;
  raise exception 'legal_acceptances_append_only' using errcode = '42501';
end;
$$;

revoke all on function private.legal_acceptances_append_only() from public, anon, authenticated;

create trigger legal_acceptances_append_only before update or delete on public.legal_acceptances
  for each row execute function private.legal_acceptances_append_only();
create trigger legal_acceptances_set_updated_at before update on public.legal_acceptances
  for each row execute function private.set_updated_at();

-- Records p_user_id's acceptance of the CURRENT version (the first time counts). Callers check the user.
create function private.record_legal_acceptance(p_user_id uuid, p_version text, p_locale text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_locale is null or p_locale not in ('en', 'ur') then
    raise exception 'invalid_input' using errcode = '22023', detail = 'locale';
  end if;
  if p_version is distinct from (select s.legal_version from public.app_settings s where s.id) then
    raise exception 'legal_version_outdated' using errcode = 'P0001';
  end if;
  insert into public.legal_acceptances (user_id, version, locale)
  values (p_user_id, p_version, p_locale)
  on conflict (user_id, version) do nothing;
end;
$$;

revoke all on function private.record_legal_acceptance(uuid, text, text) from public, anon, authenticated;

-- The caller accepts the version they were shown. legal_version_outdated: show the new one.
create function public.accept_legal_terms(p_version text, p_locale text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid and p.deleted_at is null) then
    raise exception 'account_inactive' using errcode = '42501';
  end if;
  perform private.record_legal_acceptance(v_uid, p_version, p_locale);
end;
$$;

-- The current version, for the pages and the sign-up form. Same answer for everyone.
create function public.get_legal_version()
returns table (version text, is_placeholder boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select d.version, d.is_placeholder
    from public.app_settings s join public.legal_document_sets d on d.version = s.legal_version
   where s.id;
$$;

-- The caller's own status, whatever it is, plus what the web app needs to decide on a screen:
-- { status: active|suspended|banned|deleted, legal_version, legal_accepted }. No reason, no note.
create function public.get_my_account_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles;
  v_version text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select * into v_profile from public.profiles p where p.id = v_uid;
  select s.legal_version into v_version from public.app_settings s where s.id;
  return jsonb_build_object(
    'status', case when v_profile.id is null or v_profile.deleted_at is not null then 'deleted'
                   else v_profile.status::text end,
    'legal_version', v_version,
    'legal_accepted', exists (select 1 from public.legal_acceptances la
                               where la.user_id = v_uid and la.version = v_version));
end;
$$;

revoke all on function public.accept_legal_terms(text, text) from public, anon;
revoke all on function public.get_legal_version() from public;
revoke all on function public.get_my_account_status() from public, anon;
grant execute on function public.accept_legal_terms(text, text) to authenticated;
grant execute on function public.get_legal_version() to anon, authenticated, service_role;
grant execute on function public.get_my_account_status() to authenticated;

-- =============================================================================================
-- complete_onboarding: one more optional argument (the rest is unchanged)
-- =============================================================================================
drop function public.complete_onboarding(text, text, public.gender, boolean, uuid, uuid[], text);

create function public.complete_onboarding(
  p_first_name text,
  p_last_initial text,
  p_gender public.gender,
  p_is_adult boolean,
  p_city_id uuid,
  p_interest_ids uuid[],
  p_locale text,
  p_legal_version text default null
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

  -- NULL until G4 ships the checkbox. With a version: accepted in the same transaction, or nothing is saved.
  if p_legal_version is not null then
    perform private.record_legal_acceptance(v_uid, p_legal_version, p_locale);
  end if;
end;
$$;

revoke all on function public.complete_onboarding(text, text, public.gender, boolean, uuid, uuid[], text, text)
  from public, anon;
grant execute on function public.complete_onboarding(text, text, public.gender, boolean, uuid, uuid[], text, text)
  to authenticated;

-- =============================================================================================
-- export_my_data: plus the caller's acceptances (the rest is unchanged)
-- =============================================================================================
create or replace function public.export_my_data()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select * into v_profile from public.profiles p where p.id = v_uid;
  if not found or v_profile.deleted_at is not null then
    raise exception 'account_inactive' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'exported_at', now(),
    'profile', (
      select to_jsonb(p) - 'deleted_at' || jsonb_build_object(
        'phone', (select u.phone from auth.users u where u.id = v_uid),
        'interests', coalesce((select jsonb_agg(i.slug order by i.slug)
                                 from public.user_interests ui
                                 join public.interests i on i.id = ui.interest_id
                                where ui.user_id = v_uid), '[]'::jsonb))
      from public.profiles p where p.id = v_uid),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
               'plan_id', m.plan_id, 'plan_title', p.title, 'plan_starts_at', p.starts_at,
               'role', m.role, 'status', m.status, 'requested_at', m.requested_at,
               'attended', m.attended, 'late_cancel', m.late_cancel, 'cancelled_at', m.cancelled_at,
               'cancel_reason', m.cancel_reason)
             order by m.requested_at, m.id)
      from public.plan_members m join public.plans p on p.id = m.plan_id
      where m.user_id = v_uid), '[]'::jsonb),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', msg.id, 'plan_id', msg.plan_id, 'body', msg.body,
               'created_at', msg.created_at, 'hidden', msg.hidden_at is not null)
             order by msg.created_at, msg.id)
      from public.messages msg
      where msg.sender_id = v_uid and msg.kind = 'user'), '[]'::jsonb),
    'ratings', coalesce((
      select jsonb_agg(jsonb_build_object(
               'plan_id', r.plan_id, 'score', r.score, 'comment', r.comment, 'created_at', r.created_at)
             order by r.created_at)
      from public.ratings r where r.rater_id = v_uid), '[]'::jsonb),
    'follows', jsonb_build_object(
      'following', coalesce((
        select jsonb_agg(jsonb_build_object('user_id', f.followee_id, 'created_at', f.created_at)
                         order by f.created_at)
        from public.follows f where f.follower_id = v_uid), '[]'::jsonb),
      'followers_count', (select count(*) from public.follows f where f.followee_id = v_uid)),
    'blocks', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', b.blocked_id, 'created_at', b.created_at)
                       order by b.created_at)
      from public.blocks b where b.blocker_id = v_uid), '[]'::jsonb),
    'reports', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', rp.id, 'target_type', rp.target_type, 'target_id', rp.target_id,
               'reason', rp.reason, 'details', rp.details, 'status', rp.status,
               'created_at', rp.created_at)
             order by rp.created_at)
      from public.reports rp where rp.reporter_id = v_uid), '[]'::jsonb),
    'legal_acceptances', coalesce((
      select jsonb_agg(jsonb_build_object(
               'version', la.version, 'locale', la.locale, 'accepted_at', la.accepted_at)
             order by la.accepted_at)
      from public.legal_acceptances la where la.user_id = v_uid), '[]'::jsonb));
end;
$$;
