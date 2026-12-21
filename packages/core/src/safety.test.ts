import { describe, expect, it } from "vitest";
import {
  canHideFromMen,
  deleteAccountInputSchema,
  matchesDeleteConfirmation,
  familySharePath,
  fitWithin,
  isExistingReport,
  isFamilyToken,
  OTP_RATE_LIMITS,
  REPORT_REASON_CODES,
  REPORT_REASONS_BY_TARGET,
  REPORT_TARGETS,
  TURNSTILE_TOKEN_MAX,
  verificationObjectName,
  verificationPathsOwnedBy,
  verificationState,
  VERIFICATION_OBJECT_PATTERN,
} from "./safety";
import {
  otpRequestBodySchema,
  otpSmokeRequestBodySchema,
  privacySettingsSchema,
  reportInputSchema,
  verificationSubmitSchema,
} from "./safety-schemas";

const USER = "6f1c1a4e-2b7d-4c1e-9a55-0d2f8f1b9c01";
const OTHER = "0b9a7c3e-1d2f-4e5a-8b6c-7d8e9f0a1b2c";

describe("privacy settings", () => {
  it("accepts the four photo visibility values", () => {
    for (const v of ["everyone", "members", "women", "nobody"]) {
      expect(
        privacySettingsSchema.safeParse({ hideFromMen: false, photoVisibility: v }).success,
      ).toBe(true);
    }
  });

  it("rejects unknown visibility and non-boolean flags", () => {
    expect(
      privacySettingsSchema.safeParse({ hideFromMen: false, photoVisibility: "friends" }).success,
    ).toBe(false);
    expect(
      privacySettingsSchema.safeParse({ hideFromMen: "yes", photoVisibility: "members" }).success,
    ).toBe(false);
  });

  it("only women can hide from men", () => {
    expect(canHideFromMen("female")).toBe(true);
    expect(canHideFromMen("male")).toBe(false);
    expect(canHideFromMen(null)).toBe(false);
    expect(canHideFromMen(undefined)).toBe(false);
  });
});

describe("reportInputSchema", () => {
  it("parses a valid report and trims details", () => {
    const parsed = reportInputSchema.parse({
      targetType: "user",
      targetId: USER,
      reason: "harassment",
      details: "  rude in chat  ",
    });
    expect(parsed).toEqual({
      targetType: "user",
      targetId: USER,
      reason: "harassment",
      details: "rude in chat",
      alsoBlock: false,
    });
  });

  it("turns empty details into null", () => {
    const parsed = reportInputSchema.parse({
      targetType: "plan",
      targetId: USER,
      reason: "spam",
      details: "   ",
    });
    expect(parsed.details).toBeNull();
  });

  it("refuses keyword_filter, unknown targets and long details", () => {
    expect(
      reportInputSchema.safeParse({ targetType: "user", targetId: USER, reason: "keyword_filter" })
        .success,
    ).toBe(false);
    expect(
      reportInputSchema.safeParse({ targetType: "crew", targetId: USER, reason: "spam" }).success,
    ).toBe(false);
    expect(
      reportInputSchema.safeParse({
        targetType: "user",
        targetId: USER,
        reason: "spam",
        details: "x".repeat(1001),
      }).success,
    ).toBe(false);
    expect(
      reportInputSchema.safeParse({ targetType: "user", targetId: "nope", reason: "spam" }).success,
    ).toBe(false);
  });

  it("allows 'also block' only for people", () => {
    expect(
      reportInputSchema.safeParse({
        targetType: "plan",
        targetId: USER,
        reason: "spam",
        alsoBlock: true,
      }).success,
    ).toBe(false);
    expect(
      reportInputSchema.safeParse({
        targetType: "user",
        targetId: USER,
        reason: "spam",
        alsoBlock: true,
      }).success,
    ).toBe(true);
  });

  it("offers only known reasons for every target", () => {
    for (const target of REPORT_TARGETS) {
      const reasons = REPORT_REASONS_BY_TARGET[target];
      expect(reasons.length).toBeGreaterThan(2);
      for (const r of reasons) expect(REPORT_REASON_CODES).toContain(r);
      expect(reasons.at(-1)).toBe("other");
    }
    expect(REPORT_REASONS_BY_TARGET.plan).not.toContain("fake_profile");
  });

  it("tells an existing open report from a new one", () => {
    const now = Date.parse("2026-12-20T10:00:00Z");
    expect(isExistingReport("2026-12-20T09:59:58Z", now)).toBe(false);
    expect(isExistingReport("2026-12-20T09:00:00Z", now)).toBe(true);
    expect(isExistingReport("garbage", now)).toBe(false);
  });
});

describe("family share", () => {
  it("recognises 43-character base64url tokens only", () => {
    const token = "A".repeat(40) + "-_9";
    expect(isFamilyToken(token)).toBe(true);
    expect(isFamilyToken(token + "=")).toBe(false);
    expect(isFamilyToken("A".repeat(42))).toBe(false);
    expect(isFamilyToken("A".repeat(42) + "/")).toBe(false);
    expect(familySharePath(token)).toBe(`/share/${token}`);
  });
});

describe("host verification", () => {
  it("builds object names the storage policy accepts", () => {
    const name = verificationObjectName(USER, "front", "abcDEF123_-xyz");
    expect(name).toBe(`${USER}/abcDEF123_-xyz-front.jpg`);
    expect(VERIFICATION_OBJECT_PATTERN.test(name)).toBe(true);
  });

  it("refuses short randoms and bad user ids", () => {
    expect(() => verificationObjectName(USER, "back", "short")).toThrow();
    expect(() => verificationObjectName("not-a-uuid", "back", "abcdefghij")).toThrow();
  });

  it("checks each path has the right kind and owner", () => {
    const ok = {
      cnicFront: `${USER}/aaaaaaaaaa-front.jpg`,
      cnicBack: `${USER}/bbbbbbbbbb-back.jpg`,
      selfie: `${USER}/cccccccccc-selfie.webp`,
    };
    expect(verificationSubmitSchema.safeParse(ok).success).toBe(true);
    expect(verificationPathsOwnedBy(ok, USER)).toBe(true);
    expect(verificationPathsOwnedBy(ok, OTHER)).toBe(false);
    expect(
      verificationSubmitSchema.safeParse({ ...ok, cnicFront: `${USER}/aaaaaaaaaa-back.jpg` })
        .success,
    ).toBe(false);
    expect(
      verificationSubmitSchema.safeParse({ ...ok, selfie: `../${USER}/cccccccccc-selfie.jpg` })
        .success,
    ).toBe(false);
  });

  it("fits images within the long edge without upscaling", () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(10000, 10, 1600)).toEqual({ width: 1600, height: 2 });
    expect(fitWithin(1, 100000, 1600)).toEqual({ width: 1, height: 1600 });
    expect(() => fitWithin(0, 10)).toThrow();
    expect(() => fitWithin(Number.NaN, 10)).toThrow();
  });

  it("derives the S16 state", () => {
    const row = {
      status: "pending" as const,
      created_at: "2026-12-20T10:00:00Z",
      reviewed_at: null,
      reject_reason: null,
    };
    expect(verificationState(true, row)).toEqual({ state: "approved" });
    expect(verificationState(false, null)).toEqual({ state: "none" });
    expect(verificationState(false, row)).toEqual({
      state: "pending",
      submittedAt: "2026-12-20T10:00:00Z",
    });
    expect(
      verificationState(false, {
        ...row,
        status: "rejected",
        reviewed_at: "2026-12-21T10:00:00Z",
        reject_reason: "Blurry photo",
      }),
    ).toEqual({ state: "rejected", reason: "Blurry photo", decidedAt: "2026-12-21T10:00:00Z" });
    expect(
      verificationState(false, { ...row, status: "approved", reviewed_at: "2026-12-21" }),
    ).toEqual({ state: "none" });
  });
});

describe("OTP request body", () => {
  it("needs a phone and a Turnstile token", () => {
    expect(
      otpRequestBodySchema.safeParse({ phone: "+923001234567", turnstileToken: "tok" }).success,
    ).toBe(true);
    const missing = otpRequestBodySchema.safeParse({ phone: "+923001234567", turnstileToken: "" });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]?.message).toBe("captcha_failed");
    expect(
      otpRequestBodySchema.safeParse({
        phone: "+923001234567",
        turnstileToken: "x".repeat(TURNSTILE_TOKEN_MAX + 1),
      }).success,
    ).toBe(false);
    expect(
      otpRequestBodySchema.safeParse({ phone: "+92", turnstileToken: "tok", locale: "en" }).success,
    ).toBe(false);
    expect(
      otpRequestBodySchema.safeParse({
        phone: "+923001234567",
        turnstileToken: "tok",
        locale: "fr",
      }).success,
    ).toBe(false);
  });

  it("lets only the smoke-bypass body omit the token (phone still checked)", () => {
    const phone = "+923001234567";
    expect(otpSmokeRequestBodySchema.safeParse({ phone }).success).toBe(true);
    expect(otpSmokeRequestBodySchema.safeParse({ phone, turnstileToken: "" }).success).toBe(true);
    expect(otpSmokeRequestBodySchema.safeParse({ phone: "+92" }).success).toBe(false);
    expect(
      otpSmokeRequestBodySchema.safeParse({
        phone,
        turnstileToken: "x".repeat(TURNSTILE_TOKEN_MAX + 1),
      }).success,
    ).toBe(false);
    expect(otpRequestBodySchema.safeParse({ phone }).success).toBe(false);
  });

  it("keeps the limits sane", () => {
    for (const rule of Object.values(OTP_RATE_LIMITS)) {
      expect(rule.limit).toBeGreaterThan(0);
      expect(rule.windowSeconds).toBeGreaterThan(0);
      expect(rule.windowSeconds).toBeLessThanOrEqual(604_800);
      expect(rule.name).toMatch(/^[a-z_]+$/);
    }
    expect(OTP_RATE_LIMITS.phoneDay.limit).toBeGreaterThan(OTP_RATE_LIMITS.phoneHour.limit);
  });
});

describe("delete account confirmation", () => {
  it("accepts the typed word in any of the given locales, ignoring case and outer spaces", () => {
    expect(matchesDeleteConfirmation("  DELETE ", ["delete", "حذف"])).toBe(true);
    expect(matchesDeleteConfirmation("حذف", ["delete", "حذف"])).toBe(true);
    expect(matchesDeleteConfirmation("delet", ["delete", "حذف"])).toBe(false);
    expect(matchesDeleteConfirmation("   ", ["delete"])).toBe(false);
  });

  it("the input schema takes exactly one short string", () => {
    expect(deleteAccountInputSchema.safeParse({ confirmation: "delete" }).success).toBe(true);
    expect(deleteAccountInputSchema.safeParse({ confirmation: "x".repeat(65) }).success).toBe(
      false,
    );
    expect(deleteAccountInputSchema.safeParse({ confirmation: "delete", extra: 1 }).success).toBe(
      false,
    );
    expect(deleteAccountInputSchema.safeParse(null).success).toBe(false);
  });
});
