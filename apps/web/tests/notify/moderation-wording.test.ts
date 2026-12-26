import { describe, expect, it } from "vitest";
import en from "../../../../packages/i18n/messages/en.json";
import ur from "../../../../packages/i18n/messages/ur.json";
import { renderNotification } from "../../../../supabase/functions/notify/templates.ts";
import {
  toNotificationView,
  type NotifyTranslator,
  type ViewText,
} from "../../app/(shell)/notifications/_lib/view";

/**
 * Phase 2.5 section 5A.3: the approved wording of the four moderation notices, in the push
 * notification (the notify function) and in the in-app list, in both languages. The English is
 * the approved text; the Urdu is the approved draft, still waiting for review (ur.review.json).
 * `{plan}` is the plan's title. Nothing here may name who reported, or say that someone did.
 */
const FSI = "\u2068";
const PDI = "\u2069";
const PLAN = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const TITLE = "Sunday cricket";
const isolated = `${FSI}${TITLE}${PDI}`;

const WORDING = {
  moderation_warning: {
    en: [
      "A note from Mahol.",
      "Something you posted or did goes against our community guidelines. Please read them before your next plan.",
    ],
    ur: [
      "ماحول کی طرف سے پیغام۔",
      "آپ کی کوئی پوسٹ یا رویہ ہمارے کمیونٹی اصولوں کے خلاف ہے۔ براہِ کرم اگلے پلان سے پہلے یہ اصول پڑھ لیں۔",
    ],
  },
  moderation_message_hidden: {
    en: [
      "Your message was removed.",
      `A message you sent in ${isolated} went against our community guidelines.`,
    ],
    ur: [
      "آپ کا پیغام ہٹا دیا گیا۔",
      `${isolated} میں آپ کا ایک پیغام ہمارے کمیونٹی اصولوں کے خلاف تھا۔`,
    ],
  },
  moderation_plan_hidden: {
    en: [
      "Your plan was removed.",
      `${isolated} went against our community guidelines, so we took it down.`,
    ],
    ur: [
      "آپ کا پلان ہٹا دیا گیا۔",
      `${isolated} ہمارے کمیونٹی اصولوں کے خلاف تھا، اس لیے ہم نے اسے ہٹا دیا۔`,
    ],
  },
  plan_removed: {
    en: ["Plan cancelled.", `${isolated} is no longer going ahead. Mahol cancelled it.`],
    ur: ["پلان منسوخ۔", `${isolated} اب نہیں ہوگا۔ اسے ماحول نے منسوخ کیا ہے۔`],
  },
} as const;

type ModerationType = keyof typeof WORDING;
const TYPES = Object.keys(WORDING) as ModerationType[];
const LOCALES = ["en", "ur"] as const;

/** A payload as the database writes it, plus the things that must never reach a person. */
const LEAKY = {
  plan_id: PLAN,
  plan_title: TITLE,
  reporter_id: "11111111-1111-4111-8111-111111111111",
  reporter_name: "Rida Reporter",
  moderator_note: "secret moderator note",
  note: "secret moderator note",
  report_id: "22222222-2222-4222-8222-222222222222",
};

function inApp(type: string, locale: "en" | "ur") {
  const catalog = (locale === "en" ? en : ur).notify as Record<string, unknown>;
  const lookup = (key: string): string | undefined =>
    key
      .split(".")
      .reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], catalog) as
      string | undefined;
  const notify = ((key: string, values?: Record<string, string>) =>
    (lookup(key) ?? key).replace(
      /\{(\w+)\}/g,
      (_, name: string) => values?.[name] ?? "",
    )) as NotifyTranslator;
  notify.has = (key) => lookup(key) !== undefined;
  const text: ViewText = {
    notify,
    brand: locale === "en" ? en.brand.name : ur.brand.name,
    unknownTitle: "x",
    unknownBody: "y",
  };
  return toNotificationView(
    { id: "n", type, payload: LEAKY, read_at: null, created_at: "2026-12-26T10:00:00Z" },
    text,
    "now",
  );
}

describe("moderation notice wording (5A.3)", () => {
  it.each(TYPES.flatMap((type) => LOCALES.map((locale) => [type, locale] as const)))(
    "%s in %s: push notification",
    (type, locale) => {
      const rendered = renderNotification({ id: "n1", type, payload: LEAKY, locale });
      expect([rendered?.title, rendered?.body]).toEqual([...WORDING[type][locale]]);
    },
  );

  it.each(TYPES.flatMap((type) => LOCALES.map((locale) => [type, locale] as const)))(
    "%s in %s: in-app list says the same words",
    (type, locale) => {
      const view = inApp(type, locale);
      expect([view.title, view.body]).toEqual([...WORDING[type][locale]]);
    },
  );

  it.each(TYPES.flatMap((type) => LOCALES.map((locale) => [type, locale] as const)))(
    "%s in %s: nothing about who reported or what the moderator wrote",
    (type, locale) => {
      const rendered = renderNotification({ id: "n1", type, payload: LEAKY, locale });
      const everything = JSON.stringify([rendered, inApp(type, locale)]);
      for (const secret of [
        LEAKY.reporter_id,
        LEAKY.reporter_name,
        LEAKY.moderator_note,
        LEAKY.report_id,
      ]) {
        expect(everything).not.toContain(secret);
      }
      // No catalog text says that someone reported (the words are the approved ones, which don't).
      expect(everything.toLowerCase()).not.toMatch(/report|complain|flagged/);
    },
  );

  it("members of a plan a moderator removed are told Mahol cancelled it, never that the host did", () => {
    for (const locale of LOCALES) {
      const members = renderNotification({
        id: "n1",
        type: "plan_removed",
        payload: LEAKY,
        locale,
      });
      expect(members?.body.toLowerCase()).not.toContain("host");
      expect(members?.body).not.toContain("میزبان");
      // The host's own cancellation keeps its own type and wording.
      const hostCancelled = renderNotification({
        id: "n2",
        type: "plan_cancelled",
        payload: LEAKY,
        locale,
      });
      expect(hostCancelled?.body).not.toBe(members?.body);
    }
    expect(en.notify.plan_cancelled.body.toLowerCase()).toContain("host");
  });

  it("opens the right place: the guidelines, the chat, or the plans list", () => {
    expect(inApp("moderation_warning", "en").href).toBe("/guidelines");
    expect(inApp("moderation_message_hidden", "en").href).toBe(`/p/${PLAN}/chat`);
    expect(inApp("moderation_plan_hidden", "en").href).toBe("/plans");
    expect(inApp("plan_removed", "en").href).toBe("/plans");
  });

  it("content whose plan is gone: the title from the kept copy, and no link to a missing page", () => {
    const payload = { plan_title: TITLE };
    for (const locale of LOCALES) {
      for (const type of ["moderation_message_hidden", "moderation_plan_hidden"] as const) {
        const rendered = renderNotification({ id: "n1", type, payload, locale });
        expect([rendered?.title, rendered?.body]).toEqual([...WORDING[type][locale]]);
        expect(rendered?.url).toMatch(
          type === "moderation_plan_hidden" ? /\/plans$/ : /\/notifications$/,
        );
        // Even without a title it is a whole sentence.
        const untitled = renderNotification({ id: "n1", type, payload: {}, locale });
        expect(untitled?.body).not.toMatch(/[{}]|undefined|null/);
        expect(untitled?.body).not.toContain(TITLE);
      }
    }
  });

  it("uses the Urdu brand in Urdu and the English brand in English", () => {
    expect(
      renderNotification({ id: "n", type: "moderation_warning", payload: {}, locale: "ur" })?.title,
    ).toContain("ماحول");
    expect(
      renderNotification({ id: "n", type: "moderation_warning", payload: {}, locale: "en" })?.title,
    ).toContain("Mahol");
  });
});
