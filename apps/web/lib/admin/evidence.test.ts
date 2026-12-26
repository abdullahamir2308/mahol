import { describe, expect, it } from "vitest";
import type { ModerationEvidence } from "@mahol/db";
import { actionsForReport, toEvidenceView } from "./evidence";

const row: ModerationEvidence = {
  report_id: "11111111-1111-4111-8111-111111111111",
  target_type: "message",
  target_id: "22222222-2222-4222-8222-222222222222",
  offender_id: "33333333-3333-4333-8333-333333333333",
  first_name: "Sana",
  message_body: "the kept text",
  plan_title: null,
  plan_description: null,
  content_created_at: "2026-12-20T10:00:00Z",
  plan_starts_at: null,
  captured_at: "2026-12-21T10:00:00Z",
  expires_at: "2027-01-20T10:00:00Z",
  account_deleted: true,
  can_ban: true,
  reported_at: null,
  changed_since_report: false,
  profile_bio: null,
  plan_area_name: null,
  plan_cost_note: null,
  plan_cover_path: null,
  plan_cover_preset: null,
};

describe("toEvidenceView", () => {
  it("keeps what a moderator decides on, with the account-deleted flag and the last day of the copy", () => {
    expect(toEvidenceView(row)).toEqual({
      firstName: "Sana",
      messageBody: "the kept text",
      planTitle: null,
      planDescription: null,
      planAreaName: null,
      planCostNote: null,
      planCoverUrl: null,
      profileBio: null,
      contentCreatedAt: "2026-12-20T10:00:00Z",
      planStartsAt: null,
      asReported: false,
      changedSinceReport: false,
      capturedAt: "2026-12-21T10:00:00Z",
      expiresAt: "2027-01-20T10:00:00Z",
      accountDeleted: true,
      canBan: true,
    });
  });

  it("says when the copy is the reported version, and that it was edited afterwards", () => {
    const plan: ModerationEvidence = {
      ...row,
      target_type: "plan",
      message_body: null,
      plan_title: "As reported",
      plan_cost_note: "cash only",
      reported_at: "2026-12-21T10:00:00Z",
      changed_since_report: true,
      account_deleted: false,
    };
    expect(toEvidenceView(plan, "https://x.test/cover.webp")).toMatchObject({
      planTitle: "As reported",
      planCostNote: "cash only",
      planCoverUrl: "https://x.test/cover.webp",
      asReported: true,
      changedSinceReport: true,
    });
  });

  it("carries no ids: not the report's, the target's or the offender's", () => {
    const keys = Object.keys(toEvidenceView(row));
    expect(keys.filter((key) => /id$/i.test(key))).toEqual([]);
    expect(JSON.stringify(toEvidenceView(row))).not.toContain(row.offender_id!);
  });
});

describe("actionsForReport", () => {
  it("a live account keeps every action that fits the target", () => {
    expect(actionsForReport("message", { accountDeleted: false, canBan: true })).toEqual([
      "dismiss",
      "warn",
      "hide_content",
      "suspend",
      "ban",
    ]);
    expect(actionsForReport("user", { accountDeleted: false, canBan: true })).not.toContain(
      "hide_content",
    );
  });

  it("a deleted account can only be banned (its number) or have its report closed", () => {
    for (const target of ["user", "plan", "message"] as const) {
      expect(actionsForReport(target, { accountDeleted: true, canBan: true })).toEqual([
        "dismiss",
        "ban",
      ]);
    }
  });

  it("with no number left to block, only dismissing remains", () => {
    expect(actionsForReport("plan", { accountDeleted: true, canBan: false })).toEqual(["dismiss"]);
  });
});
