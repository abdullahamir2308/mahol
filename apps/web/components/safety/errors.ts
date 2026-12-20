import { MaholDbError } from "@mahol/db";

/**
 * Message keys the safety flows have words for (`safety.report.errors.*`, `safety.block.errors.*`,
 * `share.family.errors.*`, `verify.errors.*`). Anything else is "generic". Pure; unit-tested.
 */
export const REPORT_ERROR_KEYS = [
  "rate_limited",
  "target_not_found",
  "not_authenticated",
  "invalid_reason",
  "details_too_long",
] as const;
export const BLOCK_ERROR_KEYS = ["user_not_found", "not_authenticated"] as const;
export const UNBLOCK_ERROR_KEYS = ["not_authenticated"] as const;
export const FAMILY_ERROR_KEYS = [
  "rate_limited",
  "plan_not_joinable",
  "plan_not_found",
  "not_authenticated",
  "link_not_found",
] as const;
export const PRIVACY_ERROR_KEYS = ["not_authenticated", "invalid_input"] as const;
export const VERIFY_ERROR_KEYS = [
  "rate_limited",
  "verification_pending",
  "already_verified",
  "file_not_found",
  "profile_incomplete",
  "not_authenticated",
] as const;

export function errorKey<K extends string>(keys: readonly K[], code: string): K | "generic" {
  return (keys as readonly string[]).includes(code) ? (code as K) : "generic";
}

/** The stable code of a database refusal, or "generic" for anything else (rethrown by callers). */
export function dbErrorCode(error: unknown): string {
  return error instanceof MaholDbError && error.code !== "unknown" ? error.code : "generic";
}

/** The first zod issue message when it is one of `keys`, else "invalid_input". */
export function zodCode(issues: readonly { message: string }[], keys: readonly string[]): string {
  const message = issues[0]?.message ?? "";
  return keys.includes(message) ? message : "invalid_input";
}
