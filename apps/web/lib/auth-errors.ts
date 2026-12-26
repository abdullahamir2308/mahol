/**
 * Maps Supabase Auth errors to human-readable catalog keys
 * (`auth.errors.<code>` in packages/i18n). Pure and client-safe; unit-tested.
 */

export const AUTH_ERROR_CODES = [
  "invalid_phone",
  "invalid_code",
  "rate_limited",
  "network",
  "sms_failed",
  "signup_closed",
  /** The number was banned (or belongs to an account banned or suspended and then deleted). */
  "phone_blocked",
  // Codes by e-mail and Google (Phase 2.6, R8).
  "invalid_email",
  "invalid_email_code",
  /** The code couldn't be sent, for whatever reason. A banned address reads this too, while sign-up is open. */
  "email_failed",
  /**
   * The code was right, but the database refused to confirm the address: too many accounts on this mailbox today,
   * or a ban. Auth reports both as a general database error, so the words fit both.
   */
  "email_verify_failed",
  "email_day_limit",
  "email_month_limit",
  /** Too many new accounts this hour, in total or from this connection. */
  "signup_limit",
  /** A throw-away e-mail service. */
  "email_not_accepted",
  "google_failed",
  /** Google's script didn't load. Set by the page itself. */
  "google_unavailable",
  /** A Google account whose address Google hasn't verified. */
  "invalid_account",
  "unknown",
] as const;

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];

/** Seconds before "Send a new code" is enabled again. */
export const RESEND_COOLDOWN_SECONDS = 60;

interface ErrorLike {
  name?: unknown;
  status?: unknown;
  code?: unknown;
  message?: unknown;
}

export interface AuthErrorContext {
  /** request: asking for a code. verify: the code, or Google's proof. */
  step: "request" | "verify";
  /** Default: phone. */
  method?: "phone" | "email" | "google";
}

/**
 * Messages of our own Auth hooks (private.hook_before_user_created, send-email); Auth passes them on as the
 * error message. Looked at before the HTTP status: some come with 429.
 */
const HOOK_MESSAGES = new Map<string, AuthErrorCode>([
  ["signup_closed", "signup_closed"],
  ["signup_limit", "signup_limit"],
  ["email_not_accepted", "email_not_accepted"],
  ["invalid_account", "invalid_account"],
  ["email_refused: daily_limit", "email_day_limit"],
  ["email_refused: monthly_limit", "email_month_limit"],
]);

export function authErrorCode(error: unknown, context: AuthErrorContext): AuthErrorCode {
  if (!error || typeof error !== "object") return "unknown";
  const e = error as ErrorLike;
  const name = typeof e.name === "string" ? e.name : "";
  const status = typeof e.status === "number" ? e.status : undefined;
  const code = typeof e.code === "string" ? e.code : "";
  const message = typeof e.message === "string" ? e.message.toLowerCase() : "";

  const fromHook = HOOK_MESSAGES.get(message);
  if (fromHook) return fromHook;
  const method = context.method ?? "phone";
  // Any other refusal of the Send Email hook, or a hook that didn't answer: no code went out.
  if (method === "email" && (message.startsWith("email_refused:") || code.startsWith("hook_"))) {
    return "email_failed";
  }

  // Auth answered, with an error of its own. supabase-js names that like a lost connection, which it isn't.
  if (status !== undefined && status >= 500) {
    if (method === "google") return "google_failed";
    if (method === "email" && context.step === "request") return "email_failed";
    // 502 to 504 are the connection's or the gateway's trouble: "network", below.
    if (method === "email" && status === 500) return "email_verify_failed";
  }

  // fetch() failed (offline, DNS, timeout): supabase-js wraps it in AuthRetryableFetchError.
  if (
    name === "AuthRetryableFetchError" ||
    name === "TypeError" ||
    code === "request_timeout" ||
    status === 0 ||
    status === 502 ||
    status === 503 ||
    status === 504
  ) {
    return "network";
  }

  if (
    status === 429 ||
    code === "over_sms_send_rate_limit" ||
    code === "over_email_send_rate_limit" ||
    code === "over_request_rate_limit" ||
    message.includes("for security purposes")
  ) {
    return "rate_limited";
  }

  if (message === "invalid_phone") return "invalid_phone";
  // The hook stopped saying this in 20261226150000 (POST /auth/otp asks the database itself). Kept for a
  // database that hasn't got that migration yet.
  if (message === "phone_blocked") return "phone_blocked";
  // The ban list's key is missing (packages/db/README.md): nothing the visitor can fix, and it must
  // not read as "blocked". The hook refuses and no code is sent.
  if (message === "phone_check_unavailable") return "unknown";

  if (method === "google") return "google_failed";

  if (context.step === "request" && method === "email") {
    if (code === "validation_failed" || code === "email_address_invalid") return "invalid_email";
    if (code === "otp_disabled" || code === "signup_disabled") return "signup_closed";
    return "email_failed";
  }
  if (context.step === "request") {
    if (code === "validation_failed" || message.includes("invalid phone")) return "invalid_phone";
    // shouldCreateUser: false (public_signup off) and the number has no account yet.
    if (code === "otp_disabled" || code === "signup_disabled") return "signup_closed";
    if (code === "sms_send_failed" || code === "phone_provider_disabled") return "sms_failed";
    return "unknown";
  }

  // Verify step. Supabase Auth answers otp_expired for a wrong code AND for an old one, and the
  // code lifetime differs per environment, so one message covers both ("wrong or expired").
  if (code === "otp_expired" || status === 403 || code === "validation_failed") {
    return method === "email" ? "invalid_email_code" : "invalid_code";
  }
  return "unknown";
}

/** Seconds left on the resend timer (never negative). */
export function resendSecondsLeft(sentAt: number | null, now: number): number {
  if (!sentAt) return 0;
  const left = Math.ceil(RESEND_COOLDOWN_SECONDS - (now - sentAt) / 1000);
  return Math.max(0, left);
}

/** 75 -> "1:15", 9 -> "0:09". Always rendered left-to-right. */
export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
