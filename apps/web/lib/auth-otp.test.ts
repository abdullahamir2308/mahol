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
    isBlocked: vi.fn(async () => false),
    allowSend: vi.fn(async () => ({ allowed: true, reason: "ok" })),
    ip: "203.0.113.9",
    allowSignup: vi.fn(async () => true),
    sendOtp: vi.fn(async () => ({ error: null })),
    log: vi.fn(),
  };
  return { ...base, ...overrides };
}

describe("the one-time send allowance", () => {
  it("is written right before the send, after Turnstile, the limits and the sign-up gate", async () => {
    const order: string[] = [];
    const step =
      <T>(name: string, value: T) =>
      async () => {
        order.push(name);
        return value;
      };
    const d = deps({
      countries: step("country", DEFAULT_PHONE_COUNTRIES),
      verifyCaptcha: step("captcha", { ok: true as const }),
      limits: { check: step("limits", { allowed: true as const }), required: true },
      isBlocked: vi.fn(step("blocked", false)),
      allowSignup: step("signup", true),
      allowSend: vi.fn(step("allowance", { allowed: true, reason: "ok" })),
      sendOtp: step("send", { error: null }),
    });
    expect((await handleOtpRequest(BODY, d)).status).toBe(200);
    expect(order).toEqual([
      "captcha",
      "country",
      "limits",
      "blocked",
      "signup",
      "allowance",
      "send",
    ]);
    expect(d.allowSend).toHaveBeenCalledExactlyOnceWith(PHONE);
  });

  it.each([
    [
      "the write throws",
      async () => {
        throw new Error(`no route to host for ${PHONE}`);
      },
    ],
    ["the database refuses", async () => ({ allowed: false, reason: "unavailable" })],
  ])("sends nothing when %s, locally too (fails closed)", async (_label, allowSend) => {
    const d = deps({ allowSend });
    expect(await handleOtpRequest(BODY, d)).toEqual({
      status: 503,
      body: { ok: false, error: "unavailable" },
    });
    expect(d.sendOtp).not.toHaveBeenCalled();
    expect(JSON.stringify((d.log as ReturnType<typeof vi.fn>).mock.calls)).not.toContain("300123");
  });

  it("reports a number the database doesn't accept as invalid", async () => {
    const d = deps({ allowSend: async () => ({ allowed: false, reason: "invalid_phone" }) });
    expect(await handleOtpRequest(BODY, d)).toMatchObject({
      status: 400,
      body: { error: "invalid_phone" },
    });
    expect(d.sendOtp).not.toHaveBeenCalled();
  });

  it("without a service-role key is skipped locally and refused on a deployed environment", async () => {
    const local = deps({ allowSend: null });
    expect((await handleOtpRequest(BODY, local)).status).toBe(200);

    const check = vi.fn(async () => ({ allowed: true as const }));
    const deployed = deps({ allowSend: null, limits: { check, required: true } });
    expect((await handleOtpRequest(BODY, deployed)).status).toBe(503);
    expect(deployed.sendOtp).not.toHaveBeenCalled();
  });

  it.each([
    { status: 403, code: "unknown", message: "sms_refused: no_allowance" },
    { status: 500, code: "unknown", message: "sms_refused: provider_disabled" },
    { status: 422, code: "hook_timeout", message: "Failed to reach hook" },
  ])("shows a refusal by the Send SMS hook as a failed message ($message)", async (error) => {
    expect(await handleOtpRequest(BODY, deps({ sendOtp: async () => ({ error }) }))).toEqual({
      status: 502,
      body: { ok: false, error: "sms_failed" },
    });
  });
});

describe("a number on the ban list", () => {
  it("is told so with 403, without an allowance or a send, and is no error", async () => {
    const d = deps({ isBlocked: vi.fn(async () => true) });
    expect(await handleOtpRequest(BODY, d)).toEqual({
      status: 403,
      body: { ok: false, error: "phone_blocked" },
    });
    expect(d.isBlocked).toHaveBeenCalledExactlyOnceWith(PHONE);
    expect(d.allowSend).not.toHaveBeenCalled();
    expect(d.sendOtp).not.toHaveBeenCalled();
    expect((d.log as ReturnType<typeof vi.fn>).mock.calls).toEqual([
      ["auth.otp.phone_blocked", {}],
    ]);
  });

  it("is only looked up after Turnstile and the limits", async () => {
    const captcha = deps({
      verifyCaptcha: async () => ({ ok: false, reason: "rejected", codes: [] }),
    });
    const limited = deps({
      limits: {
        check: async () => ({ allowed: false, rule: "otp_phone", retryAfterSeconds: 9 }),
        required: true,
      },
    });
    for (const d of [captcha, limited]) {
      expect((await handleOtpRequest(BODY, d)).status).not.toBe(200);
      expect(d.isBlocked).not.toHaveBeenCalled();
    }
  });

  it.each([
    ["sign-up closed", "signup_closed", 403, "signup_closed"],
    ["sign-up open", "sms_refused: no_allowance", 502, "sms_failed"],
  ])(
    "when the check fails the hook's refusal decides (%s): no code, no phone in the log",
    async (_label, message, status, code) => {
      const d = deps({
        isBlocked: async () => Promise.reject(new Error(`timeout for ${PHONE}`)),
        sendOtp: async () => ({ error: { status: 403, code: "unknown", message } }),
      });
      expect(await handleOtpRequest(BODY, d)).toEqual({ status, body: { ok: false, error: code } });
      expect(d.log).toHaveBeenCalledWith("auth.otp.block_check_error", {});
      expect(JSON.stringify((d.log as ReturnType<typeof vi.fn>).mock.calls)).not.toContain(
        "300123",
      );
    },
  );

  it("still maps the old hook's own answer, and as a refusal rather than a server error", async () => {
    const error = { status: 403, code: "unknown", message: "phone_blocked" };
    expect(
      await handleOtpRequest(BODY, deps({ isBlocked: null, sendOtp: async () => ({ error }) })),
    ).toEqual({ status: 403, body: { ok: false, error: "phone_blocked" } });
  });
});

it("shows our project-wide hourly limit like Auth's own: wait, then try again", async () => {
  const error = { status: 429, code: "unknown", message: "sms_refused: send_cap_reached" };
  expect(await handleOtpRequest(BODY, deps({ sendOtp: async () => ({ error }) }))).toEqual({
    status: 429,
    body: { ok: false, error: "rate_limited" },
  });
});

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
    expect(d.limits.check).toHaveBeenCalledWith({ ip: "203.0.113.9", phone: PHONE, smoke: false });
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

describe("handleOtpRequest with the staging smoke bypass (route decides via lib/auth-smoke.ts)", () => {
  const NO_TOKEN = { phone: PHONE, locale: "en" };

  it("skips only Turnstile, logs one line without the phone, and still checks the limits", async () => {
    const d = deps({ captchaBypassed: true, verifyCaptcha: null });
    expect(await handleOtpRequest(NO_TOKEN, d)).toEqual({ status: 200, body: { ok: true } });
    expect(d.limits.check).toHaveBeenCalledWith({ ip: "203.0.113.9", phone: PHONE, smoke: true });
    expect(d.sendOtp).toHaveBeenCalledWith({ phone: PHONE, shouldCreateUser: true, locale: "en" });
    const log = d.log as ReturnType<typeof vi.fn>;
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("otp.turnstile_bypassed", {});
    expect(JSON.stringify(log.mock.calls)).not.toContain(PHONE);
  });

  it("does not call siteverify even when a token is sent", async () => {
    const d = deps({ captchaBypassed: true });
    expect((await handleOtpRequest(BODY, d)).status).toBe(200);
    expect(d.verifyCaptcha).not.toHaveBeenCalled();
  });

  it("still refuses over-limit requests with 429", async () => {
    const d = deps({
      captchaBypassed: true,
      limits: {
        check: vi.fn(async () => ({
          allowed: false as const,
          rule: "otp_phone",
          retryAfterSeconds: 120,
        })),
        required: true,
      },
    });
    expect(await handleOtpRequest(NO_TOKEN, d)).toEqual({
      status: 429,
      body: { ok: false, error: "rate_limited", retryAfter: 120 },
    });
    expect(d.sendOtp).not.toHaveBeenCalled();
  });

  it("still requires the limiter where it is required", async () => {
    const d = deps({ captchaBypassed: true, limits: { check: null, required: true } });
    expect((await handleOtpRequest(NO_TOKEN, d)).status).toBe(503);
    expect(d.sendOtp).not.toHaveBeenCalled();
  });

  it("still applies the sign-up gate and the country check", async () => {
    const closed = deps({ captchaBypassed: true, allowSignup: async () => false });
    await handleOtpRequest(NO_TOKEN, closed);
    expect(closed.sendOtp).toHaveBeenCalledWith(
      expect.objectContaining({ shouldCreateUser: false }),
    );
    const foreign = deps({ captchaBypassed: true });
    expect(await handleOtpRequest({ phone: "+15551234567" }, foreign)).toMatchObject({
      status: 400,
      body: { error: "invalid_phone" },
    });
    expect(foreign.sendOtp).not.toHaveBeenCalled();
  });

  it("without the bypass, a missing token is still refused before anything else", async () => {
    const d = deps({ captchaBypassed: false });
    expect(await handleOtpRequest(NO_TOKEN, d)).toMatchObject({
      status: 400,
      body: { error: "captcha_failed" },
    });
    expect(d.verifyCaptcha).not.toHaveBeenCalled();
    expect(d.limits.check).not.toHaveBeenCalled();
    expect(d.sendOtp).not.toHaveBeenCalled();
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

  it("a smoke request counts only towards its own limit, which leaves room for repeated deploys", () => {
    const checks = otpLimitChecks("203.0.113.9", PHONE, true);
    expect(checks.map((c) => [c.rule.name, c.subject])).toEqual([["otp_smoke", PHONE]]);
    expect(checks[0]?.rule.limit).toBeGreaterThanOrEqual(40);
  });
});
