/**
 * Stable error codes raised by the RPCs (supabase/migrations/*_plan_rpcs.sql and the Phase 2
 * migrations). `rate_limited` comes with SQLSTATE PT429 (HTTP 429); `details` names the limit.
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
  // Phase 2 (supabase/migrations/20261219*_p2_*.sql)
  "rate_limited",
  "user_not_found",
  "target_not_found",
  "report_not_found",
  "message_not_found",
  "verification_not_found",
  "link_not_found",
  "file_not_found",
  "already_verified",
  "verification_pending",
  // Phase 2.5: the phone hash key is missing from Vault (packages/db/README.md).
  "phone_check_unavailable",
  // Phase 2.5: the kept number was hashed with a key that no longer exists, so it can't be banned.
  "phone_hash_outdated",
  // Phase 2.6: admin_ban_with_linked with an account that isn't on the mailbox (any more). Nobody was banned.
  "linked_account_gone",
  // Phase 2.5: accepting a version that is no longer current; opening sign-up on placeholder text.
  "legal_version_outdated",
  "legal_placeholder",
  "plan_not_started",
  "attendance_closed",
  "not_eligible",
  "endpoint_taken",
  // Phase 2.6 (R7): admin_add_city with a name that is on the list already.
  "city_exists",
  "too_many_subscriptions",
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
  // Covers are frozen on cancelled/completed plans.
  "cover_locked",
  // Phase 2: plans.crew_id needs crew membership; multi-day plans need a verified host.
  "crew_not_found",
  "verified_host_required",
  // Phase 2.6: publishing while "hosts need a checked ID" is on and this host's wasn't checked.
  "host_check_required",
  // Phase 2.6: an account whose address isn't confirmed can't get a profile.
  "email_not_confirmed",
  // Phase 2.6 (R7): moving to a city that is switched off.
  "city_closed",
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
