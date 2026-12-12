import { MaholDbError } from "@mahol/db";

const LEAVE_KEYS = [
  "not_authenticated",
  "invalid_input",
  "membership_not_found",
  "plan_not_found",
  "host_cannot_leave",
  "invalid_state",
] as const;
export type LeaveErrorKey = (typeof LEAVE_KEYS)[number] | "generic";

const DELETE_KEYS = ["not_authenticated", "invalid_input"] as const;
export type DeleteErrorKey = (typeof DELETE_KEYS)[number] | "generic";

/** Message key (`myPlans.leave.errors.<key>`) for a failed leave: the code when we have words for it. */
export function leaveErrorKey(code: string): LeaveErrorKey {
  return LEAVE_KEYS.find((key) => key === code) ?? "generic";
}

/** Message key (`myPlans.deleteDraft.errors.<key>`) for a failed draft delete. */
export function deleteErrorKey(code: string): DeleteErrorKey {
  return DELETE_KEYS.find((key) => key === code) ?? "generic";
}

/** The stable code of a failure; anything that is not a database refusal is "generic" (and gets rethrown). */
export function errorCode(error: unknown): string {
  return error instanceof MaholDbError && error.code !== "unknown" ? error.code : "generic";
}
