import { DEFAULT_PHONE_COUNTRIES } from "@mahol/core";
import { describe, expect, it, vi } from "vitest";
import { handleOtpRequest, otpLimitChecks, type OtpDeps } from "./auth-otp";

const PHONE = "+923001234567";
const BODY = { phone: PHONE, turnstileToken: "tok", locale: "ur" };

function deps(overrides: Partial<OtpDeps> = {}) {
  const base: OtpDeps = {
    countries: async () => DEFAULT_PHONE_COUNTRIES,
    verifyCaptcha: vi.fn(async () => ({ ok: true as const })),
    limits: { check: vi.fn(async () => ({ allowed: true as const })), required: false },
    ip: "203.0.113.9",
    allowSignup: vi.fn(async () => true),
    sendOtp: vi.fn(async () => ({ error: null })),
    log: vi.fn(),
  };
  return { ...base, ...overrides };
}

describe("handleOtpRequest", () => {
  it("verifies Turnstile, checks limits, then asks Supabase Auth for a code", async () => {
    const d = deps();
    const order: string[] = [];
    (d.verifyCaptcha as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      order.push("captcha");
      return { ok: true };
    });
    (d.limits.check as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      order.push("limits");
      return { allowed: true };
    });
    (d.sendOtp as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      order.push("send");
      return { error: null };
    });
    expect(await handleOtpRequest(BODY, d)).toEqual({ status: 200, body: { ok: true } });
    expect(order).toEqual(["captcha", "limits", "send"]);
    expect(d.verifyCaptcha).toHaveBeenCalledWith("tok");
    expect(d.limits.check).toHaveBeenCalledWith({ ip: "203.0.113.9", phone: PHONE });
    expect(d.sendOtp).toHaveBeenCalledWith({ phone: PHONE, shouldCreateUser: true, locale: "ur" });
  });

  it("refuses a request without a token and never sends an SMS", async () => {
    const d = deps();
    expect(await handleOtpRequest({ phone: PHONE }, d)).toMatchObject({
      status: 400,
      body: { error: "captcha_failed" },
    });
    expect(await handleOtpRequest({ phone: PHONE, turnstileToken: "" }, d)).toMatchObject({
      status: 400,
      body: { error: "captcha_failed" },
    });
    expect(d.verifyCaptcha).not.toHaveBeenCalled();
    expect(d.sendOtp).not.toHaveBeenCalled();
  });

  it("refuses numbers outside the enabled countries (after Turnstile, before the limits)", async () => {
    const d = deps();
    expect(await handleOtpRequest({ ...BODY, phone: "+15551234567" }, d)).toMatchObject({
      status: 400,
      body: { error: "invalid_phone" },
    });
    expect(d.verifyCaptcha).toHaveBeenCalledTimes(1);
    expect(d.limits.check).not.toHaveBeenCalled();
    expect(d.sendOtp).not.toHaveBeenCalled();
    expect(await handleOtpRequest("nonsense", d)).toMatchObject({ status: 400 });
  });

  it("never touches the database before Turnstile has passed", async () => {
    const countries = vi.fn(async () => DEFAULT_PHONE_COUNTRIES);
    const d = deps({
      countries,
      verifyCaptcha: vi.fn(async () => ({
        ok: false as const,
        reason: "rejected" as const,
        codes: [],
      })),
    });
    expect(await handleOtpRequest(BODY, d)).toMatchObject({ status: 403 });
    expect(countries).not.toHaveBeenCalled();
    expect(d.limits.check).not.toHaveBeenCalled();
    expect(await handleOtpRequest(BODY, deps({ countries, verifyCaptcha: null }))).toMatchObject({
      status: 503,
    });
    expect(countries).not.toHaveBeenCalled();
  });

  it("blocks the OTP when Turnstile fails, without touching the limits", async () => {
    const d = deps({
      verifyCaptcha: vi.fn(async () => ({
        ok: false as const,
        reason: "rejected" as const,
        codes: ["invalid-input-response"],
      })),
    });
    expect(await handleOtpRequest(BODY, d)).toEqual({
      status: 403,
      body: { ok: false, error: "captcha_failed" },
    });
    expect(d.limits.check).not.toHaveBeenCalled();
    expect(d.sendOtp).not.toHaveBeenCalled();
    expect(d.log).toHaveBeenCalledWith("auth.otp.captcha_failed", {
      reason: "rejected",
      codes: ["invalid-input-response"],
    });
  });

  it("answers 503 when Cloudflare is unreachable or the secret is missing (fail closed)", async () => {
    const down = deps({
      verifyCaptcha: async () => ({ ok: false, reason: "unavailable", codes: ["network"] }),
    });
    expect((await handleOtpRequest(BODY, down)).status).toBe(503);
    const unconfigured = deps({ verifyCaptcha: null });
    expect(await handleOtpRequest(BODY, unconfigured)).toMatchObject({
      status: 503,
      body: { error: "unavailable" },
    });
    expect(unconfigured.sendOtp).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After seconds when a limit is hit", async () => {
    const d = deps({
      limits: {
        check: async () => ({ allowed: false, rule: "otp_phone", retryAfterSeconds: 900 }),
        required: false,
      },
    });
    expect(await handleOtpRequest(BODY, d)).toEqual({
      status: 429,
      body: { ok: false, error: "rate_limited", retryAfter: 900 },
    });
    expect(d.sendOtp).not.toHaveBeenCalled();
  });

  it("fails open on a limiter error (logged), but closed when production has no limiter", async () => {
    const flaky = deps({
      limits: { check: async () => Promise.reject(new Error("db down")), required: true },
    });
    expect((await handleOtpRequest(BODY, flaky)).status).toBe(200);
    expect(flaky.log).toHaveBeenCalledWith("auth.otp.limiter_error", expect.any(Object));

    const missingInProd = deps({ limits: { check: null, required: true } });
    expect((await handleOtpRequest(BODY, missingInProd)).status).toBe(503);
    expect(missingInProd.sendOtp).not.toHaveBeenCalled();

    const missingLocally = deps({ limits: { check: null, required: false } });
    expect((await handleOtpRequest(BODY, missingLocally)).status).toBe(200);
  });

  it("evaluates the sign-up gate on the server", async () => {
    const d = deps({ allowSignup: async () => false });
    await handleOtpRequest(BODY, d);
    expect(d.sendOtp).toHaveBeenCalledWith(expect.objectContaining({ shouldCreateUser: false }));
  });

  it("maps Supabase Auth errors to the sign-in form's codes", async () => {
    const cases: [unknown, number, string][] = [
      [{ status: 422, code: "otp_disabled" }, 403, "signup_closed"],
      [{ status: 429, code: "over_sms_send_rate_limit" }, 429, "rate_limited"],
      [{ status: 500, code: "sms_send_failed" }, 502, "sms_failed"],
      [{ name: "AuthRetryableFetchError" }, 502, "network"],
      [{ status: 400, message: "signup_closed" }, 403, "signup_closed"],
      [{ status: 500, code: "something" }, 500, "unknown"],
    ];
    for (const [error, status, code] of cases) {
      const d = deps({ sendOtp: async () => ({ error }) });
      expect(await handleOtpRequest(BODY, d)).toEqual({ status, body: { ok: false, error: code } });
    }
    const throwing = deps({ sendOtp: () => Promise.reject(new TypeError("fetch failed")) });
    expect((await handleOtpRequest(BODY, throwing)).body).toMatchObject({ error: "network" });
  });
});

describe("otpLimitChecks", () => {
  it("checks IP (when known), then the phone per hour and per day", () => {
    expect(otpLimitChecks("203.0.113.9", PHONE).map((c) => c.rule.name)).toEqual([
      "otp_ip",
      "otp_phone",
      "otp_phone_day",
    ]);
    expect(otpLimitChecks(null, PHONE).map((c) => c.subject)).toEqual([PHONE, PHONE]);
  });
});
