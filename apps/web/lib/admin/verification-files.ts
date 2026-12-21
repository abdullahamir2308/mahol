/**
 * Signs the three files of ONE host verification for a moderator (W2.8 M2).
 *
 * Moderators have no storage read on `host-verifications` (only the owner does), so the links are
 * signed here with the service role. Call this ONLY after `admin_view_verification(id)` succeeded with
 * the moderator's own session: that call checks the role and that the request is pending with its
 * files present, writes the audit row, and returns these exact paths. Nothing else may reach here.
 */
import "server-only";
import { serviceRoleClient, type ServiceRoleClient } from "../supabase/service-role";
import { SIGNED_URL_TTL_SECONDS, VERIFICATION_BUCKET } from "./constants";

export class SigningUnavailableError extends Error {
  constructor() {
    super("verification_signing_unavailable: no service-role key configured");
  }
}

/** Per-path signed URL (null when that file is missing), same order as `paths`. Throws when signing fails. */
export async function signVerificationFiles(
  paths: readonly string[],
  client: ServiceRoleClient | null = serviceRoleClient("verification-files"),
): Promise<(string | null)[]> {
  if (!client) throw new SigningUnavailableError();
  const { data, error } = await client.storage
    .from(VERIFICATION_BUCKET)
    .createSignedUrls([...paths], SIGNED_URL_TTL_SECONDS);
  if (error) throw error;
  return paths.map((_, i) => {
    const row = data?.[i];
    return row && !row.error && row.signedUrl ? row.signedUrl : null;
  });
}
