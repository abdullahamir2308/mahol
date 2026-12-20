import { describe, expect, it, vi } from "vitest";
import {
  SITEVERIFY_URL,
  TURNSTILE_TEST_SECRET_KEY,
  turnstileSecret,
  verifyTurnstile,
} from "./auth-turnstile";

function reply(body: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }));
}

const REAL = { secret: "real-secret", hostnames: ["mahol.app"] };

describe("turnstileSecret", () => {
  it("uses the configured secret", () => {
    expect(turnstileSecret({ TURNSTILE_SECRET_KEY: " s3cret " })).toEqual({
      secret: "s3cret",
      test: false,
    });
  });

  it("falls back to Cloudflare's test secret outside production", () => {
    expect(turnstileSecret({})).toEqual({ secret: TURNSTILE_TEST_SECRET_KEY, test: true });
    expect(turnstileSecret({ NEXT_PUBLIC_APP_ENV: "staging" }).test).toBe(true);
  });

  it("fails closed in production without a secret", () => {
    expect(turnstileSecret({ APP_ENV: "production" })).toEqual({ secret: null, test: false });
    expect(turnstileSecret({ NEXT_PUBLIC_APP_ENV: "production", TURNSTILE_SECRET_KEY: "" }).secret).toBe(
      null,
    );
  });
});

describe("verifyTurnstile", () => {
  it("refuses a missing or oversized token without calling Cloudflare", async () => {
    const fetchImpl = reply({ success: true });
    expect(await verifyTurnstile("", { ...REAL, fetchImpl })).toMatchObject({
      ok: false,
      reason: "missing_token",
    });
    expect(await verifyTurnstile("x".repeat(2049), { ...REAL, fetchImpl })).toMatchObject({
      ok: false,
      reason: "missing_token",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("posts the secret, token and IPv4 to siteverify and accepts a matching answer", async () => {
    const fetchImpl = reply({ success: true, action: "otp", hostname: "mahol.app" });
    const result = await verifyTurnstile("tok", { ...REAL, remoteIp: "203.0.113.9", fetchImpl });
    expect(result).toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(SITEVERIFY_URL);
    const body = init.body as URLSearchParams;
    expect(body.get("secret")).toBe("real-secret");
    expect(body.get("response")).toBe("tok");
    expect(body.get("remoteip")).toBe("203.0.113.9");
  });

  it("does not send an IPv6 network prefix as remoteip", async () => {
    const fetchImpl = reply({ success: true, action: "otp", hostname: "mahol.app" });
    await verifyTurnstile("tok", { ...REAL, remoteIp: "2001:db8:1:2::/64", fetchImpl });
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.body as URLSearchParams).has("remoteip")).toBe(false);
  });

  it("rejects when Cloudflare says no", async () => {
    const result = await verifyTurnstile("tok", {
      ...REAL,
      fetchImpl: reply({ success: false, "error-codes": ["invalid-input-response"] }),
    });
    expect(result).toEqual({ ok: false, reason: "rejected", codes: ["invalid-input-response"] });
  });

  it("treats Cloudflare's internal errors, HTTP errors and network failures as unavailable", async () => {
    expect(
      await verifyTurnstile("tok", {
        ...REAL,
        fetchImpl: reply({ success: false, "error-codes": ["internal-error"] }),
      }),
    ).toMatchObject({ reason: "unavailable" });
    expect(await verifyTurnstile("tok", { ...REAL, fetchImpl: reply({}, 500) })).toMatchObject({
      reason: "unavailable",
      codes: ["http_500"],
    });
    const offline = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await verifyTurnstile("tok", { ...REAL, fetchImpl: offline })).toMatchObject({
      reason: "unavailable",
      codes: ["network"],
    });
  });

  it("checks action and hostname with real keys", async () => {
    expect(
      await verifyTurnstile("tok", {
        ...REAL,
        fetchImpl: reply({ success: true, action: "login", hostname: "mahol.app" }),
      }),
    ).toMatchObject({ ok: false, reason: "wrong_action" });
    expect(
      await verifyTurnstile("tok", {
        ...REAL,
        fetchImpl: reply({ success: true, action: "otp", hostname: "evil.example" }),
      }),
    ).toMatchObject({ ok: false, reason: "wrong_hostname" });
  });

  it("skips action and hostname checks with test keys (Cloudflare answers example.com)", async () => {
    expect(
      await verifyTurnstile("tok", {
        ...REAL,
        test: true,
        fetchImpl: reply({ success: true, hostname: "example.com" }),
      }),
    ).toEqual({ ok: true });
  });
});

// Real siteverify with Cloudflare's published test secrets (no account needed). Skipped offline.
describe("verifyTurnstile against Cloudflare (test secrets)", () => {
  it("the always-fail secret blocks", async (ctx) => {
    const result = await verifyTurnstile("XXXX.DUMMY.TOKEN.XXXX", {
      secret: "2x0000000000000000000000000000000AA",
      test: true,
      timeoutMs: 8_000,
    });
    if (!result.ok && result.reason === "unavailable") ctx.skip();
    expect(result).toMatchObject({ ok: false, reason: "rejected" });
  });

  it("the always-pass secret passes", async (ctx) => {
    const result = await verifyTurnstile("XXXX.DUMMY.TOKEN.XXXX", {
      secret: TURNSTILE_TEST_SECRET_KEY,
      test: true,
      timeoutMs: 8_000,
    });
    if (!result.ok && result.reason === "unavailable") ctx.skip();
    expect(result).toEqual({ ok: true });
  });
});
