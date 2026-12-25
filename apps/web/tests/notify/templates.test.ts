import {
  NOTIFICATION_TYPES as CORE_TYPES,
  notificationHref,
  TYPE_CATEGORY as CORE_CATEGORY,
} from "../../../../packages/core/src/notifications";
import { describe, expect, it } from "vitest";
import en from "../../../../packages/i18n/messages/en.json";
import ur from "../../../../packages/i18n/messages/ur.json";
import { NOTIFY_MESSAGES } from "../../../../supabase/functions/notify/messages.generated.ts";
import {
  NOTIFICATION_TYPES,
  TYPE_CATEGORY,
  type NotificationType,
} from "../../../../supabase/functions/notify/prefs.ts";
import {
  BRAND_NAME,
  cleanUserText,
  normaliseLocale,
  notificationUrl,
  renderNotification,
} from "../../../../supabase/functions/notify/templates.ts";
import { isSnapshotCurrent } from "../../../../supabase/functions/_scripts/sync-messages.mjs";

const PLAN = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const ACTOR = "a1b2c3d4-0000-4000-8000-000000000001";
const FSI = "\u2068";
const PDI = "\u2069";
const payload = {
  plan_id: PLAN,
  plan_title: "Sunday cricket at Jilani Park",
  actor_id: ACTOR,
  actor_name: "Sana K.",
  crew_name: "Saturday walkers",
};
const render = (
  type: NotificationType,
  locale: string,
  p: Record<string, unknown> | null = payload,
) => renderNotification({ id: "n1", type, payload: p, locale });

describe("catalog snapshot", () => {
  it("messages.generated.ts matches packages/i18n (run `pnpm --filter @mahol/web notify:sync` if this fails)", () => {
    expect(isSnapshotCurrent()).toBe(true);
    expect(NOTIFY_MESSAGES.en).toEqual(en.notify);
    expect(NOTIFY_MESSAGES.ur).toEqual(ur.notify);
  });

  it("has a title and body for every type in both languages, and a fallback word for each placeholder", () => {
    for (const locale of ["en", "ur"] as const) {
      for (const type of NOTIFICATION_TYPES) {
        const entry = NOTIFY_MESSAGES[locale][type];
        expect(entry?.title, `${locale}.${type}.title`).toBeTruthy();
        expect(entry?.body, `${locale}.${type}.body`).toBeTruthy();
      }
      expect(Object.keys(NOTIFY_MESSAGES[locale].fallback ?? {}).sort()).toEqual([
        "actor",
        "crew",
        "plan",
      ]);
    }
  });

  it("keeps the brand name out of the catalog, in one place that matches brand.name", () => {
    expect(BRAND_NAME.en).toBe(en.brand.name);
    expect(BRAND_NAME.ur).toBe(ur.brand.name);
  });

  it("uses only {plan}, {actor}, {crew} and {brand} placeholders, the same ones in en and ur", () => {
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const type of NOTIFICATION_TYPES) {
      for (const field of ["title", "body"] as const) {
        const e = NOTIFY_MESSAGES.en[type]?.[field] as string;
        const u = NOTIFY_MESSAGES.ur[type]?.[field] as string;
        expect(placeholders(u), `${type}.${field}`).toEqual(placeholders(e));
        for (const name of placeholders(e))
          expect(["plan", "actor", "crew", "brand"]).toContain(name);
      }
    }
  });
});

describe("renderNotification", () => {
  it("renders every type in English and Urdu without leftover placeholders", () => {
    for (const locale of ["en", "ur"]) {
      for (const type of NOTIFICATION_TYPES) {
        const out = render(type, locale);
        expect(out, `${locale}/${type}`).not.toBeNull();
        expect(out?.title).not.toMatch(/\{\w+\}/);
        expect(out?.body).not.toMatch(/\{\w+\}/);
        expect(out?.lang).toBe(locale);
        expect(out?.url).toMatch(/^\/[a-z]/);
      }
    }
  });

  it("fills in the plan, person and crew names, isolated from the surrounding text", () => {
    const received = render("request_received", "en");
    expect(received?.title).toBe("New request to join");
    expect(received?.body).toBe(
      `${FSI}Sana K.${PDI} asked to join ${FSI}Sunday cricket at Jilani Park${PDI}.`,
    );
    expect(render("crew_invite", "en")?.body).toContain(`${FSI}Saturday walkers${PDI}`);
    expect(render("reminder_2h", "en")?.title).toBe(
      `Starting soon: ${FSI}Sunday cricket at Jilani Park${PDI}`,
    );
  });

  it("writes Urdu in Arabic script and keeps an English plan name inside it", () => {
    const out = render("request_approved", "ur");
    expect(out?.title).toBe("آپ جا رہے ہیں");
    expect(out?.body).toContain("Sunday cricket at Jilani Park");
    expect(out?.body).toMatch(/[\u0600-\u06ff]/);
    expect(out?.lang).toBe("ur");
  });

  it("falls back to English for an unknown locale and to neutral words for missing names", () => {
    expect(render("plan_cancelled", "fr", {})?.body).toBe(`The host cancelled ${FSI}a plan${PDI}.`);
    expect(render("new_follower", "en", null)?.body).toBe(
      `${FSI}Someone${PDI} started following you.`,
    );
    expect(render("plan_cancelled", "ur", {})?.body).toContain("ایک پلان");
    expect(normaliseLocale("ur")).toBe("ur");
    expect(normaliseLocale("anything")).toBe("en");
    expect(normaliseLocale(null)).toBe("en");
  });

  it("returns null for a type the catalog does not know", () => {
    expect(render("brand_new_type" as NotificationType, "en")).toBeNull();
  });

  it("never puts chat message text in a notification, however the payload tries", () => {
    const out = render("chat_message", "en", {
      ...payload,
      body: "my secret address is...",
      text: "private",
    });
    expect(JSON.stringify(out)).not.toMatch(/secret|private/);
  });

  it("keeps long titles within limits", () => {
    const out = render("reminder_2h", "en", { ...payload, plan_title: "x".repeat(500) });
    expect(Array.from(out?.title ?? "").length).toBeLessThanOrEqual(100);
    expect(out?.title).toContain("…");
  });
});

describe("cleanUserText", () => {
  it("strips control and bidi characters, collapses whitespace and trims", () => {
    expect(cleanUserText("  Hello\n\tWorld\u202e  ")).toBe("Hello World");
    expect(cleanUserText("a\u2066b\u2069c\u200fd")).toBe("a b c d");
    expect(cleanUserText("\u0000\u0007")).toBe("");
  });

  it("rejects non-strings and truncates by code point, not by UTF-16 unit", () => {
    expect(cleanUserText(42)).toBe("");
    expect(cleanUserText(undefined)).toBe("");
    const emoji = "😀".repeat(80);
    const out = cleanUserText(emoji, 10);
    expect(Array.from(out)).toHaveLength(10);
    expect(out.endsWith("…")).toBe(true);
  });
});

describe("notificationUrl", () => {
  it("opens the screen that fits each type", () => {
    const url = (type: NotificationType) => notificationUrl(type, payload);
    expect(url("request_received")).toBe(`/plans/${PLAN}/requests`);
    expect(url("request_approved")).toBe(`/p/${PLAN}`);
    expect(url("waitlist_promoted")).toBe(`/p/${PLAN}`);
    expect(url("plan_cancelled")).toBe(`/p/${PLAN}`);
    expect(url("plan_updated")).toBe(`/p/${PLAN}`);
    expect(url("reminder_24h")).toBe(`/p/${PLAN}`);
    expect(url("reminder_2h")).toBe(`/p/${PLAN}`);
    expect(url("confirm_request")).toBe(`/p/${PLAN}`);
    expect(url("chat_message")).toBe(`/p/${PLAN}/chat`);
    expect(url("rate_plan")).toBe(`/plans/${PLAN}/after`);
    expect(url("new_follower")).toBe(`/u/${ACTOR}`);
    expect(url("verification_decided")).toBe("/verify");
    expect(url("crew_invite")).toBe(`/p/${PLAN}`);
    expect(url("report_actioned")).toBe("/notifications");
    expect(url("plan_created_on_behalf")).toBe(`/p/${PLAN}`);
    expect(url("moderation_warning")).toBe("/guidelines");
    expect(url("moderation_message_hidden")).toBe(`/p/${PLAN}/chat`);
    expect(url("moderation_plan_hidden")).toBe("/plans");
    expect(url("plan_removed")).toBe("/plans");
    expect(notificationUrl("moderation_message_hidden", {})).toBe("/notifications");
    expect(notificationUrl("plan_created_on_behalf", null)).toBe("/notifications");
    expect(notificationUrl("plan_created_on_behalf", { plan_id: "../x" })).toBe("/notifications");
  });

  it("sends a crew invite with no plan to the crew page", () => {
    const crew = "9d8c7b6a-1111-4222-8333-444455556666";
    expect(notificationUrl("crew_invite", { crew_id: crew })).toBe(`/crews/${crew}`);
    expect(notificationUrl("crew_invite", { crew_id: "../x" })).toBe("/notifications");
    expect(notificationUrl("crew_invite", null)).toBe("/notifications");
  });

  it("agrees with the in-app list (packages/core) for every type and payload shape", () => {
    const crew = "9d8c7b6a-1111-4222-8333-444455556666";
    const shapes: Array<Record<string, unknown> | null> = [
      payload,
      null,
      {},
      { plan_id: "nope", actor_id: "nope", crew_id: "nope" },
      { crew_id: crew },
      { plan_id: PLAN, crew_id: crew },
      { actor_id: ACTOR },
    ];
    for (const type of NOTIFICATION_TYPES) {
      for (const shape of shapes) {
        expect(notificationHref(type, shape), `${type} ${JSON.stringify(shape)}`).toBe(
          notificationUrl(type, shape),
        );
      }
    }
  });

  it("lists the same types and settings categories as the push function", () => {
    expect([...CORE_TYPES].sort()).toEqual([...NOTIFICATION_TYPES].sort());
    expect(CORE_CATEGORY).toEqual(TYPE_CATEGORY);
  });

  it("falls back to the notifications list when an id is missing or not a uuid", () => {
    expect(notificationUrl("request_approved", null)).toBe("/notifications");
    expect(notificationUrl("request_approved", { plan_id: "../../admin" })).toBe("/notifications");
    expect(notificationUrl("chat_message", { plan_id: 12 })).toBe("/notifications");
    expect(notificationUrl("new_follower", { actor_id: "nope" })).toBe("/notifications");
  });

  it("ignores a url smuggled into the payload", () => {
    expect(
      notificationUrl("request_approved", { plan_id: PLAN, url: "https://evil.example/phish" }),
    ).toBe(`/p/${PLAN}`);
  });

  it("collapses chat to one rolling notification per plan", () => {
    expect(render("chat_message", "en")?.tag).toBe(`chat:${PLAN}`);
    expect(render("request_approved", "en")?.tag).toBe("request_approved:n1");
  });
});
