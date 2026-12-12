-- contract: revokes client SELECT on the public.public_profiles view (no data or object dropped).
-- Clients read profiles through public.get_public_profiles(uuid[]) since 20261212200000; the web
-- app switched in the same release. The view stays for internal use: get_public_profiles reads
-- through it, so its privacy rules (onboarding, hide_from_men, photo_visibility) live in one place.
--
-- Security review finding: any onboarded user could `select *` the view and download every
-- profile (first name, initial, city, bio, avatar).
revoke all on public.public_profiles from anon, authenticated;

comment on view public.public_profiles is
  'Internal: privacy projection of profiles for the current auth.uid(). No client access; use get_public_profiles(ids).';
