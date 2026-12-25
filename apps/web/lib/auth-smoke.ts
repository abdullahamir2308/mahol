/**
 * Staging-only Turnstile bypass for the automated smoke run (deploy-staging.yml). Server only.
 *
 * Playwright can't solve a real Turnstile widget, so the staging smoke tests send the secret header
 * `x-mahol-smoke` on the sign-in page and on POST /auth/otp. It is honoured ONLY when the runtime
 * `APP_ENV` is exactly `staging` and `SMOKE_BYPASS_SECRET` is at least 32 characters; production
 * and every other environment ignore both the header and the variable. When honoured, only the
 * Turnstile check is skipped and the request counts towards a limit of its own (`otp_smoke`): the
 * phone-country check and the sign-up gate still apply. DECISIONS 2026-12-21 and 2026-12-26.
 */
import { createHash, timingSafeEqual } from "node:crypto";

export const SMOKE_HEADER = "x-mahol-smoke";
export const SMOKE_SECRET_MIN_LENGTH = 32;

type Env = Record<string, string | undefined>;

const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();

/**
 * True when this request may skip Turnstile. The comparison is constant time: both sides are
 * hashed to 32 bytes first, so neither the content nor the length of the secret leaks.
 */
export function smokeBypassAllowed(
  headerValue: string | null | undefined,
  env: Env = process.env,
): boolean {
  // Hard-coded: the runtime variable the deploy workflow sets, never NEXT_PUBLIC_* or a fallback.
  if (env.APP_ENV !== "staging") return false;
  const secret = env.SMOKE_BYPASS_SECRET;
  if (!secret || secret.length < SMOKE_SECRET_MIN_LENGTH) return false;
  if (!headerValue) return false;
  return timingSafeEqual(digest(headerValue), digest(secret));
}
