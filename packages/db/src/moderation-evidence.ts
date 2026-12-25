import { isUuid, type MaholClient } from "./client";
import type { Database } from "./database.types";
import { MaholDbError, toMaholDbError } from "./errors";

/** Phase 2.5, G1; supabase/migrations/20261226110000_p25_evidence.sql. */

type EvidenceRow = Database["public"]["Functions"]["admin_view_evidence"]["Returns"][number];

/** Generated RPC types mark every column non-null; these can be null. */
type NullableColumn =
  | "offender_id"
  | "first_name"
  | "message_body"
  | "plan_title"
  | "plan_description"
  | "content_created_at"
  | "plan_starts_at";

/** A kept copy of reported content. `expires_at` is the latest day it is deleted. */
export type ModerationEvidence = Omit<EvidenceRow, NullableColumn> & {
  [K in NullableColumn]: EvidenceRow[K] | null;
};

/**
 * Moderators only (own session): kept copies for these reports; reports without one are left out.
 * Every copy returned is audited as `evidence.view`, so call it when a moderator opens a report,
 * not to decorate a list.
 */
export async function adminViewEvidence(
  client: MaholClient,
  reportIds: readonly string[],
): Promise<ModerationEvidence[]> {
  const ids = [...new Set(reportIds)];
  if (ids.length < 1 || ids.length > 100 || !ids.every((id) => isUuid(id)))
    throw new MaholDbError("invalid_input", "invalid_input", "22023", "reportIds: 1..100 uuids");
  const { data, error } = await client.rpc("admin_view_evidence", { p_report_ids: ids });
  if (error) throw toMaholDbError(error);
  return data ?? [];
}
