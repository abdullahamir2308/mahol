import en from "@mahol/i18n/messages/en.json";
import ur from "@mahol/i18n/messages/ur.json";
import { REPORT_ACTIONS, type ReportAction, type ReportTargetType } from "@mahol/core";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ContactInfo } from "@/app/(auth)/account-status/_lib/contact";
import { NoticePreview } from "./notice-preview";

const CONTACT: ContactInfo = { address: null, placeholder: "[contact address to be added]" };
const WITH_ADDRESS = { address: "help@example.test", placeholder: CONTACT.placeholder };

function render(
  locale: "en" | "ur",
  props: {
    action: ReportAction;
    targetType?: ReportTargetType;
    accountDeleted?: boolean;
    planTitle?: string | null;
    personName?: string | null;
    contact?: ContactInfo;
    linkedBan?: boolean | null;
  },
) {
  const messages = locale === "en" ? en : ur;
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <NoticePreview
        action={props.action}
        targetType={props.targetType ?? "user"}
        accountDeleted={props.accountDeleted ?? false}
        planTitle={props.planTitle ?? null}
        personName={props.personName ?? null}
        contact={props.contact ?? CONTACT}
        linkedBan={props.linkedBan ?? null}
      />
    </NextIntlClientProvider>,
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const notices = (html: string) =>
  [...html.matchAll(/data-notice="([a-z_]+)" data-audience="([a-z]+)"/g)].map((m) => [m[1], m[2]]);

describe("NoticePreview: what the person will be told, before the moderator confirms", () => {
  it("dismiss tells no one anything", () => {
    for (const locale of ["en", "ur"] as const) {
      const html = render(locale, { action: "dismiss" });
      expect(notices(html)).toEqual([]);
      expect(html).toContain((locale === "en" ? en : ur).admin.notice.none);
    }
  });

  it("warn shows the approved warning, in the viewer's language", () => {
    const html = text(render("en", { action: "warn" }));
    expect(html).toContain("A note from Mahol.");
    expect(html).toContain(
      "Something you posted or did goes against our community guidelines. Please read them before your next plan.",
    );
    const urdu = text(render("ur", { action: "warn" }));
    expect(urdu).toContain("ماحول کی طرف سے پیغام۔");
    expect(urdu).toContain("آپ کی کوئی پوسٹ یا رویہ ہمارے کمیونٹی اصولوں کے خلاف ہے۔");
  });

  it("hiding a message tells its sender, with the plan's title", () => {
    const html = render("en", {
      action: "hide_content",
      targetType: "message",
      planTitle: "Cricket",
    });
    expect(notices(html)).toEqual([["moderation_message_hidden", "person"]]);
    expect(text(html)).toContain("Your message was removed.");
    expect(text(html)).toContain("A message you sent in");
    expect(text(html)).toContain("Cricket");
    expect(text(html)).toContain("went against our community guidelines.");
  });

  it("hiding a plan tells the host AND the members, and members are never told 'the host cancelled'", () => {
    for (const locale of ["en", "ur"] as const) {
      const html = render(locale, {
        action: "hide_content",
        targetType: "plan",
        planTitle: "Sunday cricket",
      });
      expect(notices(html)).toEqual([
        ["moderation_plan_hidden", "person"],
        ["plan_removed", "members"],
      ]);
      expect(text(html)).toContain("Sunday cricket");
      expect(html.toLowerCase()).not.toContain("host cancelled");
    }
    const en_ = text(render("en", { action: "hide_content", targetType: "plan", planTitle: "X" }));
    expect(en_).toContain("Plan cancelled.");
    expect(en_).toContain("is no longer going ahead. Mahol cancelled it.");
    expect(
      text(render("ur", { action: "hide_content", targetType: "plan", planTitle: "X" })),
    ).toContain("پلان منسوخ۔");
  });

  it("suspend and ban show the account-status screen text the person reads after signing in", () => {
    const suspended = render("en", { action: "suspend" });
    expect(notices(suspended)).toEqual([["suspended", "person"]]);
    expect(text(suspended)).toContain("Your account is paused.");
    expect(text(suspended)).toContain("Shown when they next sign in.");
    const banned = render("en", { action: "ban" });
    expect(notices(banned)).toEqual([["banned", "person"]]);
    expect(text(banned)).toContain("Your account is closed.");
    expect(text(banned)).toContain(en.admin.notice.numberBlocked);
    expect(text(render("ur", { action: "ban" }))).toContain("آپ کا اکاؤنٹ بند کر دیا گیا ہے۔");
  });

  it("never invents an address: a marked placeholder until one exists, then the real one", () => {
    expect(render("en", { action: "ban" })).toContain('data-testid="contact-placeholder"');
    expect(text(render("en", { action: "ban" }))).toContain(CONTACT.placeholder);
    const real = render("en", { action: "ban", contact: WITH_ADDRESS });
    expect(real).toContain("mailto:help@example.test");
    expect(real).not.toContain("contact-placeholder");
  });

  it("a deleted account has no one to tell; a ban says the number is blocked and what happens to a linked account", () => {
    const warn = render("en", { action: "dismiss", accountDeleted: true });
    expect(notices(warn)).toEqual([]);
    expect(text(warn)).toContain(en.admin.notice.accountGone);

    const on = render("en", { action: "ban", accountDeleted: true, linkedBan: true });
    expect(notices(on)).toEqual([]);
    expect(text(on)).toContain(en.admin.notice.numberBlocked);
    expect(text(on)).toContain(en.admin.notice.linkedOn);
    expect(text(render("en", { action: "ban", accountDeleted: true, linkedBan: false }))).toContain(
      en.admin.notice.linkedOff,
    );
    // A moderator can't read the setting: the sentence says "unless an admin has switched this off".
    expect(text(render("en", { action: "ban", accountDeleted: true, linkedBan: null }))).toContain(
      en.admin.notice.linkedMaybe,
    );
    expect(text(render("ur", { action: "ban", accountDeleted: true, linkedBan: true }))).toContain(
      ur.admin.notice.linkedOn,
    );
  });

  it("names the person with isolated text, and falls back to a neutral heading", () => {
    expect(text(render("en", { action: "warn", personName: "Sana K." }))).toContain(
      "What \u2068Sana K.\u2069 will be told",
    );
    expect(text(render("en", { action: "warn" }))).toContain("What the person will be told");
  });

  it("an untitled plan falls back to a neutral word instead of a blank", () => {
    expect(
      text(render("en", { action: "hide_content", targetType: "plan", planTitle: null })),
    ).toContain("a plan");
  });

  it("never mentions a reporter, a report or the moderator's note, whatever the action", () => {
    for (const locale of ["en", "ur"] as const) {
      for (const action of REPORT_ACTIONS) {
        for (const targetType of ["user", "plan", "message"] as const) {
          const html = render(locale, { action, targetType, planTitle: "Hike" });
          const flat = text(html).toLowerCase();
          // The English words; the Urdu texts are pinned by the catalog wording test.
          for (const word of ["reporter", "reported", "report ", "complain", "note:"]) {
            expect(flat, `${locale}/${action}/${targetType}`).not.toContain(word);
          }
        }
      }
    }
  });
});
