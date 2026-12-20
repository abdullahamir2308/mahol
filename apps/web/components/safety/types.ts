import type { ReportTargetType } from "@mahol/core";

/** Something a person can report: a user, a plan or a chat message. */
export interface SafetyTarget {
  type: ReportTargetType;
  id: string;
}
