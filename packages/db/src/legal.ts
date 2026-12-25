import type { MaholClient, TableRow } from "./client";
import { MaholDbError, toMaholDbError } from "./errors";

/**
 * Terms, privacy and guidelines: the current version, the caller's acceptance, and the caller's
 * account status (Phase 2.5, G1; supabase/migrations/20261226110200_p25_legal_consent.sql).
 */

export interface LegalVersion {
  version: string;
  /** The text hasn't been reviewed yet: show the draft banner. */
  isPlaceholder: boolean;
}

export type MyAccountState = TableRow<"profiles">["status"] | "deleted";

export interface MyAccountStatus {
  status: MyAccountState;
  legalVersion: string;
  /** True when the caller accepted `legalVersion`. */
  legalAccepted: boolean;
}

/** The current version (works signed out). */
export async function getLegalVersion(client: MaholClient): Promise<LegalVersion> {
  const { data, error } = await client.rpc("get_legal_version");
  if (error) throw toMaholDbError(error);
  const row = data?.[0];
  if (!row) throw new MaholDbError("unknown", "Empty RPC response", null, null);
  return { version: row.version, isPlaceholder: row.is_placeholder };
}

/**
 * The signed-in user accepts the version they were shown. `legal_version_outdated` when a newer one
 * was published meanwhile: show that one and ask again. Accepting twice is harmless.
 */
export async function acceptLegalTerms(
  client: MaholClient,
  version: string,
  locale: "en" | "ur",
): Promise<void> {
  const { error } = await client.rpc("accept_legal_terms", {
    p_version: version,
    p_locale: locale,
  });
  if (error) throw toMaholDbError(error);
}

/** The signed-in user's own status; works for suspended and banned people too. */
export async function getMyAccountStatus(client: MaholClient): Promise<MyAccountStatus> {
  const { data, error } = await client.rpc("get_my_account_status");
  if (error) throw toMaholDbError(error);
  const raw = data as Record<string, unknown> | null;
  if (typeof raw?.status !== "string" || typeof raw.legal_version !== "string")
    throw new MaholDbError("unknown", "Empty RPC response", null, null);
  return {
    status: raw.status as MyAccountState,
    legalVersion: raw.legal_version,
    legalAccepted: raw.legal_accepted === true,
  };
}
