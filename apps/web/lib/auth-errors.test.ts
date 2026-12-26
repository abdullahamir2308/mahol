import en from "@mahol/i18n/messages/en.json";
import ur from "@mahol/i18n/messages/ur.json";
import { describe, expect, it } from "vitest";
import {
  AUTH_ERROR_CODES,
  authErrorCode,
  formatCountdown,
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

  it("uses one wrong-or-expired message for a rejected code", () => {
    const err = apiError(403, "otp_expired", "Token has expired or is invalid");
    expect(authErrorCode(err, { step: "verify" })).toBe("invalid_code");
    expect(en.auth.errors.invalid_code).toMatch(/wrong or has expired/);
  });

  it("maps the Before User Created hook rejections", () => {
    // What Supabase Auth returns when private.hook_before_user_created rejects a new account.
    const closed = { name: "AuthApiError", status: 403, code: "unknown", message: "signup_closed" };
    const badPhone = {
      name: "AuthApiError",
      status: 400,
      code: "unknown",
      message: "invalid_phone",
    };
    expect(authErrorCode(closed, { step: "request" })).toBe("signup_closed");
    expect(authErrorCode(closed, { step: "verify" })).toBe("signup_closed");
    expect(authErrorCode(badPhone, { step: "request" })).toBe("invalid_phone");
  });

  it("maps a blocked number (the ban list) on sign-up, with or without an invite", () => {
    // Local run: POST /auth/v1/otp answers {"code":403,"error_code":"unknown","msg":"phone_blocked"}.
    const blocked = {
      name: "AuthApiError",
      status: 403,
      code: "unknown",
      message: "phone_blocked",
    };
    expect(authErrorCode(blocked, { step: "request" })).toBe("phone_blocked");
    expect(authErrorCode(blocked, { step: "verify" })).toBe("phone_blocked");
    expect(AUTH_ERROR_CODES).toContain("phone_blocked");
  });

  it('does not call a missing ban-list key "blocked": the person did nothing wrong', () => {
    const unavailable = {
      name: "AuthApiError",
      status: 500,
      code: "unknown",
      message: "phone_check_unavailable",
    };
    expect(authErrorCode(unavailable, { step: "request" })).toBe("unknown");
  });

  it("shows the approved wording for a blocked number, with a place for the contact", () => {
    expect(en.auth.errors.phone_blocked).toBe(
      "This number can't be used to join {brand}. For help, write to {contact}.",
    );
    expect(ur.auth.errors.phone_blocked).toContain("{contact}");
    expect(ur.auth.errors.phone_blocked).toContain("{brand}");
  });

  it("maps the refusals of the sign-up gate and the Send Email hook, for e-mail and Google", () => {
    const refused = (message: string, status = 403) => apiError(status, "unknown", message);
    for (const method of ["email", "google"] as const) {
      for (const step of ["request", "verify"] as const) {
        const context = { step, method };
        // With 429 too: that is the whole hour's limit, not this visitor's own.
        expect(authErrorCode(refused("signup_limit", 429), context)).toBe("signup_limit");
        expect(authErrorCode(refused("signup_closed"), context)).toBe("signup_closed");
        expect(authErrorCode(refused("email_not_accepted"), context)).toBe("email_not_accepted");
      }
    }
    const request = { step: "request", method: "email" } as const;
    expect(authErrorCode(refused("email_refused: daily_limit"), request)).toBe("email_day_limit");
    expect(authErrorCode(refused("email_refused: monthly_limit"), request)).toBe(
      "email_month_limit",
    );
    expect(authErrorCode(refused("email_refused: no_allowance"), request)).toBe("email_failed");
  });

  it("speaks of the code by e-mail or of Google, not of a phone or a lost connection", () => {
    const down = { name: "AuthRetryableFetchError", status: 500, message: "Database error" };
    expect(authErrorCode(down, { step: "verify", method: "google" })).toBe("google_failed");
    expect(authErrorCode(down, { step: "request", method: "email" })).toBe("email_failed");
    expect(authErrorCode(down, { step: "verify", method: "email" })).toBe("email_verify_failed");
    const offline = { name: "AuthRetryableFetchError", status: 0, message: "Failed to fetch" };
    for (const method of ["phone", "email", "google"] as const) {
      expect(authErrorCode(offline, { step: "verify", method })).toBe("network");
    }
    const wrong = apiError(403, "otp_expired", "Token has expired or is invalid");
    expect(authErrorCode(wrong, { step: "verify", method: "email" })).toBe("invalid_email_code");
    expect(
      authErrorCode(apiError(400, "email_address_invalid"), { step: "request", method: "email" }),
    ).toBe("invalid_email");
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
