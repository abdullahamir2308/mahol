-- contract: drops the storage policy host_verifications_select_own_or_viewed and the helper
-- private.can_read_verification_object(text); the bucket's read policy becomes owner-only
-- (host_verifications_select_own). W2.8 M2, second half.
--
-- Why it is safe now: the web app signs a moderator's verification links server-side with the
-- service role, and only after admin_view_verification(id) succeeded with the moderator's own session
-- (audit row first; apps/web/lib/admin/verification-files.ts). So no API role needs to read another
-- person's ID documents any more. admin_view_verification and private.verification_view_grants are
-- unchanged (the grant rows stay as a record of each five-minute view window).
--
-- Rollout: ship the web change first (it works with either policy), then this migration. Apps older
-- than that change can no longer show documents to moderators once this runs.

drop policy host_verifications_select_own_or_viewed on storage.objects;

create policy host_verifications_select_own on storage.objects
  for select to authenticated
  using (
    bucket_id = 'host-verifications'
    and (select private.is_active_caller())
    and split_part(name, '/', 1) = (select auth.uid())::text
  );

drop function private.can_read_verification_object(text);
