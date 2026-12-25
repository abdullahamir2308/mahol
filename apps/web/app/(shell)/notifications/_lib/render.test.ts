import { describe, expect, it, vi } from "vitest";

const CATALOG: Record<string, Record<string, string>> = {
  notify: {
    "plan_updated.title": "Plan updated",
    "plan_updated.body": "{actor} changed {plan}",
    "fallback.plan": "a plan",
    "fallback.actor": "Someone",
    "fallback.crew": "a crew",
  },
  brand: { name: "Mahol" },
  "notifications.list": { unknownTitle: "New activity", unknownBody: "Open to see what's new." },
};

vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: string) => {
    const messages = CATALOG[namespace] ?? {};
    const t = (key: string, values?: Record<string, string>) =>
      (messages[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => values?.[name] ?? "");
    t.has = (key: string) => key in messages;
    return t;
  },
  getFormatter: async () => ({
    relativeTime: (date: Date, now: Date) =>
      `${Math.round((now.getTime() - date.getTime()) / 60_000)} min ago`,
  }),
}));

const { renderNotificationViews } = await import("./render");

describe("renderNotificationViews", () => {
  it("words each row from the notify catalog and labels its age relative to now", async () => {
    const views = await renderNotificationViews(
      [
        {
          id: "a",
          type: "plan_updated",
          payload: { plan_title: "Cricket", actor_name: "Sana K." },
          read_at: null,
          created_at: "2026-12-20T11:30:00.000Z",
        },
        {
          id: "b",
          type: "from_the_future",
          payload: {},
          read_at: "2026-12-20T11:40:00Z",
          created_at: "2026-12-20T11:00:00.000Z",
        },
      ],
      new Date("2026-12-20T12:00:00.000Z"),
    );
    expect(views.map((v) => [v.id, v.title, v.timeLabel, v.unread])).toEqual([
      ["a", "Plan updated", "30 min ago", true],
      ["b", "New activity", "60 min ago", false],
    ]);
    expect(views[0]!.body).toContain("Sana K.");
    expect(views[0]!.body).toContain("Cricket");
  });

  it("returns nothing for no rows", async () => {
    expect(await renderNotificationViews([])).toEqual([]);
  });
});
