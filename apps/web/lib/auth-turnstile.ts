/**
 * Cloudflare Turnstile, server side (W2.5): the OTP request route verifies the widget's token with
 * siteverify before Supabase Auth is asked to send an SMS. Server only (reads the secret key).
 *
 * Keys: `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (public, built into the sign-in page) and
 * `TURNSTILE_SECRET_KEY` (server). Locally and in CI (APP_ENV development/test or unset off Vercel),
 * an unset key falls back to Cloudflare's published test keys (they always pass), so no account is
 * needed. Everywhere else (staging, production) a missing key or a Cloudflare TEST key counts as
 * unset: the sign-in page gets no site key and the OTP route answers 503 instead of sending SMS
 * unprotected.
 */
import { isLocalEnv } from "./auth-env";

export const TURNSTILE_TEST_SITE_KEY = "1x00000000000000000000AA";
export const TURNSTILE_TEST_SECRET_KEY = "1x0000000000000000000000000000000AA";
export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
/** The `action` the sign-in widget sends; siteverify echoes it back. */
export const TURNSTILE_ACTION = "otp";

type Env = Record<string, string | undefined>;

/** Cloudflare's documented dummy keys (always pass / always fail / force a challenge). */
const TEST_SITE_KEY = /^[123]x0{20}[A-F]{2}$/;
const TEST_SECRET_KEY = /^[123]x0{31}AA$/;

/**
 * Cloudflare's site keys have about 24 characters and never more than 32; its secret keys have 35. A secret
 * stored as the site key would be shown to every visitor, and Cloudflare refuses it there (error 400020).
 */
const SITE_KEY_MAX = 32;

export const isTestSiteKey = (key: string) => TEST_SITE_KEY.test(key);
export const isTestSecretKey = (key: string) => TEST_SECRET_KEY.test(key);

/**
 * Site key for the widget, or null on staging/production when there is no real key (the form then
 * reports the check as failed; the server would refuse anyway). Literal access so Next.js inlines it.
 */
export function turnstileSiteKey(
  env: Env = process.env,
  configured: string | undefined = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
): string | null {
  const key = configured?.trim();
  if (isLocalEnv(env)) return key || TURNSTILE_TEST_SITE_KEY;
  return key && key.length <= SITE_KEY_MAX && !isTestSiteKey(key) ? key : null;
}

/** Why the browser had no token, as it told us (Cloudflare's error code or our own word), safe to log. */
export function browserTurnstileError(body: unknown): string {
  const value = (body as { turnstileError?: unknown } | null)?.turnstileError;
  return typeof value === "string" && /^(\d{6}|[a-z_]{1,24})$/.test(value) ? value : "none";
}

export type TurnstileSecret = { secret: string; test: boolean } | { secret: null; test: false };

/** The secret to verify with, or `{ secret: null }` when a deployed env has no real one (fail closed). */
export function turnstileSecret(env: Env = process.env): TurnstileSecret {
  const configured = env.TURNSTILE_SECRET_KEY?.trim();
  if (isLocalEnv(env)) {
    const secret = configured || TURNSTILE_TEST_SECRET_KEY;
    return { secret, test: isTestSecretKey(secret) };
  }
  return configured && !isTestSecretKey(configured)
    ? { secret: configured, test: false }
    : { secret: null, test: false };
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
