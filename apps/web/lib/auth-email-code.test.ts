import { createHash } from "node:crypto";
import type { EmailCodePermission } from "@mahol/db";
import { describe, expect, it, vi } from "vitest";
import {
  emailCodeLimitChecks,
  handleEmailCodeRequest,
  type EmailCodeDeps,
} from "./auth-email-code";

const EMAIL = "sana@gmail.com";
const BODY = { email: " Sana@Gmail.com", turnstileToken: "tok", locale: "ur" };
const NEW: EmailCodePermission = { allowed: true, new_account: true, reason: "ok" };

function deps(overrides: Partial<EmailCodeDeps> = {}) {
  const base: EmailCodeDeps = {
    verifyCaptcha: vi.fn(async () => ({ ok: true as const })),
    limits: { check: vi.fn(async () => ({ allowed: true as const })), required: true },
    permission: vi.fn(async () => NEW),
    ip: "203.0.113.9",
    sendOtp: vi.fn(async () => ({ error: null })),
    log: vi.fn(),
    siteUrl: "https://mahol.example",
  };
  return { ...base, ...overrides };
}
const logged = (d: EmailCodeDeps) => JSON.stringify((d.log as ReturnType<typeof vi.fn>).mock.calls);

describe("handleEmailCodeRequest", () => {
  it("checks Turnstile, the limits and the permission, in that order, then asks Auth", async () => {
    const order: string[] = [];
    const step =
      <T>(name: string, value: T) =>
      async () => {
        order.push(name);
        return value;
      };
    const d = deps({
      verifyCaptcha: step("captcha", { ok: true as const }),
      limits: { check: step("limits", { allowed: true as const }), required: true },
      permission: vi.fn(step("permission", NEW)),
      sendOtp: vi.fn(step("send", { error: null })),
    });
    expect(await handleEmailCodeRequest(BODY, d)).toEqual({ status: 200, body: { ok: true } });
    expect(order).toEqual(["captcha", "limits", "permission", "send"]);
    expect(d.permission).toHaveBeenCalledWith({
      email: EMAIL,
      ip: "203.0.113.9",
      locale: "ur",
      permitHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(d.sendOtp).toHaveBeenCalledWith({
      email: EMAIL,
      shouldCreateUser: true,
      locale: "ur",
      redirectTo: expect.stringMatching(/^https:\/\/mahol\.example\/\?permit=[\w-]{43}$/),
    });
  });

  it("each request has a permit of its own: Auth gets it, the database its hash, the log neither", async () => {
    const seen = new Set<string>();
    for (const error of [null, { status: 500, message: "x" }]) {
      const d = deps({ sendOtp: vi.fn(async () => ({ error })) });
      await handleEmailCodeRequest(BODY, d);
      const { redirectTo } = vi.mocked(d.sendOtp).mock.calls[0]![0];
      const permit = new URL(redirectTo).searchParams.get("permit")!;
      const { permitHash } = vi.mocked(d.permission!).mock.calls[0]![0];
      expect(permitHash).toBe(createHash("sha256").update(permit).digest("hex"));
      expect(logged(d)).not.toContain(permit);
      seen.add(permit);
    }
    expect(seen.size).toBe(2);
  });

  it("an existing account never creates a user", async () => {
    const d = deps({
      permission: async () => ({ allowed: true, new_account: false, reason: "existing_account" }),
    });
    await handleEmailCodeRequest(BODY, d);
    expect(d.sendOtp).toHaveBeenCalledWith(expect.objectContaining({ shouldCreateUser: false }));
  });

  it.each([
    [{ ...BODY, email: "sana" }, "invalid_email"],
    [{ ...BODY, turnstileToken: "" }, "captcha_failed"],
    [{ email: EMAIL }, "captcha_failed"],
    ["x", "invalid_email"],
  ])("refuses a bad body before anything else (%#)", async (body, error) => {
    const d = deps();
    expect(await handleEmailCodeRequest(body, d)).toEqual({
      status: 400,
      body: { ok: false, error },
    });
    expect(d.verifyCaptcha).not.toHaveBeenCalled();
  });

  it("logs why the browser had no token, and never the address", async () => {
    const d = deps();
    const raw = { email: EMAIL, turnstileError: "400020" };
    expect((await handleEmailCodeRequest(raw, d)).status).toBe(400);
    expect(d.log).toHaveBeenCalledWith("auth.email.captcha_missing", { browser: "400020" });
    expect(logged(d)).not.toContain(EMAIL);
  });

  it("a failed Turnstile check touches no database", async () => {
    const d = deps({
      verifyCaptcha: async () => ({ ok: false, reason: "rejected", codes: [] }),
    });
    expect((await handleEmailCodeRequest(BODY, d)).body).toEqual({
      ok: false,
      error: "captcha_failed",
    });
    expect(d.limits.check).not.toHaveBeenCalled();
    expect(d.permission).not.toHaveBeenCalled();
  });

  it.each([
    ["signup_closed", 403, "signup_closed"],
    ["email_not_accepted", 403, "email_not_accepted"],
    // The same as any code that couldn't be sent.
    ["blocked", 502, "email_failed"],
    ["signup_limit", 429, "signup_limit"],
    ["email_limit", 429, "signup_limit"],
    ["connection_limit", 429, "signup_limit"],
    ["daily_limit", 429, "email_day_limit"],
    ["monthly_limit", 429, "email_month_limit"],
    ["not_configured", 503, "unavailable"],
    ["something new", 503, "unavailable"],
  ])("refused with %s: HTTP %i, and Auth isn't asked", async (reason, status, error) => {
    const d = deps({
      permission: async () => ({ allowed: false, new_account: true, reason: reason as "blocked" }),
    });
    expect(await handleEmailCodeRequest(BODY, d)).toEqual({ status, body: { ok: false, error } });
    expect(d.sendOtp).not.toHaveBeenCalled();
    expect(logged(d)).not.toContain("sana");
  });

  it.each<[string, Partial<EmailCodeDeps>]>([
    ["no Turnstile secret", { verifyCaptcha: null }],
    ["no limiter where it is required", { limits: { check: null, required: true } }],
    ["no service-role key", { permission: null }],
    [
      "a database error that quotes the address",
      {
        permission: async () => {
          throw new Error(`duplicate key ${EMAIL}`);
        },
      },
    ],
  ])("fails closed: %s", async (_label, overrides) => {
    const d = deps(overrides);
    expect(await handleEmailCodeRequest(BODY, d)).toEqual({
      status: 503,
      body: { ok: false, error: "unavailable" },
    });
    expect(d.sendOtp).not.toHaveBeenCalled();
    expect(logged(d)).not.toContain("sana");
  });

  it("says how long to wait at our own limit; a limiter that is down lets the request go on", async () => {
    const limited = deps({
      limits: {
        check: async () => ({ allowed: false, rule: "email_code", retryAfterSeconds: 90 }),
        required: true,
      },
    });
    expect(await handleEmailCodeRequest(BODY, limited)).toEqual({
      status: 429,
      body: { ok: false, error: "rate_limited", retryAfter: 90 },
    });
    const down = deps({
      limits: {
        check: async () => {
          throw new Error("down");
        },
        required: true,
      },
    });
    expect((await handleEmailCodeRequest(BODY, down)).status).toBe(200);
  });

  it.each([
    [{ status: 429, message: "email_refused: daily_limit" }, 429, "email_day_limit"],
    [{ status: 429, message: "email_refused: monthly_limit" }, 429, "email_month_limit"],
    [{ status: 500, message: "email_refused: provider_unavailable" }, 502, "email_failed"],
    [{ status: 403, message: "email_refused: no_allowance" }, 502, "email_failed"],
    [{ status: 422, code: "hook_timeout", message: "x" }, 502, "email_failed"],
    [{ status: 429, code: "over_email_send_rate_limit", message: "x" }, 429, "rate_limited"],
    [{ status: 400, code: "email_address_invalid", message: "x" }, 400, "invalid_email"],
    [{ status: 403, message: "signup_closed" }, 403, "signup_closed"],
  ])("maps Auth's answer %j", async (error, status, code) => {
    const d = deps({ sendOtp: async () => ({ error }) });
    expect(await handleEmailCodeRequest(BODY, d)).toEqual({
      status,
      body: { ok: false, error: code },
    });
  });
});

describe("emailCodeLimitChecks", () => {
  it("counts the connection first, then the mailbox; all spellings of a Gmail address are one", () => {
    expect(
      emailCodeLimitChecks("1.2.3.4", "S.ana+1@gmail.com").map((c) => [c.rule.name, c.subject]),
    ).toEqual([
      ["email_code_ip", "1.2.3.4"],
      ["email_code_ip_day", "1.2.3.4"],
      ["email_code", EMAIL],
      ["email_code_day", EMAIL],
    ]);
    expect(emailCodeLimitChecks(null, EMAIL)).toHaveLength(2);
  });
});
