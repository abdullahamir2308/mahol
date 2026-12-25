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
  contentCreatedAt: string | null;
  planStartsAt: string | null;
  /** When the copy was taken. */
  capturedAt: string;
  /** The latest day it is deleted (never later than 30 days after it was taken). */
  expiresAt: string;
  /** The person deleted their account: nobody is left to warn, suspend or tell. */
  accountDeleted: boolean;
  /** "ban" has something to act on (a live account, or a kept phone number). */
  canBan: boolean;
}

export function toEvidenceView(row: ModerationEvidence): EvidenceView {
  return {
    firstName: row.first_name,
    messageBody: row.message_body,
    planTitle: row.plan_title,
    planDescription: row.plan_description,
    contentCreatedAt: row.content_created_at,
    planStartsAt: row.plan_starts_at,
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
