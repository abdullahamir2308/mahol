import { describe, expect, it, vi } from "vitest";
import { postOtpRequest, toSignInError } from "./otp-request";

describe("toSignInError", () => {
  it("keeps codes the form has words for", () => {
    expect(toSignInError("captcha_failed", 403)).toBe("captcha_failed");
    expect(toSignInError("signup_closed", 403)).toBe("signup_closed");
    expect(toSignInError("rate_limited", 429)).toBe("rate_limited");
  });

  it("falls back by status, and never blames the visitor for server trouble", () => {
    expect(toSignInError(undefined, 429)).toBe("rate_limited");
    expect(toSignInError("unavailable", 503)).toBe("unknown");
    expect(toSignInError(undefined, 504)).toBe("network");
    expect(toSignInError("weird", 500)).toBe("unknown");
  });
});

describe("postOtpRequest", () => {
  it("posts JSON to /auth/otp", async () => {
    const fetchImpl = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    const result = await postOtpRequest(
      { phone: "+923001234567", turnstileToken: "tok", locale: "fr" },
      fetchImpl,
    );
    expect(result).toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/auth/otp");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      phone: "+923001234567",
      turnstileToken: "tok",
      locale: "en",
    });
  });

  it("leaves a missing token out of the body (the server decides)", async () => {
    const fetchImpl = vi.fn(
      async () => new Response('{"ok":false,"error":"captcha_failed"}', { status: 400 }),
    );
    const result = await postOtpRequest(
      { phone: "+923001234567", turnstileToken: null, locale: "ur" },
      fetchImpl,
    );
    expect(result).toEqual({ ok: false, error: "captcha_failed" });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ phone: "+923001234567", locale: "ur" });
  });

  it("turns error answers (even non-JSON) into results", async () => {
    const forbidden = vi.fn(
      async () => new Response('{"ok":false,"error":"captcha_failed"}', { status: 403 }),
    );
    expect(
      await postOtpRequest({ phone: "+92", turnstileToken: "t", locale: "en" }, forbidden),
    ).toEqual({ ok: false, error: "captcha_failed" });
    const html = vi.fn(async () => new Response("<html>", { status: 502 }));
    expect(await postOtpRequest({ phone: "+92", turnstileToken: "t", locale: "en" }, html)).toEqual(
      {
        ok: false,
        error: "network",
      },
    );
  });
});
