/**
 * Stable error codes raised by the membership RPCs (supabase/migrations/*_plan_rpcs.sql).
 * The database puts the code in the error message; switch on `MaholDbError.code` in the UI.
 */
export const RPC_ERROR_CODES = [
  "not_authenticated",
  "invalid_input",
  "account_inactive",
  "profile_incomplete",
  "plan_not_found",
  "member_not_found",
  "membership_not_found",
  "forbidden",
  "already_host",
  "plan_not_joinable",
  "plan_started",
  "join_not_allowed",
  "invalid_state",
  "member_not_eligible",
  "host_cannot_leave",
] as const;

export type RpcErrorCode = (typeof RPC_ERROR_CODES)[number];

/** Codes raised by table guard triggers on direct writes (plans, profiles, plan_private). */
export const GUARD_ERROR_CODES = [
  "protected_column",
  "gender_locked",
  "under_18",
  "invalid_status",
  "invalid_status_transition",
  "starts_in_past",
  "audience_locked",
  "capacity_below_taken",
  "category_requires_women_only",
  // plans_before_update: publishing or moving a plan the caller may no longer host (can_host_plan).
  "host_not_allowed",
] as const;

export type GuardErrorCode = (typeof GUARD_ERROR_CODES)[number];

export type MaholErrorCode = RpcErrorCode | GuardErrorCode | "unknown";

const KNOWN = new Set<string>([...RPC_ERROR_CODES, ...GUARD_ERROR_CODES]);

/** Shape of a PostgREST error as returned by supabase-js. */
export interface PostgrestLikeError {
  message: string;
  code?: string | null;
  details?: string | null;
  hint?: string | null;
}

export class MaholDbError extends Error {
  readonly code: MaholErrorCode;
  /** Postgres SQLSTATE (e.g. P0002, 42501) when available. */
  readonly sqlState: string | null;
  readonly details: string | null;

  constructor(
    code: MaholErrorCode,
    message: string,
    sqlState: string | null,
    details: string | null,
  ) {
    super(message);
    this.name = "MaholDbError";
    this.code = code;
    this.sqlState = sqlState;
    this.details = details;
  }
}

export function isMaholErrorCode(value: string): value is Exclude<MaholErrorCode, "unknown"> {
  return KNOWN.has(value);
}

/** Map a supabase-js / PostgREST error to a MaholDbError with a stable `code`. */
export function toMaholDbError(error: PostgrestLikeError): MaholDbError {
  const message = (error.message ?? "").trim();
  const code: MaholErrorCode = isMaholErrorCode(message) ? message : "unknown";
  return new MaholDbError(
    code,
    message || "Database error",
    error.code ?? null,
    error.details ?? null,
  );
}
