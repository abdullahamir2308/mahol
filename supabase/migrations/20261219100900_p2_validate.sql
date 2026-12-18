-- Validate the constraints added NOT VALID earlier in Phase 2 schema v2 (separate migration, so the
-- ACCESS EXCLUSIVE locks taken to add them stay short; validation needs only SHARE UPDATE
-- EXCLUSIVE). Every existing row already satisfies them (notification_prefs defaults to {}, and
-- plans.crew_id was always NULL before crews existed).
alter table public.profiles validate constraint profiles_notification_prefs_shape;
alter table public.plans validate constraint plans_crew_id_fkey;

-- private.* stays internal: trigger functions created above got PUBLIC EXECUTE by default (the
-- schema's default-privileges revoke doesn't apply to the migration role). Triggers don't need it.
revoke execute on all functions in schema private from public, anon;
