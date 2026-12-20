/**
 * Cloudflare Turnstile, server side (W2.5): the OTP request route verifies the widget's token with
 * siteverify before Supabase Auth is asked to send an SMS. Server only (reads the secret key).
 *
 * Keys: `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (public, built into the sign-in page) and
 * `TURNSTILE_SECRET_KEY` (server). When either is unset, Cloudflare's published test keys are used
 * (they always pass), so local dev and CI work without an account. Production refuses to run on
 * test keys: the OTP route then answers 503 instead of sending SMS unprotected.
 */

export const TURNSTILE_TEST_SITE_KEY = "1x00000000000000000000AA";
export const TURNSTILE_TEST_SECRET_KEY = "1x0000000000000000000000000000000AA";
export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
/** The `action` the sign-in widget sends; siteverify echoes it back. */
export const TURNSTILE_ACTION = "otp";

type Env = Record<string, string | undefined>;

/** Site key for the widget. Literal access so Next.js inlines it. */
export function turnstileSiteKey(): string {
  return process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || TURNSTILE_TEST_SITE_KEY;
}

export type TurnstileSecret = { secret: string; test: boolean } | { secret: null; test: false };

/** The secret to verify with, or `{ secret: null }` when production has none (fail closed). */
export function turnstileSecret(env: Env = process.env): TurnstileSecret {
  const configured = env.TURNSTILE_SECRET_KEY?.trim();
  if (configured) return { secret: configured, test: configured === TURNSTILE_TEST_SECRET_KEY };
  const production = env.APP_ENV === "production" || env.NEXT_PUBLIC_APP_ENV === "production";
  if (production) return { secret: null, test: false };
  return { secret: TURNSTILE_TEST_SECRET_KEY, test: true };
}

export type TurnstileFailure =
  | "missing_token"
  | "rejected" // Cloudflare said no (invalid, expired, already used, bot)
  | "wrong_action"
  | "wrong_hostname"
  | "unavailable"; // siteverify could not be reached or answered garbage

export type TurnstileResult =
  { ok: true } | { ok: false; reason: TurnstileFailure; codes: string[] };

interface SiteverifyResponse {
  success?: unknown;
  "error-codes"?: unknown;
  action?: unknown;
  hostname?: unknown;
}

export interface VerifyOptions {
  secret: string;
  /** The visitor's IP, passed to Cloudflare as an extra signal. */
  remoteIp?: string | null;
  /** Skip action/hostname checks: test keys answer with fixed values ("example.com"). */
  test?: boolean;
  /** Hostnames the widget may run on (the request's own host). Empty = not checked. */
  hostnames?: readonly string[];
  action?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Asks Cloudflare whether `token` is a valid, unused Turnstile response for our site. Never throws:
 * network failures come back as `unavailable`, and the caller refuses the request (fail closed).
 */
export async function verifyTurnstile(
  token: string | null | undefined,
  options: VerifyOptions,
): Promise<TurnstileResult> {
  if (!token || token.length > 2048) return { ok: false, reason: "missing_token", codes: [] };
  const body = new URLSearchParams({ secret: options.secret, response: token });
  if (options.remoteIp && !options.remoteIp.endsWith("/64")) body.set("remoteip", options.remoteIp);

  let payload: SiteverifyResponse;
  try {
    const response = await (options.fetchImpl ?? fetch)(SITEVERIFY_URL, {
      method: "POST",
      body,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
      cache: "no-store",
    });
    if (!response.ok)
      return { ok: false, reason: "unavailable", codes: [`http_${response.status}`] };
    payload = (await response.json()) as SiteverifyResponse;
  } catch {
    return { ok: false, reason: "unavailable", codes: ["network"] };
  }

  const codes = Array.isArray(payload["error-codes"])
    ? payload["error-codes"].filter((c): c is string => typeof c === "string").slice(0, 5)
    : [];
  if (payload.success !== true) {
    // internal-error is Cloudflare's own problem, not the visitor's.
    return {
      ok: false,
      reason: codes.includes("internal-error") ? "unavailable" : "rejected",
      codes,
    };
  }
  if (!options.test) {
    const action = options.action ?? TURNSTILE_ACTION;
    if (payload.action !== action) return { ok: false, reason: "wrong_action", codes };
    const hostnames = options.hostnames ?? [];
    if (
      hostnames.length > 0 &&
      (typeof payload.hostname !== "string" || !hostnames.includes(payload.hostname))
    ) {
      return { ok: false, reason: "wrong_hostname", codes };
    }
  }
  return { ok: true };
}
