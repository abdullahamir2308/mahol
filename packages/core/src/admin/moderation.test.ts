import { describe, expect, it } from "vitest";
import {
  actionsForTarget,
  banLinkedInputSchema,
  evidenceViewInputSchema,
  hasPhoneLikeDigits,
  liftPhoneBlockInputSchema,
  liveToggleInputSchema,
  moderateReportInputSchema,
  planSearchSchema,
  userRoleInputSchema,
  userSearchSchema,
  userStatusInputSchema,
  verificationDecisionInputSchema,
} from "./moderation";

const ID = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";

describe("actionsForTarget", () => {
  it("offers hiding only for plans and messages", () => {
    expect(actionsForTarget("user")).toEqual(["dismiss", "warn", "suspend", "ban"]);
    expect(actionsForTarget("plan")).toEqual(["dismiss", "warn", "hide_content", "suspend", "ban"]);
    expect(actionsForTarget("message")).toEqual([
      "dismiss",
      "warn",
      "hide_content",
      "suspend",
      "ban",
    ]);
  });
});

describe("moderateReportInputSchema", () => {
  it("accepts a known action and trims the note", () => {
    expect(
      moderateReportInputSchema.parse({ reportId: ID, action: "warn", note: "  be kind " }),
    ).toEqual({
      reportId: ID,
      action: "warn",
      note: "be kind",
    });
    expect(moderateReportInputSchema.parse({ reportId: ID, action: "dismiss" }).note).toBeNull();
    expect(
      moderateReportInputSchema.parse({ reportId: ID, action: "dismiss", note: "   " }).note,
    ).toBeNull();
  });
  it("refuses unknown actions, bad ids, long notes and extra fields", () => {
    expect(moderateReportInputSchema.safeParse({ reportId: ID, action: "delete" }).success).toBe(
      false,
    );
    expect(moderateReportInputSchema.safeParse({ reportId: "x", action: "warn" }).success).toBe(
      false,
    );
    expect(
      moderateReportInputSchema.safeParse({ reportId: ID, action: "warn", note: "x".repeat(1001) })
        .success,
    ).toBe(false);
    expect(
      moderateReportInputSchema.safeParse({ reportId: ID, action: "warn", status: "actioned" })
        .success,
    ).toBe(false);
  });
});

describe("verificationDecisionInputSchema", () => {
  it("approves without a reason", () => {
    expect(
      verificationDecisionInputSchema.safeParse({ verificationId: ID, approve: true }).success,
    ).toBe(true);
  });
  it("needs a reason to reject, up to 500 characters", () => {
    expect(
      verificationDecisionInputSchema.safeParse({ verificationId: ID, approve: false }).success,
    ).toBe(false);
    expect(
      verificationDecisionInputSchema.safeParse({
        verificationId: ID,
        approve: false,
        reason: "  ",
      }).success,
    ).toBe(false);
    expect(
      verificationDecisionInputSchema.safeParse({
        verificationId: ID,
        approve: false,
        reason: "Photo is blurry",
      }).success,
    ).toBe(true);
    expect(
      verificationDecisionInputSchema.safeParse({
        verificationId: ID,
        approve: false,
        reason: "x".repeat(501),
      }).success,
    ).toBe(false);
  });
});

describe("user actions", () => {
  it("validates status and role changes", () => {
    expect(
      userStatusInputSchema.safeParse({ userId: ID, status: "suspended", reason: "spam" }).success,
    ).toBe(true);
    expect(userStatusInputSchema.safeParse({ userId: ID, status: "deleted" }).success).toBe(false);
    expect(userRoleInputSchema.safeParse({ userId: ID, role: "ambassador" }).success).toBe(true);
    expect(userRoleInputSchema.safeParse({ userId: ID, role: "moderator" }).success).toBe(true);
    expect(userRoleInputSchema.safeParse({ userId: ID, role: "admin" }).success).toBe(false);
  });
  it("validates the live toggle", () => {
    expect(liveToggleInputSchema.safeParse({ kind: "city", id: ID, isLive: true }).success).toBe(
      true,
    );
    expect(
      liveToggleInputSchema.safeParse({ kind: "interest", id: ID, isLive: true }).success,
    ).toBe(false);
    expect(liveToggleInputSchema.safeParse({ kind: "city", id: ID }).success).toBe(false);
  });
});

describe("search filters (query strings)", () => {
  it("drops values it does not understand instead of failing", () => {
    expect(userSearchSchema.parse({ q: "  ali ", role: "moderator", status: "banned" })).toEqual({
      q: "ali",
      role: "moderator",
      status: "banned",
    });
    expect(userSearchSchema.parse({ q: "", role: "wizard", status: 5 })).toEqual({
      q: undefined,
      role: undefined,
      status: undefined,
    });
    expect(userSearchSchema.parse({ q: "x".repeat(61) }).q).toBeUndefined();
    expect(planSearchSchema.parse({ q: "run", status: "published", city: ID })).toEqual({
      q: "run",
      status: "published",
      city: ID,
    });
    expect(planSearchSchema.parse({ status: "gone", city: "not-a-uuid" })).toEqual({
      q: undefined,
      status: undefined,
      city: undefined,
    });
  });
});

describe("Phase 2.5 admin inputs (G4)", () => {
  it("opens one report's kept copy by id, nothing else", () => {
    expect(evidenceViewInputSchema.safeParse({ reportId: ID }).success).toBe(true);
    expect(evidenceViewInputSchema.safeParse({ reportId: "x" }).success).toBe(false);
    expect(evidenceViewInputSchema.safeParse({ reportId: ID, reportIds: [ID] }).success).toBe(
      false,
    );
  });

  it("switches linked bans on or off with a boolean", () => {
    expect(banLinkedInputSchema.safeParse({ enabled: false }).success).toBe(true);
    expect(banLinkedInputSchema.safeParse({ enabled: "yes" }).success).toBe(false);
    expect(banLinkedInputSchema.safeParse({}).success).toBe(false);
  });

  it.each([
    ["+92 300 1234567", "+923001234567"],
    ["(+92) 300-1234567", "+923001234567"],
    ["923001234567", "923001234567"],
    ["  +44 20 7946 0958  ", "+442079460958"],
  ])("takes the number %j as typed (spaces, dashes, brackets allowed)", (typed, clean) => {
    const parsed = liftPhoneBlockInputSchema.safeParse({ phone: typed, reason: null });
    expect(parsed.success && parsed.data.phone).toBe(clean);
  });

  it.each(["", "abc", "+0123456789", "12345", "+1234567890123456", "+92 300 12x4567"])(
    "refuses the number %j",
    (phone) => {
      const parsed = liftPhoneBlockInputSchema.safeParse({ phone, reason: null });
      expect(parsed.success).toBe(false);
      if (!parsed.success) expect(parsed.error.issues[0]?.message).toBe("invalid_phone");
    },
  );

  it("trims the reason and turns an empty one into null", () => {
    expect(
      liftPhoneBlockInputSchema.parse({ phone: "+923001234567", reason: "  SIM reissued  " })
        .reason,
    ).toBe("SIM reissued");
    expect(
      liftPhoneBlockInputSchema.parse({ phone: "+923001234567", reason: "   " }).reason,
    ).toBeNull();
    expect(liftPhoneBlockInputSchema.parse({ phone: "+923001234567" }).reason).toBeNull();
  });

  it("refuses a reason that holds a phone number or date (8+ digits in a row)", () => {
    for (const reason of [
      "new owner of 03001234567",
      "number 0300 1234 567",
      "+92-300-1234567",
      "2026-12-26",
      "٠٣٠٠١٢٣٤٥٦٧",
      "۰۳۰۰۱۲۳۴۵۶۷",
    ]) {
      const parsed = liftPhoneBlockInputSchema.safeParse({ phone: "+923001234567", reason });
      expect(parsed.success, reason).toBe(false);
      if (!parsed.success) expect(parsed.error.issues[0]?.message).toBe("reason_has_number");
    }
    expect(hasPhoneLikeDigits("SIM reissued on the 26th, ticket 123")).toBe(false);
    expect(hasPhoneLikeDigits("1234567")).toBe(false);
  });

  it("limits the reason to 1000 characters", () => {
    expect(
      liftPhoneBlockInputSchema.safeParse({ phone: "+923001234567", reason: "a".repeat(1001) })
        .success,
    ).toBe(false);
    expect(
      liftPhoneBlockInputSchema.safeParse({ phone: "+923001234567", reason: "a".repeat(1000) })
        .success,
    ).toBe(true);
  });
});
