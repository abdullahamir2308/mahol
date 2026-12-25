import { describe, expect, it } from "vitest";
import {
  DEFAULT_NOTIFICATION_PREFS,
  decodeNotificationCursor,
  encodeNotificationCursor,
  isNotificationType,
  loadMoreInputSchema,
  markReadInputSchema,
  normalizePrefs,
  notificationHref,
  notificationPrefsSchema,
  NOTIFICATION_TYPES,
  TYPE_CATEGORY,
  unreadBadgeCount,
} from "./notifications";

const PLAN = "11111111-1111-4111-8111-111111111111";
const ACTOR = "22222222-2222-4222-8222-222222222222";
const CREW = "33333333-3333-4333-8333-333333333333";

describe("notification types", () => {
  it("knows the 20 types and rejects others", () => {
    expect(NOTIFICATION_TYPES).toHaveLength(20);
    for (const type of [
      "moderation_warning",
      "moderation_message_hidden",
      "moderation_plan_hidden",
      "plan_removed",
    ])
      expect(isNotificationType(type)).toBe(true);
    expect(isNotificationType("rate_plan")).toBe(true);
    expect(isNotificationType("nope")).toBe(false);
    expect(isNotificationType(5)).toBe(false);
  });
  it("gives every type a category or marks it always on", () => {
    expect(Object.keys(TYPE_CATEGORY).sort()).toEqual([...NOTIFICATION_TYPES].sort());
    expect(TYPE_CATEGORY.plan_cancelled).toBeNull();
    expect(TYPE_CATEGORY.verification_decided).toBeNull();
    expect(TYPE_CATEGORY.confirm_request).toBe("reminders");
    expect(TYPE_CATEGORY.chat_message).toBe("chat");
  });
  it("never lets people switch off a moderation notice", () => {
    for (const type of [
      "moderation_warning",
      "moderation_message_hidden",
      "moderation_plan_hidden",
      "plan_removed",
    ] as const)
      expect(TYPE_CATEGORY[type], type).toBeNull();
  });
});

describe("preferences", () => {
  it("treats a missing key as on", () => {
    expect(normalizePrefs({})).toEqual(DEFAULT_NOTIFICATION_PREFS);
    expect(normalizePrefs(null)).toEqual(DEFAULT_NOTIFICATION_PREFS);
    expect(normalizePrefs("junk")).toEqual(DEFAULT_NOTIFICATION_PREFS);
  });
  it("turns a category off only for an explicit false", () => {
    expect(normalizePrefs({ chat: false, reminders: null, requests: 0, social: true })).toEqual({
      chat: false,
      reminders: true,
      requests: true,
      social: true,
    });
  });
  it("validates what the settings page saves", () => {
    const all = { chat: true, reminders: false, requests: true, social: false };
    expect(notificationPrefsSchema.parse(all)).toEqual(all);
    expect(notificationPrefsSchema.safeParse({ chat: true }).success).toBe(false);
    expect(notificationPrefsSchema.safeParse({ ...all, extra: true }).success).toBe(false);
    expect(notificationPrefsSchema.safeParse({ ...all, chat: "yes" }).success).toBe(false);
  });
});

describe("markReadInputSchema", () => {
  it("takes 1 to 100 uuids", () => {
    expect(markReadInputSchema.safeParse({ ids: [PLAN] }).success).toBe(true);
    expect(markReadInputSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(markReadInputSchema.safeParse({ ids: ["x"] }).success).toBe(false);
    const many = Array.from(
      { length: 101 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    expect(markReadInputSchema.safeParse({ ids: many }).success).toBe(false);
  });
});

describe("cursor", () => {
  const cursor = { createdAt: "2026-12-20T10:15:30.123456+00:00", id: PLAN };
  it("round-trips", () => {
    expect(decodeNotificationCursor(encodeNotificationCursor(cursor))).toEqual(cursor);
    expect(
      decodeNotificationCursor(
        encodeNotificationCursor({ createdAt: "2026-12-20T10:15:30Z", id: PLAN }),
      ),
    ).toEqual({ createdAt: "2026-12-20T10:15:30Z", id: PLAN });
  });
  it("rejects anything that is not one of ours", () => {
    for (const value of [
      null,
      undefined,
      "",
      "garbage",
      `2026-12-20T10:15:30Z|nope`,
      `not a date|${PLAN}`,
      `2026-12-20T10:15:30Z|${PLAN}|extra`,
      `2026-12-20|${PLAN}`,
      `2026-12-20T10:15:30Z),id.eq.${PLAN}|${PLAN}`,
      "x".repeat(200),
      42,
    ]) {
      expect(decodeNotificationCursor(value)).toBeNull();
    }
  });
  it("limits what the load-more action accepts", () => {
    expect(loadMoreInputSchema.safeParse({ cursor: "a" }).success).toBe(true);
    expect(loadMoreInputSchema.safeParse({ cursor: "x".repeat(101) }).success).toBe(false);
  });
});

describe("notificationHref", () => {
  const payload = { plan_id: PLAN, actor_id: ACTOR, crew_id: CREW };
  it("sends each type where the person acts on it", () => {
    expect(notificationHref("request_received", payload)).toBe(`/plans/${PLAN}/requests`);
    expect(notificationHref("rate_plan", payload)).toBe(`/plans/${PLAN}/after`);
    expect(notificationHref("chat_message", payload)).toBe(`/p/${PLAN}/chat`);
    expect(notificationHref("new_follower", payload)).toBe(`/u/${ACTOR}`);
    expect(notificationHref("verification_decided", payload)).toBe("/verify");
    expect(notificationHref("report_actioned", payload)).toBe("/notifications");
    expect(notificationHref("plan_created_on_behalf", payload)).toBe(`/p/${PLAN}`);
    expect(notificationHref("plan_created_on_behalf", {})).toBe("/notifications");
  });
  it("opens the plan page for reminders, the confirm request and plan changes", () => {
    for (const type of [
      "confirm_request",
      "reminder_24h",
      "reminder_2h",
      "request_approved",
      "request_declined",
      "waitlist_promoted",
      "plan_cancelled",
      "plan_updated",
    ]) {
      expect(notificationHref(type, payload)).toBe(`/p/${PLAN}`);
    }
  });
  it("sends a warning to the guidelines, a hidden message to its chat, a removed plan to My plans", () => {
    expect(notificationHref("moderation_warning", {})).toBe("/guidelines");
    expect(notificationHref("moderation_message_hidden", payload)).toBe(`/p/${PLAN}/chat`);
    expect(notificationHref("moderation_message_hidden", {})).toBe("/notifications");
    // The plan page of a hidden plan only says "not found": nobody is sent there.
    expect(notificationHref("moderation_plan_hidden", payload)).toBe("/plans");
    expect(notificationHref("plan_removed", payload)).toBe("/plans");
  });
  it("opens the plan of a crew invite, or the crew when no plan is named", () => {
    expect(notificationHref("crew_invite", payload)).toBe(`/p/${PLAN}`);
    expect(notificationHref("crew_invite", { crew_id: CREW })).toBe(`/crews/${CREW}`);
    expect(notificationHref("crew_invite", {})).toBe("/notifications");
  });
  it("falls back to the list when an id is missing or malformed", () => {
    expect(notificationHref("request_approved", null)).toBe("/notifications");
    expect(notificationHref("request_approved", { plan_id: "../../admin" })).toBe("/notifications");
    expect(notificationHref("chat_message", { plan_id: 12 })).toBe("/notifications");
    expect(notificationHref("new_follower", { actor_id: "nope" })).toBe("/notifications");
    expect(notificationHref("something_new", { plan_id: PLAN })).toBe(`/p/${PLAN}`);
  });
  it("never lets a payload choose an address", () => {
    expect(
      notificationHref("request_approved", { plan_id: PLAN, url: "https://evil.example/phish" }),
    ).toBe(`/p/${PLAN}`);
  });
  it("lowercases ids so links match their routes", () => {
    expect(notificationHref("rate_plan", { plan_id: PLAN.toUpperCase() })).toBe(
      `/plans/${PLAN}/after`,
    );
  });
});

describe("unreadBadgeCount", () => {
  it("hides zero and caps at two digits", () => {
    expect(unreadBadgeCount(0)).toBe(0);
    expect(unreadBadgeCount(-4)).toBe(0);
    expect(unreadBadgeCount(Number.NaN)).toBe(0);
    expect(unreadBadgeCount(3)).toBe(3);
    expect(unreadBadgeCount(250)).toBe(99);
  });
});
