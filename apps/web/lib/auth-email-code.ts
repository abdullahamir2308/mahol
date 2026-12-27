/**
 * POST /auth/email-code, the logic (Phase 2.6, R8). Server only. Built like the phone route
 * (lib/auth-otp.ts); order matters:
 *
 *   1. body shape (zod)                              400 invalid_email / captcha_failed
 *   2. Cloudflare Turnstile siteverify               403 captcha_failed (503 if Cloudflare is down)
 *   3. limits per connection, then per address       429 rate_limited + Retry-After
 *   4. request_email_code (Postgres, one transaction) the day's and month's limit, then who may join and the
 *      limits on new accounts, then the one-time permission to send. 503 when it can't be asked.
 *   5. Supabase Auth signInWithOtp                   200 / mapped Auth error
 *
 * Step 4 is what tells our request apart from a direct call to Supabase's own /auth/v1/otp: the Send Email
 * hook (supabase/functions/send-email) delivers a code only when it finds, and uses up, that permission. The
 * permission belongs to this one request: a random value, the permit, travels to the hook inside the redirect
 * address, and the database knows its hash. Nobody ever opens that address: the e-mail has no link.
 *
 * Nothing touches the database before Turnstile has passed. Every dependency is injected, so this is
 * unit-tested without the network. No log line ever holds the address.
 */
import { EMAIL_CODE_RATE_LIMITS, emailCodeRequestBodySchema, emailLimitSubject } from "@mahol/core";
import { createHash, randomBytes } from "node:crypto";
import type { EmailCodePermission, EmailCodeReason } from "@mahol/db";
import { authErrorCode, type AuthErrorCode } from "./auth-errors";
import { browserTurnstileError, type TurnstileResult } from "./auth-turnstile";
import type { LimitCheck } from "./rate-limit-server";

export type EmailCodeErrorCode = AuthErrorCode | "captcha_failed" | "unavailable";

type FailStatus = 400 | 403 | 429 | 500 | 502 | 503;
export type EmailCodeOutcome =
  | { status: 200; body: { ok: true } }
  | { status: FailStatus; body: { ok: false; error: EmailCodeErrorCode; retryAfter?: number } };

export interface EmailCodeDeps {
  /** null when production has no Turnstile secret (fail closed). */
  verifyCaptcha: ((token: string) => Promise<TurnstileResult>) | null;
  /** null when no limiter is configured: refused where it is `required`, skipped locally. */
  limits: {
    check: ((checks: { ip: string | null; email: string }) => Promise<LimitCheck>) | null;
    required: boolean;
  };
  /** null when no service-role key is configured: then nothing can be sent, locally too. */
  permission:
    | ((args: {
        email: string;
        ip: string | null;
        locale: "en" | "ur";
        permitHash: string;
      }) => Promise<EmailCodePermission>)
    | null;
  ip: string | null;
  sendOtp: (args: {
    email: string;
    shouldCreateUser: boolean;
    locale: "en" | "ur";
    /** For Auth's `emailRedirectTo`. Holds the permit: never log it. */
    redirectTo: string;
  }) => Promise<{ error: unknown }>;
  /** The site's address, as Auth knows it (its site_url or redirect allow-list). */
  siteUrl: string;
  log: (event: string, fields: Record<string, unknown>) => void;
}

function fail(status: FailStatus, error: EmailCodeErrorCode, retryAfter?: number) {
  return {
    status,
    body: retryAfter ? { ok: false, error, retryAfter } : { ok: false, error },
  } as EmailCodeOutcome;
}

/** What the person reads for each answer of request_email_code. Turnstile has passed, so it may be plain. */
const REFUSALS: Record<
  Exclude<EmailCodeReason, "ok" | "existing_account">,
  [FailStatus, EmailCodeErrorCode]
> = {
  invalid_email: [400, "invalid_email"],
  email_not_accepted: [403, "email_not_accepted"],
  // The words of any code that couldn't be sent, with whom to write to: never "you are banned" to somebody
  // who hasn't proved that the address is theirs.
  blocked: [502, "email_failed"],
  signup_closed: [403, "signup_closed"],
  signup_limit: [429, "signup_limit"],
  email_limit: [429, "signup_limit"],
  connection_limit: [429, "signup_limit"],
  daily_limit: [429, "email_day_limit"],
  monthly_limit: [429, "email_month_limit"],
  not_configured: [503, "unavailable"],
  unavailable: [503, "unavailable"],
};

function statusFor(code: AuthErrorCode): FailStatus {
  switch (code) {
    case "invalid_email":
      return 400;
    case "signup_closed":
    case "email_not_accepted":
      return 403;
    case "rate_limited":
    case "signup_limit":
    case "email_day_limit":
    case "email_month_limit":
      return 429;
    case "network":
    case "email_failed":
      return 502;
    default:
      return 500;
  }
}

export async function handleEmailCodeRequest(
  raw: unknown,
  deps: EmailCodeDeps,
): Promise<EmailCodeOutcome> {
  const parsed = emailCodeRequestBodySchema.safeParse(raw);
  if (!parsed.success) {
    const captcha = parsed.error.issues.some((i) => i.path[0] === "turnstileToken");
    if (captcha) deps.log("auth.email.captcha_missing", { browser: browserTurnstileError(raw) });
    return fail(400, captcha ? "captcha_failed" : "invalid_email");
  }
  const { email, turnstileToken, locale = "en" } = parsed.data;

  if (!deps.verifyCaptcha) {
    deps.log("auth.email.captcha_unconfigured", {});
    return fail(503, "unavailable");
  }
  const captcha = await deps.verifyCaptcha(turnstileToken);
  if (!captcha.ok) {
    deps.log("auth.email.captcha_failed", { reason: captcha.reason, codes: captcha.codes });
    return captcha.reason === "unavailable"
      ? fail(503, "unavailable")
      : fail(403, "captcha_failed");
  }

  if (deps.limits.check) {
    let result: LimitCheck;
    try {
      result = await deps.limits.check({ ip: deps.ip, email });
    } catch (error) {
      // As for phones: the limiter is a guard, not the product. The daily limit below still holds.
      deps.log("auth.email.limiter_error", { error: String(error).slice(0, 200) });
      result = { allowed: true };
    }
    if (!result.allowed) {
      deps.log("auth.email.rate_limited", { rule: result.rule });
      return fail(429, "rate_limited", result.retryAfterSeconds);
    }
  } else if (deps.limits.required) {
    deps.log("auth.email.limiter_unconfigured", {});
    return fail(503, "unavailable");
  }

  if (!deps.permission) {
    deps.log("auth.email.permission_unconfigured", {});
    return fail(503, "unavailable");
  }
  const permit = randomBytes(32).toString("base64url");
  let permission: EmailCodePermission;
  try {
    permission = await deps.permission({
      email,
      ip: deps.ip,
      locale,
      permitHash: createHash("sha256").update(permit).digest("hex"),
    });
  } catch {
    // Not the error text: a database message may quote the address.
    deps.log("auth.email.permission_error", {});
    return fail(503, "unavailable");
  }
  if (permission.allowed !== true) {
    deps.log("auth.email.refused", {
      reason: permission.reason,
      newAccount: permission.new_account,
    });
    const [status, code] = REFUSALS[permission.reason as keyof typeof REFUSALS] ?? [
      503,
      "unavailable",
    ];
    return fail(status, code);
  }

  let sent: { error: unknown };
  try {
    sent = await deps.sendOtp({
      email,
      shouldCreateUser: permission.new_account,
      locale,
      redirectTo: `${deps.siteUrl}/?permit=${permit}`,
    });
  } catch (error) {
    sent = { error };
  }
  if (sent.error) {
    const code = authErrorCode(sent.error, { step: "request", method: "email" });
    deps.log("auth.email.send_failed", { code });
    return fail(statusFor(code), code);
  }
  return { status: 200, body: { ok: true } };
}

/** The limiter checks for one request: per connection (when known), then per address (hour, then day). */
export function emailCodeLimitChecks(ip: string | null, email: string) {
  const subject = emailLimitSubject(email);
  return [
    ...(ip
      ? [
          { rule: EMAIL_CODE_RATE_LIMITS.ipHour, subject: ip },
          { rule: EMAIL_CODE_RATE_LIMITS.ipDay, subject: ip },
        ]
      : []),
    { rule: EMAIL_CODE_RATE_LIMITS.emailHour, subject },
    { rule: EMAIL_CODE_RATE_LIMITS.emailDay, subject },
  ];
}
