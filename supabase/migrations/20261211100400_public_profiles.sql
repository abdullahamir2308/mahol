-- public_profiles: the only way clients read other people's profiles (§3.5).
--
-- Rules (viewer = auth.uid()):
--   * anon: no access (no grant).
--   * hide_from_men: the row is returned only to female viewers (unknown gender counts as not
--     female), the user themself and admins.
--   * banned or soft-deleted users are hidden from everyone except admins (deleted: nobody).
--   * avatar_path is null unless photo_visibility allows it:
--       everyone -> any signed-in viewer; women -> female viewers;
--       members -> viewers who are approved in the same plan (host counts); nobody -> self/admin.
--   * Sensitive columns (gender, birth_year, role, status, locale, privacy flags) are not exposed.
--
-- The view runs with its owner's rights (security_invoker = false) on purpose: profiles RLS lets
-- users read only their own row, and this view is the vetted projection for everyone else. It is
-- marked security_barrier so user predicates cannot be pushed below the privacy filter.

create function private.shares_approved_plan(p_user_a uuid, p_user_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.plan_members a
    join public.plan_members b on b.plan_id = a.plan_id
    where a.user_id = p_user_a and a.status = 'approved'
      and b.user_id = p_user_b and b.status = 'approved'
  );
$$;

grant execute on function private.shares_approved_plan(uuid, uuid) to authenticated, service_role;

create view public.public_profiles
with (security_barrier = true, security_invoker = false)
as
with viewer as (
  select
    (select auth.uid()) as id,
    private.current_profile_gender() as gender,
    private.is_admin() as is_admin
)
select
  p.id,
  p.first_name,
  p.last_initial,
  p.city_id,
  p.bio,
  case
    when v.is_admin or p.id = v.id then p.avatar_path
    when p.photo_visibility = 'everyone' then p.avatar_path
    when p.photo_visibility = 'women' and v.gender = 'female' then p.avatar_path
    when p.photo_visibility = 'members' and private.shares_approved_plan(p.id, v.id) then p.avatar_path
    else null
  end as avatar_path,
  p.is_verified_host,
  p.reliability_score
from public.profiles p
cross join viewer v
where v.id is not null
  and p.deleted_at is null
  and (
    v.is_admin
    or p.id = v.id
    or (p.status <> 'banned' and (not p.hide_from_men or v.gender = 'female'))
  );

comment on view public.public_profiles is
  'Privacy-filtered profile projection (hide_from_men, photo_visibility). Clients must use this, not profiles.';

revoke all on public.public_profiles from anon, authenticated;
grant select on public.public_profiles to authenticated;
