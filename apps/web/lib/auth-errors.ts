/**
 * Maps Supabase Auth errors from the phone OTP flow to human-readable catalog keys
 * (`auth.errors.<code>` in packages/i18n). Pure and client-safe; unit-tested.
 */

export const AUTH_ERROR_CODES = [
  "invalid_phone",
  "invalid_code",
  "expired",
  "rate_limited",
  "network",
  "sms_failed",
  "signup_closed",
  "unknown",
] as const;

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];

/**
 * How long an SMS code stays valid. Supabase Auth answers `otp_expired` both for a wrong code and
 * for an old one, so the client tells them apart by the time since the code was sent.
 */
export const OTP_TTL_SECONDS = 60;

/** Seconds before "Send a new code" is enabled again. */
export const RESEND_COOLDOWN_SECONDS = 60;

interface ErrorLike {
  name?: unknown;
  status?: unknown;
  code?: unknown;
  message?: unknown;
}

export interface AuthErrorContext {
  step: "request" | "verify";
  /** Epoch ms when the code was (last) sent. */
  sentAt?: number | null;
  /** Epoch ms, injectable for tests. */
  now?: number;
}

export function authErrorCode(error: unknown, context: AuthErrorContext): AuthErrorCode {
  if (!error || typeof error !== "object") return "unknown";
  const e = error as ErrorLike;
  const name = typeof e.name === "string" ? e.name : "";
  const status = typeof e.status === "number" ? e.status : undefined;
  const code = typeof e.code === "string" ? e.code : "";
  const message = typeof e.message === "string" ? e.message.toLowerCase() : "";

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
    code === "over_request_rate_limit" ||
    message.includes("for security purposes")
  ) {
    return "rate_limited";
  }

  if (context.step === "request") {
    if (code === "validation_failed" || message.includes("invalid phone")) return "invalid_phone";
    // shouldCreateUser: false (public_signup off) and the number has no account yet.
    if (code === "otp_disabled" || code === "signup_disabled") return "signup_closed";
    if (code === "sms_send_failed" || code === "phone_provider_disabled") return "sms_failed";
    return "unknown";
  }

  // Verify step.
  if (code === "otp_expired" || status === 403 || code === "validation_failed") {
    const now = context.now ?? Date.now();
    const age = context.sentAt ? (now - context.sentAt) / 1000 : 0;
    return age > OTP_TTL_SECONDS ? "expired" : "invalid_code";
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
