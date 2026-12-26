import {
  actionsForDeletedAccount,
  actionsForTarget,
  type ReportAction,
  type ReportTargetType,
} from "@mahol/core";
import type { ModerationEvidence } from "@mahol/db";

/**
 * A kept copy of reported content, as the admin console shows it (Phase 2.5, G1/G4). It is what a
 * moderator needs to decide, and nothing that identifies who reported: no ids, no phone hash. Dates are
 * ISO strings, so it can cross from a server action to a client component.
 */
export interface EvidenceView {
  firstName: string | null;
  messageBody: string | null;
  planTitle: string | null;
  planDescription: string | null;
  planAreaName: string | null;
  planCostNote: string | null;
  /** The photo the plan had: its URL, null when it had none of its own. */
  planCoverUrl: string | null;
  profileBio: string | null;
  contentCreatedAt: string | null;
  planStartsAt: string | null;
  /** The copy shows the content as it was when it was reported, not as it was when it was deleted. */
  asReported: boolean;
  /** It was edited after the report: what the app shows now, or showed last, is something else. */
  changedSinceReport: boolean;
  /** When the copy was taken. */
  capturedAt: string;
  /** The latest day it is deleted (never later than 30 days after it was taken). */
  expiresAt: string;
  /** The person deleted their account: nobody is left to warn, suspend or tell. */
  accountDeleted: boolean;
  /** "ban" has something to act on (a live account, or a kept phone number). */
  canBan: boolean;
}

export function toEvidenceView(
  row: ModerationEvidence,
  planCoverUrl: string | null = null,
): EvidenceView {
  return {
    firstName: row.first_name,
    messageBody: row.message_body,
    planTitle: row.plan_title,
    planDescription: row.plan_description,
    planAreaName: row.plan_area_name,
    planCostNote: row.plan_cost_note,
    planCoverUrl,
    profileBio: row.profile_bio,
    contentCreatedAt: row.content_created_at,
    planStartsAt: row.plan_starts_at,
    asReported: row.reported_at !== null,
    changedSinceReport: row.changed_since_report,
    capturedAt: row.captured_at,
    expiresAt: row.expires_at,
    accountDeleted: row.account_deleted,
    canBan: row.can_ban,
  };
}

/**
 * The actions a moderator can take on a report. Once the account is gone only the number can be
 * blocked (and only if there is one to block) or the report closed; otherwise what fits the target.
 */
export function actionsForReport(
  targetType: ReportTargetType,
  state: { accountDeleted: boolean; canBan: boolean },
): ReportAction[] {
  if (!state.accountDeleted) return actionsForTarget(targetType);
  return actionsForDeletedAccount().filter((action) => action !== "ban" || state.canBan);
}
