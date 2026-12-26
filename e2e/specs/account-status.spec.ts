import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { expectNoSeriousA11yViolations } from "../fixtures/axe";
import { signInFreshWithApi } from "../fixtures/auth";
import { adminClient, REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";
import { seedPlan, unique } from "./after.support";
import { createMember, openAs, pathOf, removeMembers, setStatus, type Member } from "./g4.support";

/**
 * Phase 2.5, G4: what a suspended or banned person sees after signing in (docs/phases/phase-2.5.md
 * 5A.3). Only that the account is paused or closed and where to ask for a review: no reason, no
 * note, nothing about a report. They can still sign out, download their data and delete the account.
 */
test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);

const baseURL = () => test.info().project.use.baseURL!;

/** The approved text (the contact address is a marked placeholder until Abdullah names the mailbox). */
const WORDING = {
  suspended: {
    en: [
      "Your account is paused.",
      "You can't use Mahol for now because of activity against our community guidelines. To ask for a review, write to",
    ],
    ur: [
      "آپ کا اکاؤنٹ عارضی طور پر بند ہے۔",
      "ہمارے کمیونٹی اصولوں کی خلاف ورزی کی وجہ سے آپ فی الحال ماحول استعمال نہیں کر سکتے۔ نظرِ ثانی کے لیے",
    ],
  },
  banned: {
    en: [
      "Your account is closed.",
      "We closed it because of activity against our community guidelines. To ask for a review, write to",
    ],
    ur: [
      "آپ کا اکاؤنٹ بند کر دیا گیا ہے۔",
      "ہم نے اسے کمیونٹی اصولوں کی خلاف ورزی کی وجہ سے بند کیا ہے۔ نظرِ ثانی کے لیے",
    ],
  },
} as const;

const SIGN_OUT = { en: "Sign out", ur: "سائن آؤٹ" } as const;

test.describe("the account-status screen", () => {
  for (const status of ["suspended", "banned"] as const) {
    for (const locale of ["en", "ur"] as const) {
      test(`${status} person, ${locale}: the approved wording, nothing else, and no signed-in page opens`, async ({
        page,
        context,
      }) => {
        const person = await createMember({ firstName: "Amna", terms: "current", locale });
        const host = await createMember({ firstName: "Host", terms: "current" });
        const plan = await seedPlan({
          hostId: host.id,
          title: unique("E2E paused plan"),
          startsInHours: 48,
        });
        try {
          await setStatus(person.id, status);
          await openAs(context, person, { baseURL: baseURL(), locale, acceptTerms: true });

          await page.goto("/plans");
          await expect(page).toHaveURL(
            (url) =>
              url.pathname === "/account-status" && url.searchParams.get("next") === "/plans",
          );
          const screen = page.getByTestId("account-status");
          await expect(screen).toHaveAttribute("data-status", status);
          await expect(page.locator("html")).toHaveAttribute(
            "dir",
            locale === "ur" ? "rtl" : "ltr",
          );
          const [title, body] = WORDING[status][locale];
          await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
          await expect(page.getByTestId("account-status-body")).toContainText(body);
          // An address that doesn't exist yet is a marked placeholder, never an invented mailbox.
          await expect(page.getByTestId("contact-placeholder")).toBeVisible();
          await expect(page.getByTestId("account-status-body")).not.toContainText("@");

          // Nothing about why, who or what was written.
          const text = (await screen.innerText()).toLowerCase();
          for (const word of [
            "reported",
            "reporter",
            "complaint",
            "moderator",
            "note:",
            "reason",
          ]) {
            expect(text).not.toContain(word);
          }

          // The three things a person can still do, and no way into the app.
          await expect(page.getByTestId("download-my-data")).toBeVisible();
          await expect(page.getByTestId("delete-account")).toBeVisible();
          await expect(page.getByRole("button", { name: SIGN_OUT[locale] })).toBeVisible();
          await expect(
            page.locator(
              'a[href="/discover"], a[href="/plans"], a[href="/notifications"], a[href="/profile"]',
            ),
          ).toHaveCount(0);

          for (const path of [
            "/discover",
            `/p/${plan.id}`,
            "/plans",
            "/notifications",
            "/profile",
            "/settings/safety",
          ]) {
            await page.goto(path);
            expect(pathOf(page), path).toBe("/account-status");
          }

          await expectNoSeriousA11yViolations(page, `account status ${status} (${locale})`);
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          );
          expect(overflow).toBeLessThanOrEqual(0);
        } finally {
          await adminClient().from("plans").delete().eq("id", plan.id);
          await removeMembers(person, host);
        }
      });
    }
  }
});

test.describe("what a paused or closed person can still do", () => {
  let person: Member | undefined;
  test.afterEach(async () => {
    await removeMembers(person);
    person = undefined;
  });

  test("sign out", async ({ page, context }) => {
    person = await createMember({ firstName: "Sara", terms: "current" });
    await setStatus(person.id, "suspended");
    await openAs(context, person, { baseURL: baseURL(), acceptTerms: true });
    await page.goto("/discover");
    await page.getByRole("button", { name: SIGN_OUT.en }).click();
    await page.waitForURL((url) => url.pathname === "/" || url.pathname === "/sign-in");
    await page.goto("/plans");
    expect(pathOf(page)).toBe("/sign-in");
  });

  test("download my data, as a suspended person", async ({ page, context }) => {
    person = await createMember({ firstName: "Hira", terms: "current" });
    await setStatus(person.id, "suspended");
    await openAs(context, person, { baseURL: baseURL(), acceptTerms: true });
    await page.goto("/discover");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("download-my-data").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^mahol-data-\d{4}-\d{2}-\d{2}\.json$/);
    const doc = JSON.parse(readFileSync((await download.path())!, "utf8"));
    expect(doc.profile.id).toBe(person.id);
    // The record of acceptances is part of the export (G1).
    expect(Array.isArray(doc.legal_acceptances)).toBe(true);
    // Still on the status screen afterwards.
    expect(pathOf(page)).toBe("/account-status");
  });

  test("delete my account, as a banned person who is still a member of a plan", async ({
    page,
    context,
  }) => {
    person = await createMember({ firstName: "Dania", terms: "current" });
    const host = await createMember({ firstName: "Host", terms: "current" });
    const plan = await seedPlan({
      hostId: host.id,
      title: unique("E2E ban delete"),
      startsInHours: 48,
      members: [{ userId: person.id }],
    });
    try {
      await setStatus(person.id, "banned");
      await openAs(context, person, { baseURL: baseURL(), acceptTerms: true });
      await page.goto("/discover");
      expect(pathOf(page)).toBe("/account-status");

      await page.getByTestId("delete-account").click();
      const dialog = page.getByRole("dialog", { name: "Delete your account?" });
      const confirm = dialog.getByTestId("confirm-delete-account");
      await expect(confirm).toBeDisabled();
      await dialog.getByLabel("Type delete to confirm").fill("DELETE");
      await confirm.click();
      await expect(page).toHaveURL(/\/auth\/account-deleted$/);
      const { data } = await adminClient().auth.admin.getUserById(person.id);
      expect(data.user).toBeNull();
      // They left the plan with the account.
      const left = await adminClient()
        .from("plan_members")
        .select("id")
        .eq("plan_id", plan.id)
        .eq("user_id", person.id);
      expect(left.data ?? []).toEqual([]);
    } finally {
      await adminClient().from("plans").delete().eq("id", plan.id);
      await removeMembers(host);
    }
  });

  test("reinstated: the status screen lets the person straight back in, with no wait", async ({
    page,
    context,
  }) => {
    person = await createMember({ firstName: "Zara", terms: "current" });
    await setStatus(person.id, "suspended");
    await openAs(context, person, { baseURL: baseURL(), acceptTerms: true });
    await page.goto("/plans");
    expect(pathOf(page)).toBe("/account-status");
    await setStatus(person.id, "active");
    // The screen reads the database on every visit, never the two-minute hint.
    await page.goto("/account-status?next=%2Fplans");
    await page.waitForURL((url) => url.pathname === "/plans");
  });
});

test.describe("how fast a change reaches a signed-in person (the routing hint lives at most 120 s)", () => {
  test("a suspension shows within the hint's life; an expired hint is checked against the database", async ({
    page,
    context,
  }) => {
    const person = await createMember({ firstName: "Mina", terms: "current" });
    try {
      await signInFreshWithApi(context, person);
      await page.goto("/plans");
      expect(pathOf(page)).toBe("/plans");

      const hint = (await context.cookies()).find((c) => c.name === "mahol-gate");
      expect(hint?.httpOnly).toBe(true);
      const life = (hint?.expires ?? 0) - Date.now() / 1000;
      expect(life).toBeGreaterThan(90);
      expect(life).toBeLessThanOrEqual(121);

      // Suspended now: until the hint expires the next page may still open (the bound the PR states) ...
      await setStatus(person.id, "suspended");
      // ... and once it has expired (simulated by dropping it) the database is asked and the screen shows.
      await context.clearCookies({ name: "mahol-gate" });
      await page.goto("/discover");
      expect(pathOf(page)).toBe("/account-status");
    } finally {
      await removeMembers(person);
    }
  });

  test("a hint that belongs to someone else never skips the screen", async ({ page, context }) => {
    const stranger = await createMember({ firstName: "Stranger", terms: "current" });
    const person = await createMember({ firstName: "Naila" }); // has not accepted
    try {
      await openAs(context, person, { baseURL: baseURL() });
      await context.addCookies([{ name: "mahol-gate", value: stranger.id, url: baseURL() }]);
      await page.goto("/plans");
      await expect(page).toHaveURL((url) => url.pathname === "/consent");
    } finally {
      await removeMembers(person, stranger);
    }
  });
});
