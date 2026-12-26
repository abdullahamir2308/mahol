/**
 * Shared, Postgres-backed rate limits for server code (route handlers and server actions only).
 *
 * `public.check_rate_limit(key, limit, window_seconds)` (W2.1) is callable by the service role
 * only, so anonymous callers can't burn other people's budgets. The key itself is read only in
 * lib/supabase/service-role.ts. Never import this from a client component ("use client"),
 * a shared component, or anything a client component imports: `rate-limit-server.guard.test.ts`
 * fails the build when that happens, and CI scans the client bundles for the key
 * (packages/config/ci/check-client-bundle.mjs).
 *
 * Keys are HMAC-SHA256 digests under a server-only pepper (no phone numbers or IPs in the database,
 * and a leaked table can't be reversed by hashing every Pakistani number) and namespaced by the
 * database under `ext:`. Admins can raise or lower a rule by name in `app_settings.rate_limits`
 * without a deploy.
 */
import "server-only";
import {
  createOtpSendAllowance,
  isPhoneBlockedForSignup,
  requestEmailCode,
  type Database,
  type EmailCodePermission,
} from "@mahol/db";
import type { RateLimitRule } from "@mahol/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { isLocalEnv } from "./auth-env";
import { serverSecretKey, serviceRoleClient } from "./supabase/service-role";

export { serverSecretKey };

type Env = Record<string, string | undefined>;

/** The limiter is mandatory everywhere except local development and CI (staging included). */
export function limiterRequired(env: Env = process.env): boolean {
  return !isLocalEnv(env);
}

/**
 * The HMAC pepper for limiter keys: `RATE_LIMIT_PEPPER`, else one derived from the service-role key
 * (so it is as secret as the key and never a constant in the code). null without either; there is
 * no limiter then anyway.
 */
export function rateLimitPepper(env: Env = process.env): string | null {
  const configured = env.RATE_LIMIT_PEPPER?.trim();
  if (configured) return configured;
  const key = serverSecretKey(env);
  return key ? createHmac("sha256", key).update("mahol:rate-limit-pepper:v1").digest("hex") : null;
}

/** Minimal surface of the limiter, so the logic is unit-tested with a fake. */
export interface LimiterStore {
  /** Server-only HMAC key for subjects (see rateLimitPepper). */
  pepper: string;
  /** Counts one hit and answers whether it's within `limit` (fixed window). */
  hit(
    key: string,
    limit: number,
    windowSeconds: number,
  ): Promise<{ allowed: boolean; resetAt: string | null }>;
  /** `app_settings.rate_limits` overrides by rule name ({} when none). */
  overrides(): Promise<Record<string, unknown>>;
}

const OVERRIDE_TTL_MS = 60_000;

export function supabaseLimiterStore(
  client: SupabaseClient<Database>,
  pepper: string,
): LimiterStore {
  let cached: { at: number; value: Record<string, unknown> } | undefined;
  return {
    pepper,
    async hit(key, limit, windowSeconds) {
      const { data, error } = await client.rpc("check_rate_limit", {
        p_key: key,
        p_limit: limit,
        p_window_seconds: windowSeconds,
      });
      if (error) throw new Error(`check_rate_limit failed: ${error.message}`);
      const row = Array.isArray(data) ? data[0] : undefined;
      if (!row) throw new Error("check_rate_limit returned no row");
      return { allowed: Boolean(row.allowed), resetAt: row.reset_at ?? null };
    },
    async overrides() {
      if (cached && Date.now() - cached.at < OVERRIDE_TTL_MS) return cached.value;
      const { data, error } = await client
        .from("app_settings")
        .select("rate_limits")
        .limit(1)
        .maybeSingle();
      const value =
        !error && data?.rate_limits && typeof data.rate_limits === "object"
          ? (data.rate_limits as Record<string, unknown>)
          : {};
      cached = { at: Date.now(), value };
      return value;
    },
  };
}

/**
 * The limiter for this deployment, or null when no service-role key is configured (local dev and
 * CI e2e builds without one). Callers decide what null means (OTP: skipped locally, refused on
 * staging and production, see limiterRequired).
 */
export function defaultLimiterStore(env: Env = process.env): LimiterStore | null {
  const client = serviceRoleClient("limiter", env);
  const pepper = rateLimitPepper(env);
  return client && pepper ? supabaseLimiterStore(client, pepper) : null;
}

/**
 * Writes the one-time allowance the Send SMS hook asks for (packages/db, `create_otp_send_allowance`),
 * or null when no service-role key is configured. Throws when the database can't be reached; the caller
 * must not send then.
 */
export function defaultSendAllowance(
  env: Env = process.env,
): ((phone: string) => Promise<{ allowed: boolean; reason: string }>) | null {
  const client = serviceRoleClient("limiter", env);
  return client ? (phone) => createOtpSendAllowance(client, phone) : null;
}

/**
 * Whether a number may not create an account (packages/db, `check_phone_signup_block`), or null when no
 * service-role key is configured. Throws when the database can't answer.
 */
export function defaultSignupBlockCheck(
  env: Env = process.env,
): ((phone: string) => Promise<boolean>) | null {
  const client = serviceRoleClient("limiter", env);
  return client ? (phone) => isPhoneBlockedForSignup(client, phone) : null;
}

/**
 * Asks for the permission to send one sign-in code by e-mail (packages/db, `request_email_code`), or null
 * when no service-role key is configured. Throws when the database can't answer; send nothing then.
 */
export function defaultEmailCodePermission(
  env: Env = process.env,
):
  | ((args: {
      email: string;
      ip: string | null;
      locale: "en" | "ur";
      permitHash: string;
    }) => Promise<EmailCodePermission>)
  | null {
  const client = serviceRoleClient("limiter", env);
  // The limiter's "…::/64" becomes a plain address, which the database cuts to its network itself.
  return client
    ? ({ ip, ...request }) =>
        requestEmailCode(client, { ...request, ip: ip?.replace(/\/64$/, "") ?? null })
    : null;
}

/** A positive integer override (capped like the database's), else the rule's own limit. */
export function effectiveLimit(rule: RateLimitRule, overrides: Record<string, unknown>): number {
  const value = overrides[rule.name];
  if (typeof value === "number" && Number.isFinite(value) && value >= 1) {
    return Math.min(Math.floor(value), 1_000_000);
  }
  return rule.limit;
}

/** HMAC-SHA256 under the pepper, hex, first 32 characters: stable per value, not reversible. */
export function hashKeyPart(value: string, pepper: string): string {
  return createHmac("sha256", pepper).update(value).digest("hex").slice(0, 32);
}

export type LimitCheck =
  { allowed: true } | { allowed: false; rule: string; retryAfterSeconds: number };

/**
 * Counts one hit per `[rule, subject]` in order and stops at the first that is over its limit.
 * `subject` is hashed before it reaches the database.
 */
export async function checkLimits(
  store: LimiterStore,
  checks: readonly { rule: RateLimitRule; subject: string }[],
  now: number = Date.now(),
): Promise<LimitCheck> {
  const overrides = await store.overrides().catch(() => ({}));
  for (const { rule, subject } of checks) {
    const key = `${rule.name}:${hashKeyPart(subject, store.pepper)}`;
    const result = await store.hit(key, effectiveLimit(rule, overrides), rule.windowSeconds);
    if (!result.allowed) {
      const reset = result.resetAt ? Date.parse(result.resetAt) : Number.NaN;
      const retryAfterSeconds = Number.isFinite(reset)
        ? Math.max(1, Math.ceil((reset - now) / 1000))
        : rule.windowSeconds;
      return { allowed: false, rule: rule.name, retryAfterSeconds };
    }
  }
  return { allowed: true };
}

/**
 * The client's IP as the platform reports it. Only on Vercel (`VERCEL` is set) are `x-real-ip` and
 * the first `x-forwarded-for` entry trusted: Vercel's edge overwrites them, so a client can't spoof
 * them. Anywhere else (`next start` behind an unknown proxy, or none) anyone could send the headers
 * and rotate them to dodge the per-IP limit, so the IP is unknown and only the per-phone limits
 * apply. IPv6 addresses are cut to their /64 network: one device can rotate through a whole /64.
 */
export function clientIp(headers: Pick<Headers, "get">, env: Env = process.env): string | null {
  if (!env.VERCEL) return null;
  const candidates = [headers.get("x-real-ip"), headers.get("x-forwarded-for")?.split(",")[0]].map(
    (v) => v?.trim(),
  );
  for (const raw of candidates) {
    if (!raw) continue;
    const ip = raw.replace(/^\[|\](:\d+)?$/g, "");
    const kind = isIP(ip);
    if (kind === 4) return ip;
    if (kind === 6) return ipv6Network(ip);
  }
  return null;
}

/** First four hextets of an IPv6 address ("2001:db8:1:2::/64"); IPv4-mapped addresses stay IPv4. */
export function ipv6Network(ip: string): string {
  const lower = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped?.[1]) return mapped[1];
  const [head = "", tail = ""] = lower.split("::");
  const headParts = head ? head.split(":") : [];
  const tailParts = tail ? tail.split(":") : [];
  const missing = lower.includes("::") ? 8 - headParts.length - tailParts.length : 0;
  const full = [...headParts, ...Array<string>(Math.max(0, missing)).fill("0"), ...tailParts];
  return `${full
    .slice(0, 4)
    .map((part) => part.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}
