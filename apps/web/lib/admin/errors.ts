import { MaholDbError } from "@mahol/db";

/**
 * Stable error keys for the admin console; each has a message at `admin.errors.<key>`. The database puts
 * its code in the error message (see packages/db/src/errors.ts), so this reads `message` rather than the
 * typed `code`, which does not list the admin-only codes.
 */
export const ADMIN_ERROR_KEYS = [
  "not_authenticated",
  "forbidden",
  "not_found",
  "invalid_state",
  "invalid_input",
  "rate_limited",
  "host_not_allowed",
  "duplicate_plan",
  "starts_in_past",
  "category_requires_women_only",
  "verified_host_required",
  "invalid_phone",
  "reason_has_number",
  "phone_check_unavailable",
  "invalid_email",
  "reason_has_contact",
  "email_limit_not_lower",
  "host_check_required",
  "linked_account_gone",
  "city_exists",
  "word_exists",
  "invalid_word",
  "unknown",
] as const;
export type AdminErrorKey = (typeof ADMIN_ERROR_KEYS)[number];

const BY_MESSAGE: Record<string, AdminErrorKey> = {
  not_authenticated: "not_authenticated",
  account_inactive: "forbidden",
  forbidden: "forbidden",
  user_not_found: "not_found",
  report_not_found: "not_found",
  verification_not_found: "not_found",
  message_not_found: "not_found",
  target_not_found: "not_found",
  plan_not_found: "not_found",
  invalid_state: "invalid_state",
  invalid_input: "invalid_input",
  rate_limited: "rate_limited",
  host_not_allowed: "host_not_allowed",
  duplicate_plan: "duplicate_plan",
  starts_in_past: "starts_in_past",
  category_requires_women_only: "category_requires_women_only",
  verified_host_required: "verified_host_required",
  // Phase 2.5: the phone gate cannot work out the number's hash (the server secret is missing).
  phone_check_unavailable: "phone_check_unavailable",
  // Phase 2.6: publishing needs a host whose ID was checked (app_settings.hosts_need_checked_id).
  host_check_required: "host_check_required",
  // A ticked account on the same mailbox was deleted meanwhile: the whole ban was undone.
  linked_account_gone: "linked_account_gone",
  // The kept number can't be banned any more: it was hashed with a key that is gone.
  city_exists: "city_exists",
  phone_hash_outdated: "phone_check_unavailable",
};

/** The database refuses it with a check constraint, so its name is inside a longer message. */
const EMAIL_LIMIT_CONSTRAINT = "app_settings_email_signups_below_total";

export function adminErrorKey(error: unknown): AdminErrorKey {
  if (error instanceof Object && "message" in error) {
    if (String(error.message).includes(EMAIL_LIMIT_CONSTRAINT)) return "email_limit_not_lower";
  }
  if (error instanceof MaholDbError) return BY_MESSAGE[error.message] ?? "unknown";
  if (error && typeof error === "object" && "message" in error) {
    const message = String((error as { message: unknown }).message).trim();
    return BY_MESSAGE[message] ?? "unknown";
  }
  return "unknown";
}
