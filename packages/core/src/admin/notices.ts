import type { ReportTargetType } from "../safety";
import type { ReportAction } from "./moderation";

/**
 * What a moderator's action tells people (docs/phases/phase-2.5.md 5A.3). Pure: the admin console
 * shows this before an action is confirmed, and a test keeps it in line with the database triggers
 * (`moderate_report`, `plans_notify`, `messages_hidden_notify`). Nothing here ever names the reporter
 * or the moderator's note.
 */

/**
 * A notice the person reads: the first four are notifications (in-app and push, catalog `notify.<id>`),
 * the last two are the screen a suspended or banned person sees after signing in (`accountStatus.<id>`).
 */
export const NOTICE_IDS = [
  "moderation_warning",
  "moderation_message_hidden",
  "moderation_plan_hidden",
  "plan_removed",
  "suspended",
  "banned",
] as const;
export type NoticeId = (typeof NOTICE_IDS)[number];

/** Who reads it: the person acted on, or (for a hidden plan) the people who had joined it. */
export type NoticeAudience = "person" | "members";

export interface PlannedNotice {
  audience: NoticeAudience;
  notice: NoticeId;
}

export interface NoticeContext {
  action: ReportAction;
  targetType: ReportTargetType;
  /** The reported person's account is gone: nobody is left to tell. */
  accountDeleted?: boolean;
}

export function plannedNotices({
  action,
  targetType,
  accountDeleted,
}: NoticeContext): PlannedNotice[] {
  switch (action) {
    case "dismiss":
      return [];
    case "warn":
      return accountDeleted ? [] : [{ audience: "person", notice: "moderation_warning" }];
    case "hide_content":
      if (targetType === "message") {
        return accountDeleted ? [] : [{ audience: "person", notice: "moderation_message_hidden" }];
      }
      if (targetType === "plan") {
        return [
          { audience: "person", notice: "moderation_plan_hidden" },
          { audience: "members", notice: "plan_removed" },
        ];
      }
      return [];
    case "suspend":
      return accountDeleted ? [] : [{ audience: "person", notice: "suspended" }];
    case "ban":
      // A deleted account can't read anything, but a new account with the same number is banned too.
      return [{ audience: "person", notice: "banned" }];
  }
}

/** True when a notice needs the plan title ({plan}). */
export function noticeNeedsPlan(notice: NoticeId): boolean {
  return (
    notice === "moderation_message_hidden" ||
    notice === "moderation_plan_hidden" ||
    notice === "plan_removed"
  );
}

/**
 * Actions that still make sense once the reported person's account is gone: only the number can be
 * blocked (`ban`), or the report closed. `suspend` answers `user_not_found` then, and nobody can be
 * warned or have content hidden from.
 */
export function actionsForDeletedAccount(): ReportAction[] {
  return ["dismiss", "ban"];
}
