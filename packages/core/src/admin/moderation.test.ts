import { describe, expect, it } from "vitest";
import {
  actionsForTarget,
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
