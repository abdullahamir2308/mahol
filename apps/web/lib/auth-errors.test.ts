import en from "@mahol/i18n/messages/en.json";
import ur from "@mahol/i18n/messages/ur.json";
import { describe, expect, it } from "vitest";
import {
  AUTH_ERROR_CODES,
  authErrorCode,
  formatCountdown,
  OTP_TTL_SECONDS,
  RESEND_COOLDOWN_SECONDS,
  resendSecondsLeft,
} from "./auth-errors";

const T0 = 1_800_000_000_000;

/** Shapes as supabase-js produces them (AuthApiError / AuthRetryableFetchError). */
const apiError = (status: number, code: string, message = "") => ({
  name: "AuthApiError",
  status,
  code,
  message,
});

describe("authErrorCode", () => {
  it("maps network failures", () => {
    expect(
      authErrorCode(
        { name: "AuthRetryableFetchError", status: 0, message: "Failed to fetch" },
        {
          step: "request",
        },
      ),
    ).toBe("network");
    expect(authErrorCode(new TypeError("Failed to fetch"), { step: "verify" })).toBe("network");
    expect(authErrorCode(apiError(504, "request_timeout"), { step: "verify" })).toBe("network");
  });

  it("maps rate limits on both steps", () => {
    expect(authErrorCode(apiError(429, "over_sms_send_rate_limit"), { step: "request" })).toBe(
      "rate_limited",
    );
    expect(authErrorCode(apiError(429, "over_request_rate_limit"), { step: "verify" })).toBe(
      "rate_limited",
    );
    expect(
      authErrorCode(
        apiError(400, "", "For security purposes, you can only request this after 4 seconds."),
        { step: "request" },
      ),
    ).toBe("rate_limited");
  });

  it("maps request-step failures", () => {
    expect(
      authErrorCode(apiError(400, "validation_failed", "Invalid phone number format"), {
        step: "request",
      }),
    ).toBe("invalid_phone");
    expect(authErrorCode(apiError(500, "sms_send_failed"), { step: "request" })).toBe("sms_failed");
    expect(authErrorCode(apiError(400, "phone_provider_disabled"), { step: "request" })).toBe(
      "sms_failed",
    );
  });

  it("maps closed sign-up (public_signup off) for unknown numbers", () => {
    expect(
      authErrorCode(apiError(422, "otp_disabled", "Signups not allowed for otp"), {
        step: "request",
      }),
    ).toBe("signup_closed");
  });

  it("tells a wrong code from an expired one by the time since sending", () => {
    const err = apiError(403, "otp_expired", "Token has expired or is invalid");
    expect(authErrorCode(err, { step: "verify", sentAt: T0, now: T0 + 10_000 })).toBe(
      "invalid_code",
    );
    expect(
      authErrorCode(err, {
        step: "verify",
        sentAt: T0,
        now: T0 + (OTP_TTL_SECONDS + 1) * 1000,
      }),
    ).toBe("expired");
    expect(authErrorCode(err, { step: "verify" })).toBe("invalid_code");
  });

  it("falls back to unknown", () => {
    expect(authErrorCode(null, { step: "verify" })).toBe("unknown");
    expect(authErrorCode("boom", { step: "request" })).toBe("unknown");
    expect(authErrorCode(apiError(500, "unexpected_failure"), { step: "verify" })).toBe("unknown");
  });

  it("has a human-readable message for every code in English and Urdu", () => {
    for (const code of AUTH_ERROR_CODES) {
      expect(en.auth.errors[code], `en ${code}`).toMatch(/\w{3,}/);
      expect(ur.auth.errors[code], `ur ${code}`).toMatch(/[؀-ۿ]{3,}/);
      expect(ur.auth.errors[code]).not.toBe(en.auth.errors[code]);
    }
  });
});

describe("resend timer", () => {
  it("counts down from the cooldown and never goes negative", () => {
    expect(resendSecondsLeft(null, T0)).toBe(0);
    expect(resendSecondsLeft(T0, T0)).toBe(RESEND_COOLDOWN_SECONDS);
    expect(resendSecondsLeft(T0, T0 + 1500)).toBe(RESEND_COOLDOWN_SECONDS - 1);
    expect(resendSecondsLeft(T0, T0 + RESEND_COOLDOWN_SECONDS * 1000)).toBe(0);
    expect(resendSecondsLeft(T0, T0 + 10 * 60_000)).toBe(0);
  });

  it("formats m:ss", () => {
    expect(formatCountdown(60)).toBe("1:00");
    expect(formatCountdown(75)).toBe("1:15");
    expect(formatCountdown(9)).toBe("0:09");
    expect(formatCountdown(-3)).toBe("0:00");
  });
});
