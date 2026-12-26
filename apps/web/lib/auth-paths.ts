import { DEFAULT_NEXT_PATH, safeNextPath } from "@mahol/core";

/**
 * Auth routes and the public/protected route split. Pure and client-safe (no server imports),
 * so links like "Join" on /p/[id] can build `signInPath("/p/<id>")` anywhere.
 *
 * Contract (W1.4): `/sign-in?next=<relative path>`; after sign-in, users who haven't finished
 * onboarding go to `/onboarding?next=<path>`, then to `next` (default `/discover`).
 *
 * Phase 2.5 (G4) adds two gate screens between sign-in and `next`: `/account-status` for suspended
 * and banned people, and `/consent` for active people who haven't accepted the current terms
 * (new accounts accept them inside onboarding). Both keep `next`.
 */

export { DEFAULT_NEXT_PATH, safeNextPath };

export const SIGN_IN_PATH = "/sign-in";
export const ONBOARDING_PATH = "/onboarding";
/** One-time acceptance of the terms, privacy policy and guidelines (existing accounts, new versions). */
export const CONSENT_PATH = "/consent";
/** What suspended and banned people see after signing in. */
export const ACCOUNT_STATUS_PATH = "/account-status";
/** Public page after "Delete account"; also where a deleted account lands. */
export const ACCOUNT_DELETED_PATH = "/auth/account-deleted";
/** "Download my data": must work for people who haven't accepted the terms and for paused ones. */
export const DATA_EXPORT_PATH = "/settings/safety/export";
/** GET: decides onboarding vs `next` for the signed-in user and redirects. */
export const CONTINUE_PATH = "/auth/continue";
/** POST: signs out and redirects to "/". */
export const SIGN_OUT_PATH = "/auth/sign-out";
/** POST: Turnstile + rate limits, then Supabase Auth texts a code (W2.5, lib/auth-otp.ts). */
export const OTP_REQUEST_PATH = "/auth/otp";
/** POST: the same for a code by e-mail (Phase 2.6, lib/auth-email-code.ts). */
export const EMAIL_CODE_PATH = "/auth/email-code";

/**
 * Visitors have no stable id before signing in, so the `public_signup` gate is evaluated for one
 * fixed id (the flag is on/off per environment). No `$feature_flag_called` events are sent for it.
 */
export const SIGNUP_GATE_DISTINCT_ID = "signup-gate";

/** Routing hint set once onboarding is done (value = user id). RLS, not this cookie, enforces access. */
export const ONBOARDED_COOKIE = "mahol-onboarded";
/**
 * Short-lived routing hint (value = user id): "this person was active and had accepted the current
 * terms a moment ago", so the proxy can skip the database for a while. It only ever skips work: the
 * gate re-reads the database when the hint expires (lib/auth-profile-gate.ts has the bound), and RLS,
 * not this cookie, is the access control. Forging it only skips your own consent screen.
 */
export const GATE_COOKIE = "mahol-gate";
/** Request header the proxy sets with the current path + query, for server-side `next` values. */
export const PATHNAME_HEADER = "x-mahol-pathname";

function withNext(base: string, next: string | null | undefined): string {
  if (next === undefined || next === null) return base;
  const safe = safeNextPath(next);
  return safe === DEFAULT_NEXT_PATH ? base : `${base}?next=${encodeURIComponent(safe)}`;
}

/** `/sign-in?next=/p/123`. Invalid or default `next` values are dropped. */
export function signInPath(next?: string | null): string {
  return withNext(SIGN_IN_PATH, next);
}

export function onboardingPath(next?: string | null): string {
  return withNext(ONBOARDING_PATH, next);
}

export function consentPath(next?: string | null): string {
  return withNext(CONSENT_PATH, next);
}

export function accountStatusPath(next?: string | null): string {
  return withNext(ACCOUNT_STATUS_PATH, next);
}

export function continuePath(next?: string | null): string {
  return withNext(CONTINUE_PATH, next);
}

/**
 * `/api/*` is public at the proxy on purpose: route handlers answer machines (uptime checks, OG
 * crawlers, the service worker) and must guard themselves: health is harmless, debug/* answers 404 unless
 * ENABLE_DEBUG_ROUTES is on (never in production), og renders public plan fields only, push/subscription
 * checks the session, the origin and the body itself (lib/push/server.ts), notifications/unread reads the session and answers 0 when logged out,
 * cities answers the public city list without a session. Every handler must be listed in SELF_GUARDING_API_ROUTES; a test fails when a new one appears.
 */
export const SELF_GUARDING_API_ROUTES = [
  "/api/health",
  "/api/og",
  "/api/debug/*",
  "/api/push/subscription",
  "/api/notifications/unread",
  "/api/cities",
] as const;

/**
 * The legal pages (apps/web/app/(legal)/): public and static, signed in or out. Each folder under
 * `(legal)` must be listed here; a test fails when one is missing.
 */
export const LEGAL_PATHS = {
  terms: "/terms",
  privacy: "/privacy",
  guidelines: "/guidelines",
} as const;

/**
 * Routes anyone may open logged out. Everything else needs a session (and a finished onboarding,
 * except /onboarding itself). New public pages must be added here.
 */
const PUBLIC_EXACT = new Set([
  "/",
  SIGN_IN_PATH,
  ...Object.values(LEGAL_PATHS),
  "/manifest.webmanifest",
  "/sw.js",
]);
// "/share/": S15 family pages (token in the path, no sign-in; W2.5).
const PUBLIC_PREFIXES = ["/p/", "/share/", "/auth/", "/api/", "/icons/", "/brand/", "/_next/"];

export function isPublicPath(pathname: string): boolean {
  if (PUBLIC_EXACT.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * Signed-in routes that skip the account gate: the gate's own screens (or they would redirect to
 * themselves) and the data export, so a paused person can still download their data. Sign-out and
 * account deletion live under `/auth/*` and in server actions on the gate screens.
 */
const GATE_EXEMPT = new Set([CONSENT_PATH, ACCOUNT_STATUS_PATH, DATA_EXPORT_PATH]);

export function isGateExemptPath(pathname: string): boolean {
  return GATE_EXEMPT.has(pathname);
}

/**
 * Public routes that are also signed-in pages: a plan's page (join) and its chat. Signed out they
 * stay open to everyone; with a session they go through the gate like any other page.
 */
const GATED_PUBLIC_PREFIXES = ["/p/"];

/**
 * True when a request with a session must pass the account gate (active account, current terms):
 * every protected page plus the signed-in parts of public routes, except the gate's own screens.
 */
export function needsAccountGate(pathname: string): boolean {
  if (isGateExemptPath(pathname)) return false;
  if (!isPublicPath(pathname)) return true;
  return GATED_PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/** Signed-in users who haven't finished onboarding may only open these (besides public routes). */
export function isOnboardingPath(pathname: string): boolean {
  return pathname === ONBOARDING_PATH || pathname.startsWith(`${ONBOARDING_PATH}/`);
}
