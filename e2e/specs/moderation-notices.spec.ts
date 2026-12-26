import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../fixtures/axe";
import { hydrated } from "./_w15/hydration";
import { signInFreshWithApi } from "../fixtures/auth";
import { adminClient, REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";
import { deleteReports, insertReport } from "./admin.support";
import { seedPlan, unique } from "./after.support";
import {
  chooseAction,
  chooseCard,
  createMember,
  notificationsOf,
  openActionDialog,
  openAs,
  pathOf,
  removeMembers,
  saveDecision,
  type Member,
} from "./g4.support";

/**
 * Phase 2.5, G4: what a moderator's decision tells people (docs/phases/phase-2.5.md 5A.3), in English
 * and in Urdu, driven through the real admin console. Warn, hide a message, hide a plan, suspend and
 * ban each show the right text to the right person; before confirming, the moderator sees what the
 * person will be told; members of a plan Mahol took down are never told "the host cancelled"; and no
 * notice or API answer reveals who reported or what the moderator wrote.
 */
test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);

const baseURL = () => test.info().project.use.baseURL!;
const SECRET_NOTE = "moderator-private-note-7391";
const SECRET_DETAILS = "reporter-private-details-5528";

/** The approved wording (5A.3): [title, body start]. Plan titles are checked separately. */
const TEXT = {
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
    en: ["Your message was removed.", "went against our community guidelines."],
    ur: ["آپ کا پیغام ہٹا دیا گیا۔", "میں آپ کا ایک پیغام ہمارے کمیونٹی اصولوں کے خلاف تھا۔"],
  },
  moderation_plan_hidden: {
    en: ["Your plan was removed.", "went against our community guidelines, so we took it down."],
    ur: ["آپ کا پلان ہٹا دیا گیا۔", "ہمارے کمیونٹی اصولوں کے خلاف تھا، اس لیے ہم نے اسے ہٹا دیا۔"],
  },
  plan_removed: {
    en: ["Plan cancelled.", "is no longer going ahead. Mahol cancelled it."],
    ur: ["پلان منسوخ۔", "اب نہیں ہوگا۔ اسے ماحول نے منسوخ کیا ہے۔"],
  },
} as const;
type NoticeType = keyof typeof TEXT;

const people: Member[] = [];
const planIds: string[] = [];
const reportIds: string[] = [];

test.afterEach(async () => {
  await deleteReports(...reportIds.splice(0));
  if (planIds.length) await adminClient().from("plans").delete().in("id", planIds.splice(0));
  await removeMembers(...people.splice(0));
});

async function member(options: Parameters<typeof createMember>[0] = {}): Promise<Member> {
  const person = await createMember({ terms: "current", ...options });
  people.push(person);
  return person;
}

/** What a person reads in the app: the notification list, as that person, in `locale`. */
async function readNotifications(
  page: Page,
  person: Member,
  locale: "en" | "ur",
): Promise<{ items: string[]; html: string }> {
  const context = page.context();
  await context.clearCookies();
  await openAs(context, person, { baseURL: baseURL(), locale, acceptTerms: true });
  await page.goto("/notifications");
  expect(pathOf(page)).toBe("/notifications");
  await expect(page.locator("html")).toHaveAttribute("dir", locale === "ur" ? "rtl" : "ltr");
  await page.getByTestId("notification").first().waitFor();
  const items = await page.getByTestId("notification").allInnerTexts();
  return { items: items.map((t) => t.replace(/\s+/g, " ").trim()), html: await page.content() };
}

function expectNotice(items: string[], type: NoticeType, locale: "en" | "ur", extra?: string) {
  const [title, body] = TEXT[type][locale];
  const hit = items.find((text) => text.includes(title));
  expect(hit, `${type} (${locale}) in ${JSON.stringify(items)}`).toBeTruthy();
  expect(hit).toContain(body);
  if (extra) expect(hit).toContain(extra);
}

/** The offender never learns who reported or what the moderator wrote. */
async function expectNoLeak(page: Page, person: Member, reporter: Member, html: string) {
  for (const secret of [SECRET_NOTE, SECRET_DETAILS, reporter.firstName, reporter.id]) {
    expect(html, `page mentions ${secret}`).not.toContain(secret);
  }
  for (const [, payload] of await notificationsOf(person.id)) {
    const text = JSON.stringify(payload);
    for (const secret of [SECRET_NOTE, SECRET_DETAILS, reporter.id, "reporter", "note"]) {
      expect(text, `payload mentions ${secret}`).not.toContain(secret);
    }
  }
  // The person can't read reports through the API either.
  const reports = await person.client.from("reports").select("id");
  expect(reports.data ?? []).toEqual([]);
}

async function staff(page: Page) {
  const moderator = await member({ firstName: "Mona", role: "moderator", gender: "male" });
  await signInFreshWithApi(page.context(), moderator);
  return moderator;
}

test.describe("each decision tells the right person the right thing", () => {
  test("warn: the person gets the approved note, in English and in Urdu", async ({ page }) => {
    const offender = await member({ firstName: "Omar", gender: "male" });
    const reporter = await member({ firstName: "Ruqayya" });
    reportIds.push(
      await insertReport({
        reporterId: reporter.id,
        targetType: "user",
        targetId: offender.id,
        details: SECRET_DETAILS,
      }),
    );
    await staff(page);
    const { dialog } = await openActionDialog(page, reportIds[0]!);
    const preview = await chooseAction(dialog, "warn");
    // Before confirming, the moderator reads what the person will be told.
    await expect(preview.getByTestId("notice-preview-item")).toHaveCount(1);
    await expect(preview.locator('[data-notice="moderation_warning"]')).toContainText(
      TEXT.moderation_warning.en[0],
    );
    await expect(preview).toContainText(TEXT.moderation_warning.en[1]);
    // ... and never anything about who reported or what the moderator types.
    await expect(preview).not.toContainText(reporter.firstName);
    await saveDecision(page, dialog, SECRET_NOTE);

    for (const locale of ["en", "ur"] as const) {
      const { items, html } = await readNotifications(page, offender, locale);
      expectNotice(items, "moderation_warning", locale);
      await expectNoLeak(page, offender, reporter, html);
    }
    // One notice, and it carries no payload at all.
    const rows = await notificationsOf(offender.id);
    expect(rows.filter(([type]) => type === "moderation_warning")).toEqual([
      ["moderation_warning", {}],
    ]);
  });

  test("hide a message: only its sender is told, with the plan's title", async ({ page }) => {
    const host = await member({ firstName: "Hana" });
    const sender = await member({ firstName: "Sami", gender: "male" });
    const bystander = await member({ firstName: "Bilal", gender: "male" });
    const reporter = await member({ firstName: "Rabia" });
    const plan = await seedPlan({
      hostId: host.id,
      title: unique("E2E chat plan"),
      startsInHours: 72,
      members: [{ userId: sender.id }, { userId: bystander.id }, { userId: reporter.id }],
    });
    planIds.push(plan.id);
    const sent = await adminClient()
      .from("messages")
      .insert({ plan_id: plan.id, sender_id: sender.id, kind: "user", body: "something rude" })
      .select("id")
      .single();
    if (sent.error) throw sent.error;
    reportIds.push(
      await insertReport({
        reporterId: reporter.id,
        targetType: "message",
        targetId: sent.data.id,
        details: SECRET_DETAILS,
      }),
    );

    await staff(page);
    const { dialog } = await openActionDialog(page, reportIds[0]!);
    const preview = await chooseAction(dialog, "hide_content");
    await expect(preview.getByTestId("notice-preview-item")).toHaveCount(1);
    const item = preview.locator(
      '[data-notice="moderation_message_hidden"][data-audience="person"]',
    );
    await expect(item).toContainText(TEXT.moderation_message_hidden.en[0]);
    await expect(item).toContainText(plan.title);
    await saveDecision(page, dialog, SECRET_NOTE);

    for (const locale of ["en", "ur"] as const) {
      const { items, html } = await readNotifications(page, sender, locale);
      expectNotice(items, "moderation_message_hidden", locale, plan.title);
      await expectNoLeak(page, sender, reporter, html);
    }
    // Nobody else hears anything about it (the reporter gets their own "we looked at it", not this).
    for (const other of [bystander, host]) {
      const types = (await notificationsOf(other.id)).map(([type]) => type);
      expect(types).not.toContain("moderation_message_hidden");
    }
  });

  test("hide a plan: the host and the members are told different things, and members never read 'the host cancelled'", async ({
    page,
  }) => {
    const host = await member({ firstName: "Hina" });
    const going = await member({ firstName: "Gulnaz" });
    const waiting = await member({ firstName: "Wajid", gender: "male" });
    const reporter = await member({ firstName: "Rida" });
    const plan = await seedPlan({
      hostId: host.id,
      title: unique("E2E removed plan"),
      startsInHours: 72,
      members: [{ userId: going.id }, { userId: reporter.id }],
    });
    planIds.push(plan.id);
    const requested = await adminClient()
      .from("plan_members")
      .insert({ plan_id: plan.id, user_id: waiting.id, role: "member", status: "requested" });
    if (requested.error) throw requested.error;
    reportIds.push(
      await insertReport({
        reporterId: reporter.id,
        targetType: "plan",
        targetId: plan.id,
        details: SECRET_DETAILS,
      }),
    );

    await staff(page);
    const { dialog } = await openActionDialog(page, reportIds[0]!);
    const preview = await chooseAction(dialog, "hide_content");
    await expect(preview.getByTestId("notice-preview-item")).toHaveCount(2);
    await expect(
      preview.locator('[data-notice="moderation_plan_hidden"][data-audience="person"]'),
    ).toContainText(TEXT.moderation_plan_hidden.en[0]);
    const members = preview.locator('[data-notice="plan_removed"][data-audience="members"]');
    await expect(members).toContainText(TEXT.plan_removed.en[0]);
    await expect(members).toContainText("Mahol cancelled it.");
    await expect(preview).not.toContainText(/host cancelled/i);
    await saveDecision(page, dialog, SECRET_NOTE);

    const cancelled = await adminClient().from("plans").select("status").eq("id", plan.id).single();
    expect(cancelled.data?.status).toBe("cancelled");

    // The host hears that their plan was removed.
    for (const locale of ["en", "ur"] as const) {
      const { items, html } = await readNotifications(page, host, locale);
      expectNotice(items, "moderation_plan_hidden", locale, plan.title);
      await expectNoLeak(page, host, reporter, html);
    }
    // Members, going or waiting, hear that Mahol cancelled it: never the host.
    for (const who of [going, waiting]) {
      for (const locale of ["en", "ur"] as const) {
        const { items, html } = await readNotifications(page, who, locale);
        expectNotice(items, "plan_removed", locale, plan.title);
        expect(items.join(" ").toLowerCase()).not.toContain("host");
        expect(items.join(" ")).not.toContain("میزبان");
        await expectNoLeak(page, who, reporter, html);
      }
      const types = (await notificationsOf(who.id)).map(([type]) => type);
      expect(types).toContain("plan_removed");
      expect(types).not.toContain("plan_cancelled");
    }

    // ... and nowhere else in the app does a member read that the host cancelled.
    await page.context().clearCookies();
    await openAs(page.context(), going, { baseURL: baseURL(), acceptTerms: true });
    for (const path of [`/p/${plan.id}`, "/plans", "/plans?tab=going"]) {
      await page.goto(path);
      expect(pathOf(page), path).toBe(path.split("?")[0]);
      expect(await page.locator("body").innerText(), path).not.toMatch(/host (has )?cancel/i);
    }
    // The same pages in Urdu: "میزبان نے ... منسوخ" (the host cancelled it) appears nowhere either.
    await page.context().addCookies([{ name: "NEXT_LOCALE", value: "ur", url: baseURL() }]);
    for (const path of [`/p/${plan.id}`, "/plans", "/plans?tab=going"]) {
      await page.goto(path);
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      expect(await page.locator("body").innerText(), path).not.toMatch(/میزبان نے[^۔]*منسوخ/);
    }
  });

  test("suspend: the person sees the 'paused' screen after signing in, and nothing is queued for them", async ({
    page,
  }) => {
    const offender = await member({ firstName: "Salman", gender: "male" });
    const reporter = await member({ firstName: "Rukhsar" });
    reportIds.push(
      await insertReport({
        reporterId: reporter.id,
        targetType: "user",
        targetId: offender.id,
        details: SECRET_DETAILS,
      }),
    );
    await staff(page);
    const { dialog } = await openActionDialog(page, reportIds[0]!);
    const preview = await chooseAction(dialog, "suspend");
    const item = preview.locator('[data-notice="suspended"][data-audience="person"]');
    await expect(item).toContainText("Your account is paused.");
    await expect(item).toContainText(
      "You can't use Mahol for now because of activity against our community guidelines. To ask for a review, write to",
    );
    await expect(preview).toContainText("Shown when they next sign in.");
    await expect(preview).not.toContainText(reporter.firstName);
    await saveDecision(page, dialog, SECRET_NOTE);

    const status = await adminClient()
      .from("profiles")
      .select("status")
      .eq("id", offender.id)
      .single();
    expect(status.data?.status).toBe("suspended");
    await page.context().clearCookies();
    await openAs(page.context(), offender, { baseURL: baseURL(), acceptTerms: true });
    await page.goto("/discover");
    await expect(page.getByTestId("account-status")).toHaveAttribute("data-status", "suspended");
    expect(await page.content()).not.toContain(SECRET_NOTE);
    expect(await notificationsOf(offender.id)).toEqual([]);
  });

  test("ban: the preview says the number is blocked, and the person sees the 'closed' screen", async ({
    page,
  }) => {
    const offender = await member({ firstName: "Basit", gender: "male" });
    const reporter = await member({ firstName: "Rahila" });
    reportIds.push(
      await insertReport({
        reporterId: reporter.id,
        targetType: "user",
        targetId: offender.id,
        details: SECRET_DETAILS,
      }),
    );
    await staff(page);
    const { dialog } = await openActionDialog(page, reportIds[0]!);
    const preview = await chooseAction(dialog, "ban");
    const item = preview.locator('[data-notice="banned"][data-audience="person"]');
    await expect(item).toContainText("Your account is closed.");
    await expect(preview).toContainText(
      "Their phone number, e-mail address and Google account are blocked from joining again until an admin lifts the block.",
    );
    await saveDecision(page, dialog, SECRET_NOTE);

    const status = await adminClient()
      .from("profiles")
      .select("status")
      .eq("id", offender.id)
      .single();
    expect(status.data?.status).toBe("banned");
    await page.context().clearCookies();
    await openAs(page.context(), offender, { baseURL: baseURL(), acceptTerms: true });
    await page.goto("/plans");
    await expect(page.getByTestId("account-status")).toHaveAttribute("data-status", "banned");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your account is closed.");
  });

  test("dismiss: no one is told anything", async ({ page }) => {
    const offender = await member({ firstName: "Danish", gender: "male" });
    const reporter = await member({ firstName: "Reema" });
    reportIds.push(
      await insertReport({ reporterId: reporter.id, targetType: "user", targetId: offender.id }),
    );
    await staff(page);
    const { dialog } = await openActionDialog(page, reportIds[0]!);
    const preview = await chooseAction(dialog, "dismiss");
    await expect(preview).toContainText("No one is told anything.");
    await expect(preview.getByTestId("notice-preview-item")).toHaveCount(0);
    await saveDecision(page, dialog);
    expect(await notificationsOf(offender.id)).toEqual([]);
  });
});

test.describe("the console in Urdu and on a phone", () => {
  test("the preview reads in the moderator's language, in RTL, and has no serious accessibility problems", async ({
    page,
  }) => {
    const offender = await member({ firstName: "Omar", gender: "male" });
    const reporter = await member({ firstName: "Ruqayya" });
    reportIds.push(
      await insertReport({ reporterId: reporter.id, targetType: "user", targetId: offender.id }),
    );
    const moderator = await member({ firstName: "Mona", role: "moderator", gender: "male" });
    await openAs(page.context(), moderator, {
      baseURL: baseURL(),
      locale: "ur",
      acceptTerms: true,
    });
    await page.goto("/admin/reports");
    const card = page.locator(`[data-testid="report-card"][data-report-id="${reportIds[0]}"]`);
    const open = card.getByRole("button").last();
    await hydrated(open);
    await open.click();
    const dialog = page.getByRole("dialog");
    await chooseCard(dialog, "warn");
    const preview = dialog.getByTestId("notice-preview");
    await expect(preview.locator('[data-notice="moderation_warning"]')).toContainText(
      TEXT.moderation_warning.ur[0],
    );
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expectNoSeriousA11yViolations(page, "admin report dialog with the notice preview (ur)");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("a suspension chosen from the people list shows the same preview before it is saved", async ({
    page,
  }) => {
    const offender = await member({ firstName: "Taimur", gender: "male" });
    const moderator = await member({ firstName: "Mona", role: "moderator", gender: "male" });
    await openAs(page.context(), moderator, { baseURL: baseURL(), acceptTerms: true });
    await page.goto(`/admin/users?q=${offender.id}`);
    const change = page.getByRole("button", { name: "Change status" }).first();
    await hydrated(change);
    await change.click();
    const dialog = page.getByRole("dialog");
    await chooseCard(dialog, "suspended");
    await expect(
      dialog.getByTestId("notice-preview").locator('[data-notice="suspended"]'),
    ).toContainText("Your account is paused.");
    await chooseCard(dialog, "banned");
    await expect(
      dialog.getByTestId("notice-preview").locator('[data-notice="banned"]'),
    ).toContainText("Your account is closed.");
  });
});
