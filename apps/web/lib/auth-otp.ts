/**
 * POST /auth/otp, the logic (W2.5). Server only. Order matters:
 *
 *   1. body shape (zod)                           400 invalid_phone / captcha_failed
 *   2. Cloudflare Turnstile siteverify            403 captcha_failed (503 if Cloudflare is down)
 *      (skipped only for the staging smoke bypass, lib/auth-smoke.ts)
 *   3. phone from an enabled country (database)   400 invalid_phone
 *   4. per-IP, then per-phone limits (Postgres)   429 rate_limited + Retry-After
 *   5. ban list, for a number without an account  403 phone_blocked
 *   6. one-time send allowance (Postgres)         503 when it can't be written: nothing is sent
 *   7. Supabase Auth signInWithOtp                200 / mapped Auth error
 *
 * Step 5 only tells the person. Auth's Before User Created hook refuses a blocked number by itself, with
 * the answer any other number gets, because everyone can read that one. So if the check fails, the request
 * goes on and still no code is sent.
 *
 * Step 6 is what tells our request apart from a direct call to Supabase's own /auth/v1/otp: the Send
 * SMS hook (supabase/functions/send-sms) delivers a code only when it finds, and uses up, an allowance
 * for that number. So unlike the limiter it fails closed.
 *
 * Nothing touches the database before Turnstile has passed, so a bot can't use this route to load
 * the database or use up a real person's per-phone budget. Every dependency is injected, so this is
 * unit-tested without the network.
 */
import {
  findPhoneCountry,
  OTP_RATE_LIMITS,
  OTP_SMOKE_RATE_LIMIT,
  otpRequestBodySchema,
  otpSmokeRequestBodySchema,
  type PhoneCountry,
} from "@mahol/core";
import { authErrorCode, type AuthErrorCode } from "./auth-errors";
import { browserTurnstileError, type TurnstileResult } from "./auth-turnstile";
import type { LimitCheck } from "./rate-limit-server";

export type OtpErrorCode = AuthErrorCode | "captcha_failed" | "unavailable";

export type OtpOutcome =
  | { status: 200; body: { ok: true } }
  | {
      status: 400 | 403 | 429 | 500 | 502 | 503;
      body: { ok: false; error: OtpErrorCode; retryAfter?: number };
    };

export interface OtpDeps {
  countries: () => Promise<readonly PhoneCountry[]>;
  /** null when production has no Turnstile secret (fail closed). */
  verifyCaptcha: ((token: string) => Promise<TurnstileResult>) | null;
  /**
   * null when no limiter is configured. `required` says whether that is fatal (production) or
   * just skipped (local dev, CI e2e builds without a service-role key).
   */
  limits: {
    check:
      | ((checks: { ip: string | null; phone: string; smoke: boolean }) => Promise<LimitCheck>)
      | null;
    required: boolean;
  };
  /**
   * May this number not create an account (check_phone_signup_block)? null when no service-role key is
   * configured (local): the hook still refuses it.
   */
  isBlocked: ((phone: string) => Promise<boolean>) | null;
  /**
   * Writes the one-time send allowance (create_otp_send_allowance). null when no service-role key is
   * configured: fatal where the limiter is `required`, skipped locally (the local stack's Postgres hook
   * doesn't ask for one).
   */
  allowSend: ((phone: string) => Promise<{ allowed: boolean; reason: string }>) | null;
  ip: string | null;
  /**
   * True only when the route accepted the staging smoke header (lib/auth-smoke.ts): Turnstile is
   * skipped, the token may be absent, and the limiter counts a budget of its own. The rest still runs.
   */
  captchaBypassed?: boolean;
  allowSignup: () => Promise<boolean>;
  sendOtp: (args: {
    phone: string;
    shouldCreateUser: boolean;
    locale: "en" | "ur";
  }) => Promise<{ error: unknown }>;
  log: (event: string, fields: Record<string, unknown>) => void;
}

function fail(
  status: 400 | 403 | 429 | 500 | 502 | 503,
  error: OtpErrorCode,
  retryAfter?: number,
): OtpOutcome {
  return { status, body: retryAfter ? { ok: false, error, retryAfter } : { ok: false, error } };
}

function statusFor(code: AuthErrorCode): 400 | 403 | 429 | 500 | 502 {
  switch (code) {
    case "invalid_phone":
      return 400;
    case "signup_closed":
    case "phone_blocked":
      return 403;
    case "rate_limited":
      return 429;
    case "network":
    case "sms_failed":
      return 502;
    default:
      return 500;
  }
}

/** The Send SMS hook's refusals and timeouts, which the general mapping doesn't know. */
function sendErrorCode(error: unknown): AuthErrorCode {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  // Our project-wide hourly limit: the same answer Auth's own limit gave ("wait, then try again").
  if (message === "sms_refused: send_cap_reached") return "rate_limited";
  const refused = typeof message === "string" && message.startsWith("sms_refused:");
  const unreachable = typeof code === "string" && code.startsWith("hook_");
  return refused || unreachable ? "sms_failed" : authErrorCode(error, { step: "request" });
}

export async function handleOtpRequest(raw: unknown, deps: OtpDeps): Promise<OtpOutcome> {
  const bypass = deps.captchaBypassed === true;
  const parsed = (bypass ? otpSmokeRequestBodySchema : otpRequestBodySchema).safeParse(raw);
  if (!parsed.success) {
    const captcha = parsed.error.issues.some((i) => i.path[0] === "turnstileToken");
    if (captcha) deps.log("auth.otp.captcha_missing", { browser: browserTurnstileError(raw) });
    return fail(400, captcha ? "captcha_failed" : "invalid_phone");
  }
  const { phone, turnstileToken, locale = "en" } = parsed.data;

  if (bypass) {
    // No phone, no secret in the log line.
    deps.log("otp.turnstile_bypassed", {});
  } else {
    if (!deps.verifyCaptcha) {
      deps.log("auth.otp.captcha_unconfigured", {});
      return fail(503, "unavailable");
    }
    const captcha = await deps.verifyCaptcha(turnstileToken ?? "");
    if (!captcha.ok) {
      deps.log("auth.otp.captcha_failed", { reason: captcha.reason, codes: captcha.codes });
      return captcha.reason === "unavailable"
        ? fail(503, "unavailable")
        : fail(403, "captcha_failed");
    }
  }

  const countries = await deps.countries();
  if (!findPhoneCountry(phone, countries)) return fail(400, "invalid_phone");

  if (deps.limits.check) {
    let result: LimitCheck;
    try {
      result = await deps.limits.check({ ip: deps.ip, phone, smoke: bypass });
    } catch (error) {
      // The limiter is a guard, not the product: a database hiccup shouldn't lock everyone out.
      // Turnstile already passed and Supabase Auth still applies its own per-phone limits.
      deps.log("auth.otp.limiter_error", { error: String(error).slice(0, 200) });
      result = { allowed: true };
    }
    if (!result.allowed) {
      deps.log("auth.otp.rate_limited", { rule: result.rule });
      return fail(429, "rate_limited", result.retryAfterSeconds);
    }
  } else if (deps.limits.required) {
    deps.log("auth.otp.limiter_unconfigured", {});
    return fail(503, "unavailable");
  }

  if (deps.isBlocked) {
    let blocked = false;
    try {
      blocked = await deps.isBlocked(phone);
    } catch {
      // Not the error text: a database message may quote the phone.
      deps.log("auth.otp.block_check_error", {});
    }
    if (blocked) {
      deps.log("auth.otp.phone_blocked", {});
      return fail(403, "phone_blocked");
    }
  }

  // Server-side, so the sign-up gate can't be flipped by the browser (the DB hook is still the gate).
  const shouldCreateUser = await deps.allowSignup();

  if (deps.allowSend) {
    let allowance: { allowed: boolean; reason: string };
    try {
      allowance = await deps.allowSend(phone);
    } catch {
      // Not the error text: a database message may quote the phone.
      allowance = { allowed: false, reason: "error" };
    }
    if (!allowance.allowed) {
      deps.log("auth.otp.allowance_refused", { reason: allowance.reason });
      return allowance.reason === "invalid_phone"
        ? fail(400, "invalid_phone")
        : fail(503, "unavailable");
    }
  } else if (deps.limits.required) {
    deps.log("auth.otp.allowance_unconfigured", {});
    return fail(503, "unavailable");
  }

  let sent: { error: unknown };
  try {
    sent = await deps.sendOtp({ phone, shouldCreateUser, locale });
  } catch (error) {
    sent = { error };
  }
  if (sent.error) {
    const code = sendErrorCode(sent.error);
    deps.log("auth.otp.send_failed", { code });
    return fail(statusFor(code), code);
  }
  return { status: 200, body: { ok: true } };
}

/**
 * The limiter checks for one request: per IP (when known), then per phone (hour, then day). A smoke
 * request has only its own limit per phone, so deploys neither run into people's limits nor use them up.
 */
export function otpLimitChecks(ip: string | null, phone: string, smoke = false) {
  if (smoke) return [{ rule: OTP_SMOKE_RATE_LIMIT, subject: phone }];
  return [
    ...(ip ? [{ rule: OTP_RATE_LIMITS.ipHour, subject: ip }] : []),
    { rule: OTP_RATE_LIMITS.phoneHour, subject: phone },
    { rule: OTP_RATE_LIMITS.phoneDay, subject: phone },
  ];
}
