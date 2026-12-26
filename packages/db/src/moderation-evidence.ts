import { isUuid, type MaholClient } from "./client";
import type { Database } from "./database.types";
import { MaholDbError, toMaholDbError } from "./errors";

/** Phase 2.5, G1; supabase/migrations/20261226110000_p25_evidence.sql and 20261226150100_p25_report_snapshots.sql. */

type EvidenceRow = Database["public"]["Functions"]["admin_view_evidence"]["Returns"][number];

/** Generated RPC types mark every column non-null; these can be null. */
type NullableColumn =
  | "offender_id"
  | "first_name"
  | "message_body"
  | "plan_title"
  | "plan_description"
  | "content_created_at"
  | "plan_starts_at"
  | "reported_at"
  | "profile_bio"
  | "plan_area_name"
  | "plan_cost_note"
  | "plan_cover_path"
  | "plan_cover_preset";

/**
 * A kept copy of reported content: as it was when this report was filed (`reported_at` is set; plans and
 * profiles), or else as it was when it was deleted. `changed_since_report`: it was edited in between.
 * `expires_at` is the latest day it is deleted.
 */
export type ModerationEvidence = Omit<EvidenceRow, NullableColumn> & {
  [K in NullableColumn]: EvidenceRow[K] | null;
};

/**
 * Moderators only (own session): which of these reports still have a kept copy. No content is read, so
 * nothing is audited and a list may call it.
 */
export async function adminEvidenceStatus(
  client: MaholClient,
  reportIds: readonly string[],
): Promise<Set<string>> {
  const ids = [...new Set(reportIds)];
  const kept = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await client.rpc("admin_evidence_status", {
      p_report_ids: ids.slice(i, i + 200),
    });
    if (error) throw toMaholDbError(error);
    for (const row of data ?? []) if (row.kept) kept.add(row.report_id);
  }
  return kept;
}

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
