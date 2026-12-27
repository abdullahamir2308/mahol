import { AUTH_ERROR_CODES, type AuthErrorCode } from "../../../lib/auth-errors";
import { EMAIL_CODE_PATH, OTP_REQUEST_PATH } from "../../../lib/auth-paths";

/** What the sign-in form can show: the Auth errors plus a failed Turnstile check. */
export type SignInErrorCode = AuthErrorCode | "captcha_failed";

export type OtpRequestResult = { ok: true } | { ok: false; error: SignInErrorCode };

/** Maps the route's `error` code to one the form has a string for. */
export function toSignInError(code: unknown, status: number): SignInErrorCode {
  if (code === "captcha_failed") return "captcha_failed";
  if (typeof code === "string" && (AUTH_ERROR_CODES as readonly string[]).includes(code)) {
    return code as AuthErrorCode;
  }
  // The server's own trouble (Turnstile or the limiter unreachable/unconfigured), not the visitor's.
  if (code === "unavailable") return "unknown";
  if (status === 429) return "rate_limited";
  if (status === 502 || status === 503 || status === 504) return "network";
  return "unknown";
}

interface CodeRequestOptions {
  turnstileToken: string | null;
  /** Why there is no token (Cloudflare's code or our own word). The server only logs it. */
  turnstileError?: string | null;
  locale: string;
}

async function postCodeRequest(
  path: string,
  address: { phone: string } | { email: string },
  options: CodeRequestOptions,
  fetchImpl: typeof fetch,
): Promise<OtpRequestResult> {
  const response = await fetchImpl(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ...address,
      ...(options.turnstileToken
        ? { turnstileToken: options.turnstileToken }
        : options.turnstileError
          ? { turnstileError: options.turnstileError }
          : {}),
      locale: options.locale === "ur" ? "ur" : "en",
    }),
    credentials: "same-origin",
    cache: "no-store",
  });
  if (response.ok) return { ok: true };
  let code: unknown;
  try {
    code = ((await response.json()) as { error?: unknown }).error;
  } catch {
    code = undefined;
  }
  return { ok: false, error: toSignInError(code, response.status) };
}

/**
 * POST /auth/otp (Turnstile + limits on the server, then Supabase Auth). Throws only when the
 * request itself fails (offline); every answer from the server becomes a result. A null token (no
 * widget, or it failed) is left out of the body: the server answers captcha_failed unless it
 * accepted the staging smoke bypass.
 */
export function postOtpRequest(
  { phone, ...options }: { phone: string } & CodeRequestOptions,
  fetchImpl: typeof fetch = fetch,
): Promise<OtpRequestResult> {
  return postCodeRequest(OTP_REQUEST_PATH, { phone }, options, fetchImpl);
}

/** POST /auth/email-code: the same for a code by e-mail. */
export function postEmailCodeRequest(
  { email, ...options }: { email: string } & CodeRequestOptions,
  fetchImpl: typeof fetch = fetch,
): Promise<OtpRequestResult> {
  return postCodeRequest(EMAIL_CODE_PATH, { email }, options, fetchImpl);
}
