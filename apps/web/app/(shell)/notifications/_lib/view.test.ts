import { describe, expect, it } from "vitest";
import { isolateUserText, toNotificationView, type NotifyTranslator, type ViewText } from "./view";

const PLAN = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const ACTOR = "a1b2c3d4-0000-4000-8000-000000000001";
const FSI = "\u2068";
const PDI = "\u2069";

const CATALOG: Record<string, string> = {
  "request_approved.title": "You're in",
  "request_approved.body": "{actor} approved you for {plan}",
  "crew_invite.title": "Crew invitation",
  "crew_invite.body": "{actor} invited you to join {crew}.",
  "fallback.plan": "a plan",
  "fallback.actor": "Someone",
  "fallback.crew": "a crew",
};

const notify = ((key: string, values?: Record<string, string>) =>
  (CATALOG[key] ?? key).replace(
    /\{(\w+)\}/g,
    (_, name: string) => values?.[name] ?? "",
  )) as NotifyTranslator;
notify.has = (key: string) => key in CATALOG;

const text: ViewText = {
  notify,
  brand: "Mahol",
  unknownTitle: "New activity",
  unknownBody: "Open to see what's new.",
};

const row = (overrides: Partial<Parameters<typeof toNotificationView>[0]> = {}) => ({
  id: "n1",
  type: "request_approved",
  payload: { plan_id: PLAN, plan_title: "Sunday cricket", actor_name: "Sana K." },
  read_at: null as string | null,
  created_at: "2026-12-20T10:00:00.000Z",
  ...overrides,
});

describe("isolateUserText", () => {
  it("wraps a name in first-strong isolates so Urdu cannot reorder an English sentence", () => {
    expect(isolateUserText("سنا ک.")).toBe(`${FSI}سنا ک.${PDI}`);
    expect(isolateUserText("Sana K.")).toBe(`${FSI}Sana K.${PDI}`);
  });

  it("turns control and bidi-control characters into spaces and collapses whitespace", () => {
    expect(isolateUserText("a\u202eb\u0000c\n\n d")).toBe(`${FSI}a b c d${PDI}`);
    expect(isolateUserText("  \u200b ")).toBe("");
  });

  it("caps the length by code point, not by UTF-16 unit", () => {
    const out = isolateUserText("😀".repeat(100), 10);
    expect(Array.from(out.slice(1, -1))).toHaveLength(10);
    expect(out.slice(1, -1).endsWith("…")).toBe(true);
  });

  it("returns nothing for anything that is not text", () => {
    expect(isolateUserText(42)).toBe("");
    expect(isolateUserText(null)).toBe("");
    expect(isolateUserText(undefined)).toBe("");
  });
});

describe("toNotificationView", () => {
  it("words a known type from the notify catalog, with the names isolated", () => {
    const view = toNotificationView(row(), text, "2 hours ago");
    expect(view).toEqual({
      id: "n1",
      type: "request_approved",
      title: "You're in",
      body: `${FSI}Sana K.${PDI} approved you for ${FSI}Sunday cricket${PDI}`,
      href: `/p/${PLAN}`,
      unread: true,
      createdAt: "2026-12-20T10:00:00.000Z",
      timeLabel: "2 hours ago",
    });
  });

  it("marks a read notification as read", () => {
    expect(toNotificationView(row({ read_at: "2026-12-20T11:00:00Z" }), text, "now").unread).toBe(
      false,
    );
  });

  it("falls back to neutral words when the payload has no names", () => {
    const view = toNotificationView(row({ payload: {} }), text, "now");
    expect(view.body).toBe("Someone approved you for a plan");
    expect(view.href).toBe("/notifications");
  });

  it("shows a neutral line that opens the list for a type this build does not know", () => {
    const view = toNotificationView(
      row({ type: "something_new", payload: { plan_id: PLAN } }),
      text,
      "now",
    );
    expect(view.title).toBe("New activity");
    expect(view.body).toBe("Open to see what's new.");
    expect(view.href).toBe(`/p/${PLAN}`);
  });

  it("never trusts a url in the payload", () => {
    const view = toNotificationView(
      row({ payload: { plan_id: PLAN, url: "https://evil.example", actor_id: ACTOR } }),
      text,
      "now",
    );
    expect(view.href).toBe(`/p/${PLAN}`);
  });

  it("opens the plan for a crew invitation that came with one, else the crew", () => {
    const crew = "9d8c7b6a-1111-4222-8333-444455556666";
    expect(
      toNotificationView(
        row({ type: "crew_invite", payload: { plan_id: PLAN, crew_id: crew } }),
        text,
        "now",
      ).href,
    ).toBe(`/p/${PLAN}`);
    expect(
      toNotificationView(row({ type: "crew_invite", payload: { crew_id: crew } }), text, "now")
        .href,
    ).toBe(`/crews/${crew}`);
  });
});
