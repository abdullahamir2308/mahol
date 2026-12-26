/**
 * Security headers (W2.8 M1; enforced in Phase 2.5, G2).
 *
 *  - Enforced on every route (next.config.ts `headers()`): no framing (`X-Frame-Options: DENY` and the
 *    policy's `frame-ancestors 'none'`), `nosniff`, `strict-origin-when-cross-origin` (the S15 share
 *    page keeps `no-referrer`), and a Permissions-Policy that turns powerful features off (camera stays
 *    allowed for our own pages on /verify only).
 *  - The full Content-Security-Policy is ENFORCED, one header that also carries `frame-ancestors`. It is
 *    static (the same string for every response, set by next.config.ts `headers()`) and has no nonce: a
 *    nonce must be fresh per request, which forces dynamic rendering and breaks prerendered/CDN-cached
 *    pages (a nonce baked in at build time blocks every script on them; docs/DECISIONS.md 2026-12-22).
 *    Violations show in the browser console and, when Sentry is configured, in Sentry.
 *  - Fast rollback: building with `CSP_MODE=report-only` sends the same policy as report-only again
 *    (plus a standalone enforced `frame-ancestors`, so framing stays blocked). docs/runbooks/rollback.md.
 *
 * Pure functions, no Next.js imports, so next.config.ts, the proxy and the tests share them.
 */

type Env = Record<string, string | undefined>;

export const CSP_ENFORCED = "Content-Security-Policy";
export const CSP_REPORT_ONLY = "Content-Security-Policy-Report-Only";
const FRAME_ANCESTORS = "frame-ancestors 'none'";
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";
/**
 * Sign in with Google (Phase 2.6, R8): exactly the four addresses Google's setup guide names, paths and not
 * the whole of accounts.google.com (developers.google.com/identity/gsi/web/guides/get-google-api-clientid).
 * The script runs on /sign-in only, but the policy of a document stays when the app moves on to that page
 * without a reload, so every page needs them.
 */
const GOOGLE = {
  script: "https://accounts.google.com/gsi/client",
  frame: "https://accounts.google.com/gsi/",
  connect: "https://accounts.google.com/gsi/",
  style: "https://accounts.google.com/gsi/style",
};

/** `https://host[:port]` of a URL, or null when it isn't one. */
function originOf(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

/** The ws(s) twin of an http(s) origin (Supabase Realtime). */
const wsOrigin = (origin: string) => origin.replace(/^http/, "ws");

/** Sentry's CSP report endpoint for a DSN (`https://KEY@HOST/PROJECT`), or null. */
export function sentryReportUri(dsn: string | undefined): string | null {
  if (!dsn?.trim()) return null;
  try {
    const url = new URL(dsn.trim());
    const project = url.pathname.replace(/^\/+|\/+$/g, "");
    if (url.protocol !== "https:" || !url.username || !/^\d+$/.test(project)) return null;
    return `https://${url.host}/api/${project}/security/?sentry_key=${url.username}`;
  } catch {
    return null;
  }
}

/** PostHog's ingest host and its static-assets twin (`us.i.posthog.com` -> `us-assets.i.posthog.com`). */
function posthogOrigins(host: string | undefined, key: string | undefined): string[] {
  if (!key?.trim()) return [];
  const origin = originOf(host) ?? "https://us.i.posthog.com";
  const region = /^https:\/\/([a-z]+)\.i\.posthog\.com$/.exec(origin)?.[1];
  return region ? [origin, `https://${region}-assets.i.posthog.com`] : [origin];
}

export interface CspInput {
  /** `next dev` needs eval for React's dev tooling. */
  dev?: boolean;
  env?: Env;
}

/** The Content-Security-Policy; identical for every response. */
export function buildCsp({ dev = false, env = process.env }: CspInput = {}): string {
  const supabase = originOf(env.NEXT_PUBLIC_SUPABASE_URL);
  const sentry = originOf(env.NEXT_PUBLIC_SENTRY_DSN?.replace(/\/\/[^@/]*@/, "//"));
  const report = sentryReportUri(env.NEXT_PUBLIC_SENTRY_DSN);
  const posthog = posthogOrigins(env.NEXT_PUBLIC_POSTHOG_HOST, env.NEXT_PUBLIC_POSTHOG_KEY);
  const connect = [
    "'self'",
    ...(supabase ? [supabase, wsOrigin(supabase)] : []),
    ...(sentry ? [sentry] : []),
    ...posthog,
    TURNSTILE_ORIGIN,
    GOOGLE.connect,
  ];
  const directives: [string, ...string[]][] = [
    ["default-src", "'self'"],
    // 'unsafe-inline' is for Next.js's inline bootstrap scripts: their content differs per page, so
    // hashes don't hold, and a nonce would force dynamic rendering. Remote scripts stay limited to the
    // hosts below (PostHog loads its extensions from its assets host); object-src, base-uri,
    // form-action and frame-ancestors stay strict.
    [
      "script-src",
      "'self'",
      "'unsafe-inline'",
      TURNSTILE_ORIGIN,
      GOOGLE.script,
      ...posthog.filter((origin) => origin.includes("-assets.")),
      ...(dev ? ["'unsafe-eval'"] : []),
    ],
    // React renders style="" attributes; the one stylesheet from elsewhere is that of Google's button.
    ["style-src", "'self'", "'unsafe-inline'", GOOGLE.style],
    ["img-src", "'self'", "data:", "blob:", ...(supabase ? [supabase] : [])],
    ["font-src", "'self'", "data:"],
    ["connect-src", ...connect],
    ["frame-src", TURNSTILE_ORIGIN, GOOGLE.frame],
    ["worker-src", "'self'"],
    ["manifest-src", "'self'"],
    ["object-src", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'"],
    ["frame-ancestors", "'none'"],
    ...(report ? ([["report-uri", report]] as [string, ...string[]][]) : []),
  ];
  return directives.map((d) => d.join(" ")).join("; ");
}

const OFF = "camera=(), microphone=(), geolocation=(), payment=(), usb=()";

export const PERMISSIONS_POLICY = OFF;
/** /verify takes the CNIC and selfie photos (file inputs with `capture`; camera for our origin only). */
export const PERMISSIONS_POLICY_VERIFY = OFF.replace("camera=()", "camera=(self)");

/** Headers enforced on every route besides the CSP; later entries in next.config.ts may override per path. */
export const ENFORCED_SECURITY_HEADERS: { key: string; value: string }[] = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
];

export type CspMode = "enforce" | "report-only";

/**
 * The build-time switch (`CSP_MODE`, read when next.config.ts runs): only the exact value
 * `report-only` turns enforcement off, so a typo can never weaken the policy.
 */
export function cspMode(env: Env = process.env): CspMode {
  return env.CSP_MODE?.trim().toLowerCase() === "report-only" ? "report-only" : "enforce";
}

/**
 * The CSP response header(s) for a build. Enforced: one `Content-Security-Policy` that includes
 * `frame-ancestors`. Report-only rollback: the same policy under the report-only key, plus an enforced
 * header with `frame-ancestors` alone, so framing stays blocked exactly as before Phase 2.5.
 */
export function cspHeaders({ dev = false, env = process.env }: CspInput = {}): {
  key: string;
  value: string;
}[] {
  const policy = buildCsp({ dev, env });
  if (cspMode(env) === "report-only") {
    return [
      { key: CSP_REPORT_ONLY, value: policy },
      { key: CSP_ENFORCED, value: FRAME_ANCESTORS },
    ];
  }
  return [{ key: CSP_ENFORCED, value: policy }];
}

/**
 * L6: staging and production must know their public origin (share links, Open Graph, the OTP route's
 * allowed hosts); falling back to the request's Host header there is not acceptable. Returns the
 * problem, or null when fine. "Deployed" = a Vercel production build (staging's Vercel project deploys
 * to its production target too) or an explicit staging/production app env.
 */
export function siteUrlProblem(env: Env = process.env): string | null {
  const appEnv = (env.APP_ENV || env.NEXT_PUBLIC_APP_ENV || "").trim().toLowerCase();
  const deployed =
    env.VERCEL_ENV === "production" || appEnv === "staging" || appEnv === "production";
  if (!deployed) return null;
  const raw = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (!raw) return "NEXT_PUBLIC_SITE_URL is not set (required on staging and production).";
  const origin = originOf(raw);
  if (!origin || !origin.startsWith("https://")) {
    return `NEXT_PUBLIC_SITE_URL must be an https:// URL on staging and production (got "${raw}").`;
  }
  return null;
}
