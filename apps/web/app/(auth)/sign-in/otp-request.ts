import { AUTH_ERROR_CODES, type AuthErrorCode } from "../../../lib/auth-errors";
import { OTP_REQUEST_PATH } from "../../../lib/auth-paths";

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

/**
 * POST /auth/otp (Turnstile + limits on the server, then Supabase Auth). Throws only when the
 * request itself fails (offline); every answer from the server becomes a result. A null token (no
 * widget, or it failed) is left out of the body: the server answers captcha_failed unless it
 * accepted the staging smoke bypass.
 */
export async function postOtpRequest(
  body: { phone: string; turnstileToken: string | null; locale: string },
  fetchImpl: typeof fetch = fetch,
): Promise<OtpRequestResult> {
  const response = await fetchImpl(OTP_REQUEST_PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      phone: body.phone,
      ...(body.turnstileToken ? { turnstileToken: body.turnstileToken } : {}),
      locale: body.locale === "ur" ? "ur" : "en",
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
