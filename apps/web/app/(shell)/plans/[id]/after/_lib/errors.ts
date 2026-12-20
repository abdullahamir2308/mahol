import { MaholDbError } from "@mahol/db";

const KEYS = [
  "not_authenticated",
  "invalid_input",
  "plan_not_found",
  "membership_not_found",
  "plan_not_joinable",
  "plan_started",
  "plan_not_started",
  "attendance_closed",
  "invalid_state",
  "member_not_found",
  "not_eligible",
  "not_allowed",
] as const;

/** Message key under `after.errors` for a failed day-of or after-the-plan action. */
export type AfterErrorKey = (typeof KEYS)[number] | "generic";

export function afterErrorKey(code: string): AfterErrorKey {
  return KEYS.find((key) => key === code) ?? "generic";
}

/** Postgres SQLSTATE for "a row-level security policy refused this write". */
const RLS_VIOLATION = "42501";
const UNIQUE_VIOLATION = "23505";

/**
 * The stable code of a database refusal. A refused direct write (ratings, follows) has no error code
 * of ours, only the SQLSTATE: an RLS refusal means "not allowed for you" and a duplicate means the
 * row already exists. Anything else is "generic" and the caller rethrows it so it gets reported.
 */
export function afterErrorCode(error: unknown): string {
  if (!(error instanceof MaholDbError)) return "generic";
  if (error.code !== "unknown") return error.code;
  if (error.sqlState === RLS_VIOLATION) return "not_allowed";
  if (error.sqlState === UNIQUE_VIOLATION) return "duplicate";
  return "generic";
}
