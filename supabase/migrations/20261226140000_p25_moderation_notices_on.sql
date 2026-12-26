-- Phase 2.5, G4: switch the moderation notices on (the flag G1 added, off by default, in 20261226110100).
-- The notify templates (en, ur), the account-status screen and the admin previews ship in the same release.
-- Deploys run migrations, then functions, then web: until the notify function is live, a notice created
-- here is picked up, fails as an unknown type and is retried with backoff (nothing is lost; the in-app
-- list shows a neutral line meanwhile, see supabase/functions/notify/handler.ts).
-- To roll back the behaviour without a deploy: update public.app_settings set moderation_notices = false;
update public.app_settings set moderation_notices = true;
