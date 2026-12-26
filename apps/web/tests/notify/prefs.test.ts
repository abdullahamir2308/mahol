import { describe, expect, it } from "vitest";
import {
  checkPreferences,
  isNotificationType,
  NOTIFICATION_TYPES,
  QUIET_HOURS_EXEMPT,
  TYPE_CATEGORY,
} from "../../../../supabase/functions/notify/prefs.ts";

describe("notification types", () => {
  it("are the 16 types of the Wave 1 contract and the 4 moderation notices of Phase 2.5", () => {
    expect([...NOTIFICATION_TYPES].sort()).toEqual(
      [
        "request_received",
        "request_approved",
        "request_declined",
        "waitlist_promoted",
        "plan_cancelled",
        "plan_updated",
        "chat_message",
        "reminder_24h",
        "reminder_2h",
        "confirm_request",
        "rate_plan",
        "crew_invite",
        "new_follower",
        "verification_decided",
        "report_actioned",
        "plan_created_on_behalf",
        "moderation_warning",
        "moderation_message_hidden",
        "moderation_plan_hidden",
        "plan_removed",
      ].sort(),
    );
    expect(isNotificationType("chat_message")).toBe(true);
    expect(isNotificationType("something_new")).toBe(false);
  });

  it("each map to a preference switch the contract defines, or are always on", () => {
    const allowed = new Set(["chat", "reminders", "requests", "social", null]);
    for (const type of NOTIFICATION_TYPES)
      expect(allowed.has(TYPE_CATEGORY[type]), type).toBe(true);
  });

  it("always delivers a moderation notice: people can't switch it off", () => {
    for (const type of [
      "moderation_warning",
      "moderation_message_hidden",
      "moderation_plan_hidden",
      "plan_removed",
    ] as const) {
      expect(TYPE_CATEGORY[type], type).toBeNull();
      expect(
        checkPreferences(type, { chat: false, reminders: false, requests: false, social: false }),
      ).toEqual({ allowed: true });
    }
  });

  it("exempts exactly reminder_2h and confirm_request from quiet hours", () => {
    expect([...QUIET_HOURS_EXEMPT].sort()).toEqual(["confirm_request", "reminder_2h"]);
  });
});

describe("checkPreferences", () => {
  it("treats a missing key, a missing object and junk as on", () => {
    expect(checkPreferences("chat_message", null)).toEqual({ allowed: true });
    expect(checkPreferences("chat_message", {})).toEqual({ allowed: true });
    expect(checkPreferences("chat_message", { chat: true })).toEqual({ allowed: true });
    expect(checkPreferences("chat_message", { chat: "false" })).toEqual({ allowed: true });
    expect(checkPreferences("chat_message", { chat: null })).toEqual({ allowed: true });
  });

  it("turns a category off only for exactly false, and only that category", () => {
    const prefs = { chat: false, social: true };
    expect(checkPreferences("chat_message", prefs)).toEqual({ allowed: false, category: "chat" });
    expect(checkPreferences("new_follower", prefs)).toEqual({ allowed: true });
    expect(checkPreferences("reminder_24h", prefs)).toEqual({ allowed: true });
  });

  it("switches each group of types with its own key", () => {
    const off = (category: string) => ({ [category]: false });
    expect(checkPreferences("request_received", off("requests")).allowed).toBe(false);
    expect(checkPreferences("waitlist_promoted", off("requests")).allowed).toBe(false);
    expect(checkPreferences("reminder_2h", off("reminders")).allowed).toBe(false);
    expect(checkPreferences("confirm_request", off("reminders")).allowed).toBe(false);
    expect(checkPreferences("rate_plan", off("reminders")).allowed).toBe(false);
    expect(checkPreferences("crew_invite", off("social")).allowed).toBe(false);
  });

  it("never lets a person mute plan changes, verification or moderation outcomes", () => {
    const everythingOff = { chat: false, reminders: false, requests: false, social: false };
    for (const type of [
      "plan_cancelled",
      "plan_updated",
      "verification_decided",
      "report_actioned",
      "plan_created_on_behalf",
    ] as const) {
      expect(checkPreferences(type, everythingOff), type).toEqual({ allowed: true });
    }
  });
});
