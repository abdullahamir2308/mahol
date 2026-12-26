import { OTP_RATE_LIMITS } from "@mahol/core";
import { describe, expect, it, vi } from "vitest";
import {
  checkLimits,
  clientIp,
  defaultLimiterStore,
  defaultSendAllowance,
  defaultSignupBlockCheck,
  effectiveLimit,
  hashKeyPart,
  ipv6Network,
  limiterRequired,
  rateLimitPepper,
  serverSecretKey,
  supabaseLimiterStore,
  type LimiterStore,
} from "./rate-limit-server";

const PEPPER = "test-pepper";

function memoryStore(overrides: Record<string, unknown> = {}) {
  const hits = new Map<string, number>();
  const calls: { key: string; limit: number; windowSeconds: number }[] = [];
  const store: LimiterStore = {
    pepper: PEPPER,
    async hit(key, limit, windowSeconds) {
      calls.push({ key, limit, windowSeconds });
      const n = (hits.get(key) ?? 0) + 1;
      hits.set(key, n);
      return { allowed: n <= limit, resetAt: "2026-12-20T11:00:00.000Z" };
    },
    overrides: async () => overrides,
  };
  return { store, calls };
}

const NOW = Date.parse("2026-12-20T10:30:00.000Z");
const headers = (h: Record<string, string>) => new Headers(h);
const ON_VERCEL = { VERCEL: "1" };

describe("config", () => {
  it("prefers the new secret key and never invents one", () => {
    expect(
      serverSecretKey({ SUPABASE_SECRET_KEY: "sb_secret_x", SUPABASE_SERVICE_ROLE_KEY: "old" }),
    ).toBe("sb_secret_x");
    expect(serverSecretKey({ SUPABASE_SERVICE_ROLE_KEY: " old " })).toBe("old");
    expect(serverSecretKey({})).toBeUndefined();
    expect(defaultLimiterStore({})).toBeNull();
    expect(defaultSendAllowance({})).toBeNull();
    expect(defaultSignupBlockCheck({})).toBeNull();
  });

  it("requires the limiter everywhere but local development and CI", () => {
    expect(limiterRequired({ APP_ENV: "production" })).toBe(true);
    expect(limiterRequired({ NEXT_PUBLIC_APP_ENV: "staging" })).toBe(true);
    expect(limiterRequired({ APP_ENV: "staging", NEXT_PUBLIC_APP_ENV: "development" })).toBe(true);
    expect(limiterRequired({ VERCEL: "1" })).toBe(true); // deployed without a tag: strict
    expect(limiterRequired({})).toBe(false);
    expect(limiterRequired({ APP_ENV: "test" })).toBe(false);
    expect(limiterRequired({ NEXT_PUBLIC_APP_ENV: "development" })).toBe(false);
  });

  it("peppers with RATE_LIMIT_PEPPER, else a value derived from the secret key, never a constant", () => {
    expect(rateLimitPepper({ RATE_LIMIT_PEPPER: " p " })).toBe("p");
    const derived = rateLimitPepper({ SUPABASE_SECRET_KEY: "sb_secret_a" });
    expect(derived).toMatch(/^[0-9a-f]{64}$/);
    expect(derived).not.toContain("sb_secret_a");
    expect(rateLimitPepper({ SUPABASE_SECRET_KEY: "sb_secret_b" })).not.toBe(derived);
    expect(rateLimitPepper({ SUPABASE_SECRET_KEY: "sb_secret_a" })).toBe(derived);
    expect(rateLimitPepper({})).toBeNull();
  });
});

describe("effectiveLimit", () => {
  const rule = OTP_RATE_LIMITS.phoneHour;
  it("uses a positive numeric override, capped", () => {
    expect(effectiveLimit(rule, { otp_phone: 50 })).toBe(50);
    expect(effectiveLimit(rule, { otp_phone: 7.9 })).toBe(7);
    expect(effectiveLimit(rule, { otp_phone: 10_000_000 })).toBe(1_000_000);
  });
  it("ignores junk overrides", () => {
    for (const bad of [0, -3, "50", null, Number.NaN, {}]) {
      expect(effectiveLimit(rule, { otp_phone: bad })).toBe(rule.limit);
    }
  });
});

describe("checkLimits", () => {
  it("hashes subjects so phone numbers never reach the database", async () => {
    const { store, calls } = memoryStore();
    await checkLimits(store, [{ rule: OTP_RATE_LIMITS.phoneHour, subject: "+923001234567" }], NOW);
    expect(calls[0]?.key).toBe(`otp_phone:${hashKeyPart("+923001234567", PEPPER)}`);
    expect(calls[0]?.key).not.toContain("3001234567");
    expect(calls[0]?.key.length).toBeLessThanOrEqual(190);
  });

  it("uses a keyed hash: another pepper gives another key, plain sha256 doesn't match", async () => {
    const a = hashKeyPart("+923001234567", "one");
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(hashKeyPart("+923001234567", "two")).not.toBe(a);
    const { createHash } = await import("node:crypto");
    expect(createHash("sha256").update("+923001234567").digest("hex").slice(0, 32)).not.toBe(a);
  });

  it("allows up to the limit, then refuses with the seconds until the window resets", async () => {
    const { store } = memoryStore();
    const checks = [{ rule: OTP_RATE_LIMITS.phoneHour, subject: "+923001234567" }];
    for (let i = 0; i < OTP_RATE_LIMITS.phoneHour.limit; i++) {
      expect(await checkLimits(store, checks, NOW)).toEqual({ allowed: true });
    }
    expect(await checkLimits(store, checks, NOW)).toEqual({
      allowed: false,
      rule: "otp_phone",
      retryAfterSeconds: 1800,
    });
  });

  it("stops at the first rule over its limit (IP before phone)", async () => {
    const { store, calls } = memoryStore({ otp_ip: 1 });
    const checks = [
      { rule: OTP_RATE_LIMITS.ipHour, subject: "203.0.113.9" },
      { rule: OTP_RATE_LIMITS.phoneHour, subject: "+923001234567" },
    ];
    expect((await checkLimits(store, checks, NOW)).allowed).toBe(true);
    const second = await checkLimits(store, checks, NOW);
    expect(second).toMatchObject({ allowed: false, rule: "otp_ip" });
    expect(calls.filter((c) => c.key.startsWith("otp_phone:"))).toHaveLength(1);
  });

  it("applies admin overrides and survives a failing override read", async () => {
    const { store, calls } = memoryStore({ otp_phone: 2 });
    await checkLimits(store, [{ rule: OTP_RATE_LIMITS.phoneHour, subject: "a" }], NOW);
    expect(calls[0]?.limit).toBe(2);
    const broken: LimiterStore = {
      pepper: PEPPER,
      hit: store.hit,
      overrides: () => Promise.reject(new Error("down")),
    };
    expect(
      await checkLimits(broken, [{ rule: OTP_RATE_LIMITS.phoneDay, subject: "b" }], NOW),
    ).toEqual({
      allowed: true,
    });
  });

  it("falls back to the whole window when the reset time is unknown", async () => {
    const store: LimiterStore = {
      pepper: PEPPER,
      hit: async () => ({ allowed: false, resetAt: null }),
      overrides: async () => ({}),
    };
    expect(
      await checkLimits(store, [{ rule: OTP_RATE_LIMITS.phoneDay, subject: "x" }], NOW),
    ).toEqual({ allowed: false, rule: "otp_phone_day", retryAfterSeconds: 86_400 });
  });
});

describe("supabaseLimiterStore", () => {
  it("calls public.check_rate_limit and reads app_settings overrides once per minute", async () => {
    const rpc = vi.fn(async () => ({
      data: [{ allowed: false, hits: 6, reset_at: "2026-12-20T11:00:00Z" }],
      error: null,
    }));
    const maybeSingle = vi.fn(async () => ({ data: { rate_limits: { otp_ip: 99 } }, error: null }));
    const from = vi.fn(() => ({ select: () => ({ limit: () => ({ maybeSingle }) }) }));
    const store = supabaseLimiterStore({ rpc, from } as never, PEPPER);
    expect(await store.hit("otp_ip:abc", 30, 3600)).toEqual({
      allowed: false,
      resetAt: "2026-12-20T11:00:00Z",
    });
    expect(rpc).toHaveBeenCalledWith("check_rate_limit", {
      p_key: "otp_ip:abc",
      p_limit: 30,
      p_window_seconds: 3600,
    });
    expect(await store.overrides()).toEqual({ otp_ip: 99 });
    await store.overrides();
    expect(maybeSingle).toHaveBeenCalledTimes(1);
  });

  it("throws on a database error (the OTP route then fails open and logs)", async () => {
    const store = supabaseLimiterStore(
      { rpc: async () => ({ data: null, error: { message: "permission denied" } }) } as never,
      PEPPER,
    );
    await expect(store.hit("k", 1, 60)).rejects.toThrow(/permission denied/);
  });
});

describe("clientIp", () => {
  it("prefers x-real-ip, then the first x-forwarded-for entry", () => {
    expect(
      clientIp(
        headers({ "x-real-ip": "203.0.113.9", "x-forwarded-for": "198.51.100.1" }),
        ON_VERCEL,
      ),
    ).toBe("203.0.113.9");
    expect(clientIp(headers({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" }), ON_VERCEL)).toBe(
      "198.51.100.1",
    );
  });

  it("trusts the forwarding headers only on Vercel (anyone can send them elsewhere)", () => {
    const spoofable = headers({ "x-real-ip": "203.0.113.9", "x-forwarded-for": "198.51.100.1" });
    expect(clientIp(spoofable, {})).toBeNull();
    expect(clientIp(spoofable, { APP_ENV: "production" })).toBeNull();
    expect(clientIp(spoofable, ON_VERCEL)).toBe("203.0.113.9");
  });

  it("ignores garbage and returns null without an address", () => {
    expect(clientIp(headers({ "x-forwarded-for": "not-an-ip" }), ON_VERCEL)).toBeNull();
    expect(clientIp(headers({}), ON_VERCEL)).toBeNull();
  });

  it("groups IPv6 clients by /64 and unwraps IPv4-mapped addresses", () => {
    expect(clientIp(headers({ "x-real-ip": "2001:db8:1:2:aaaa:bbbb:cccc:dddd" }), ON_VERCEL)).toBe(
      "2001:db8:1:2::/64",
    );
    expect(clientIp(headers({ "x-real-ip": "2001:db8::1" }), ON_VERCEL)).toBe("2001:db8:0:0::/64");
    expect(clientIp(headers({ "x-forwarded-for": "[2001:db8:1:2::5]:443" }), ON_VERCEL)).toBe(
      "2001:db8:1:2::/64",
    );
    expect(ipv6Network("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(ipv6Network("2001:0db8:0001:0002::")).toBe("2001:db8:1:2::/64");
  });
});
