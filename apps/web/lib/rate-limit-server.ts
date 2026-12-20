/**
 * Shared, Postgres-backed rate limits for server code (route handlers and server actions only).
 *
 * `public.check_rate_limit(key, limit, window_seconds)` (W2.1) is callable by the service role
 * only, so anonymous callers can't burn other people's budgets. This module is the ONE place in the
 * web app that reads the service-role key. Never import it from a client component ("use client"),
 * a shared component, or anything a client component imports: `rate-limit-server.guard.test.ts`
 * fails the build when that happens, and CI scans the client bundles for the key
 * (packages/config/ci/check-client-bundle.mjs).
 *
 * Keys are hashed (no phone numbers or IPs in the database) and namespaced by the database under
 * `ext:`. Admins can raise or lower a rule by name in `app_settings.rate_limits` without a deploy.
 */
import type { Database } from "@mahol/db";
import type { RateLimitRule } from "@mahol/core";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { supabasePublicEnv } from "./supabase/env";

type Env = Record<string, string | undefined>;

/** The service-role (secret) key, or undefined. New-style `sb_secret_…` keys are preferred. */
export function serverSecretKey(env: Env = process.env): string | undefined {
  return env.SUPABASE_SECRET_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim() || undefined;
}

/** True for the production deployment (the same switch as the cookie options). */
export function isProductionEnv(env: Env = process.env): boolean {
  return env.APP_ENV === "production" || env.NEXT_PUBLIC_APP_ENV === "production";
}

let adminClient: SupabaseClient<Database> | undefined;

/** Service-role client for the limiter. Server only; no session, nothing persisted. */
function limiterClient(key: string): SupabaseClient<Database> {
  adminClient ??= createClient<Database>(supabasePublicEnv().url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { "x-client-info": "mahol-web-limiter" } },
  });
  return adminClient;
}

/** Minimal surface of the limiter, so the logic is unit-tested with a fake. */
export interface LimiterStore {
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

export function supabaseLimiterStore(client: SupabaseClient<Database>): LimiterStore {
  let cached: { at: number; value: Record<string, unknown> } | undefined;
  return {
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
 * CI e2e builds without one). Callers decide what null means (OTP: open outside production,
 * refused in production).
 */
export function defaultLimiterStore(env: Env = process.env): LimiterStore | null {
  const key = serverSecretKey(env);
  return key ? supabaseLimiterStore(limiterClient(key)) : null;
}

/** A positive integer override (capped like the database's), else the rule's own limit. */
export function effectiveLimit(rule: RateLimitRule, overrides: Record<string, unknown>): number {
  const value = overrides[rule.name];
  if (typeof value === "number" && Number.isFinite(value) && value >= 1) {
    return Math.min(Math.floor(value), 1_000_000);
  }
  return rule.limit;
}

/** sha256, hex, first 32 characters: stable per value, not reversible from the database alone. */
export function hashKeyPart(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

export type LimitCheck =
  | { allowed: true }
  | { allowed: false; rule: string; retryAfterSeconds: number };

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
    const key = `${rule.name}:${hashKeyPart(subject)}`;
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
 * The client's IP as the platform reports it. On Vercel `x-real-ip` and the first
 * `x-forwarded-for` entry are set by the edge (a client can't spoof them). IPv6 addresses are cut
 * to their /64 network: one device can rotate through a whole /64, so it counts as one client.
 * null when there is no usable address (local dev without a proxy).
 */
export function clientIp(headers: Pick<Headers, "get">): string | null {
  const candidates = [
    headers.get("x-real-ip"),
    headers.get("x-forwarded-for")?.split(",")[0],
  ].map((v) => v?.trim());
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
