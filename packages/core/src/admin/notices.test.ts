import { describe, expect, it } from "vitest";
import { REPORT_ACTIONS } from "./moderation";
import {
  actionsForDeletedAccount,
  NOTICE_IDS,
  noticeNeedsPlan,
  plannedNotices,
  type NoticeId,
} from "./notices";
import { REPORT_TARGETS } from "../safety";

const ids = (
  action: Parameters<typeof plannedNotices>[0]["action"],
  targetType: "user" | "plan" | "message",
  accountDeleted = false,
) => plannedNotices({ action, targetType, accountDeleted }).map((n) => `${n.audience}:${n.notice}`);

describe("plannedNotices (what each moderator action tells people, 5A.3)", () => {
  it("dismissing tells nobody", () => {
    for (const target of REPORT_TARGETS) expect(ids("dismiss", target)).toEqual([]);
  });
  it("warn tells the person", () => {
    for (const target of REPORT_TARGETS)
      expect(ids("warn", target)).toEqual(["person:moderation_warning"]);
  });
  it("hiding a message tells its sender", () => {
    expect(ids("hide_content", "message")).toEqual(["person:moderation_message_hidden"]);
  });
  it("hiding a plan tells the host and, in different words, the members: never 'the host cancelled'", () => {
    expect(ids("hide_content", "plan")).toEqual([
      "person:moderation_plan_hidden",
      "members:plan_removed",
    ]);
    expect(NOTICE_IDS).not.toContain("plan_cancelled");
  });
  it("suspend and ban show the status screen", () => {
    expect(ids("suspend", "user")).toEqual(["person:suspended"]);
    expect(ids("ban", "user")).toEqual(["person:banned"]);
  });
  it("tells nobody about a person whose account is gone, except that the number is banned", () => {
    expect(ids("warn", "user", true)).toEqual([]);
    expect(ids("hide_content", "message", true)).toEqual([]);
    expect(ids("suspend", "user", true)).toEqual([]);
    expect(ids("ban", "user", true)).toEqual(["person:banned"]);
  });
  it("covers every action and target without throwing", () => {
    for (const action of REPORT_ACTIONS)
      for (const target of REPORT_TARGETS)
        expect(() => plannedNotices({ action, targetType: target })).not.toThrow();
  });
  it("only ever names known notices", () => {
    const known = new Set<NoticeId>(NOTICE_IDS);
    for (const action of REPORT_ACTIONS)
      for (const target of REPORT_TARGETS)
        for (const n of plannedNotices({ action, targetType: target }))
          expect(known.has(n.notice)).toBe(true);
  });
  it("needs the plan title for the three plan notices only", () => {
    expect(NOTICE_IDS.filter(noticeNeedsPlan).sort()).toEqual(
      ["moderation_message_hidden", "moderation_plan_hidden", "plan_removed"].sort(),
    );
  });
});

describe("actionsForDeletedAccount", () => {
  it("leaves dismiss and ban: suspend needs an account, warn and hide have nobody to reach", () => {
    expect(actionsForDeletedAccount()).toEqual(["dismiss", "ban"]);
  });
});
