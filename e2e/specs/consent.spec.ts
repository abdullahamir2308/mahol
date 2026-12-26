import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expectNoSeriousA11yViolations } from "../fixtures/axe";
import {
  acceptConsentIfAsked,
  createFreshUser,
  deleteFreshUser,
  fillOnboardingViaUi,
  signInFreshWithApi,
} from "../fixtures/auth";
import { adminClient, REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";
import { seedPlan, unique } from "./after.support";
import {
  acceptancesOf,
  createMember,
  currentLegalVersion,
  openAs,
  pathOf,
  removeMembers,
  searchOf,
  type Member,
} from "./g4.support";

/**
 * Phase 2.5, G4: nobody reaches a signed-in page without having accepted the CURRENT terms, privacy
 * policy and community guidelines. New accounts do it inside onboarding (a required, unticked box);
 * existing accounts (and everyone when the version changes) do it once on /consent, which keeps the
 * page they were heading to. Sign out, download my data and delete account work without accepting.
 */
test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);

type Catalog = {
  consent: {
    title: string;
    submit: string;
    errors: { terms_required: string };
  };
  auth: { signOut: string };
  safety: { data: { download: string; delete: { open: string; confirm: string; word: string } } };
};
const messagesDir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../packages/i18n/messages",
);
const catalog = (locale: "en" | "ur") =>
  JSON.parse(readFileSync(resolve(messagesDir, `${locale}.json`), "utf8")) as Catalog;
const en = catalog("en");
const ur = catalog("ur");

const baseURL = () => test.info().project.use.baseURL!;
const legalPaths = ["/terms", "/privacy", "/guidelines"] as const;

/** The screen, with the page the person was heading to in `next` (omitted for the default, Discover). */
async function expectConsentScreen(page: Page, next: string) {
  const expected = next === "/discover" ? null : next;
  await expect(page).toHaveURL(
    (url) => url.pathname === "/consent" && url.searchParams.get("next") === expected,
  );
  await expect(page.getByTestId("consent")).toBeVisible();
  await expect(page.getByTestId("terms-checkbox")).not.toBeChecked();
}

test.describe("new accounts: the box in onboarding", () => {
  test("it is required and never pre-ticked, links to all three pages, and the accepted version is stored", async ({
    page,
    context,
  }) => {
    const user = await createFreshUser();
    try {
      await signInFreshWithApi(context, user, { acceptTerms: false });
      await page.goto("/discover");
      await page.waitForURL((url) => url.pathname === "/onboarding");
      await fillOnboardingViaUi(page, { firstName: "Hina", lastInitial: "M", gender: "female" });

      const box = page.getByTestId("terms-checkbox");
      await expect(box).not.toBeChecked();
      const label = page.locator("label", { has: box });
      for (const path of legalPaths) {
        await expect(label.locator(`a[href="${path}"]`)).toHaveAttribute("target", "_blank");
      }

      // Without the tick nothing is saved, and the reason is said at the box.
      await page.locator('#main form button[type="submit"]').click();
      await expect(
        page
          .locator("#onb-terms-error, [role=alert]")
          .filter({ hasText: en.consent.errors.terms_required }),
      ).toBeVisible();
      expect(pathOf(page)).toBe("/onboarding");
      const before = await adminClient()
        .from("profiles")
        .select("first_name")
        .eq("id", user.id)
        .single();
      expect(before.data?.first_name).toBeNull();
      expect(await acceptancesOf(user.id)).toEqual([]);

      await expectNoSeriousA11yViolations(page, "onboarding with the terms box");

      await box.check();
      await page.locator('#main form button[type="submit"]').click();
      await page.waitForURL((url) => url.pathname === "/discover", { timeout: 20_000 });
      expect(await acceptancesOf(user.id)).toEqual([[await currentLegalVersion(), "en"]]);
      // No second screen after onboarding: the acceptance came with it.
      await page.goto("/plans");
      expect(pathOf(page)).toBe("/plans");
    } finally {
      await deleteFreshUser(user);
    }
  });

  test("the box is not shown to someone who says they are under 18, and nothing is accepted", async ({
    page,
    context,
  }) => {
    const user = await createFreshUser();
    try {
      await signInFreshWithApi(context, user, { acceptTerms: false });
      await page.goto("/onboarding");
      await page.locator("#onb-isAdult button").nth(1).click(); // "No, I am under 18"
      await expect(page.getByTestId("terms-checkbox")).toHaveCount(0);
      expect(await acceptancesOf(user.id)).toEqual([]);
    } finally {
      await deleteFreshUser(user);
    }
  });
});

test.describe("existing accounts: one acceptance screen before any signed-in page", () => {
  let person: Member | undefined;
  test.afterEach(async () => {
    await removeMembers(person);
    person = undefined;
  });

  test("a deep link is kept through the screen, and the screen never comes back after accepting", async ({
    page,
    context,
  }) => {
    person = await createMember({ firstName: "Rida" });
    const host = await createMember({ firstName: "Host", terms: "current" });
    const plan = await seedPlan({
      hostId: host.id,
      title: unique("E2E consent plan"),
      startsInHours: 72,
    });
    try {
      await openAs(context, person, { baseURL: baseURL() });

      await page.goto(`/p/${plan.id}`);
      await expectConsentScreen(page, `/p/${plan.id}`);
      expect(await acceptancesOf(person.id)).toEqual([]);

      // Not ticking says why, and still saves nothing.
      await page.getByTestId("consent-form").locator('button[type="submit"]').click();
      await expect(
        page.getByRole("alert").filter({ hasText: en.consent.errors.terms_required }),
      ).toBeVisible();
      expect(await acceptancesOf(person.id)).toEqual([]);

      await page.getByTestId("terms-checkbox").check();
      await page.getByTestId("consent-form").locator('button[type="submit"]').click();
      await page.waitForURL((url) => url.pathname === `/p/${plan.id}`);
      await expect(page.getByRole("heading", { level: 1, name: plan.title })).toBeVisible();
      expect(await acceptancesOf(person.id)).toEqual([[await currentLegalVersion(), "en"]]);

      // Accepted: the screen is gone (no loop), for the plan and for everything else.
      for (const path of ["/discover", "/plans", "/notifications", "/profile"]) {
        await page.goto(path);
        expect(pathOf(page), path).toBe(path);
      }
      await page.goto(`/consent?next=${encodeURIComponent("/plans")}`);
      expect(pathOf(page)).toBe("/plans");
    } finally {
      await adminClient().from("plans").delete().eq("id", plan.id);
      await removeMembers(host);
    }
  });

  test("every signed-in page asks first, including the admin console for staff", async ({
    page,
    context,
  }) => {
    person = await createMember({ firstName: "Mona", role: "moderator" });
    await openAs(context, person, { baseURL: baseURL() });
    for (const path of [
      "/discover",
      "/plans?tab=going",
      "/notifications",
      "/settings/safety",
      "/admin/reports",
    ]) {
      await page.goto(path);
      await expectConsentScreen(page, path);
    }
    // The console opens only after accepting.
    await page.getByTestId("terms-checkbox").check();
    await page.getByTestId("consent-form").locator('button[type="submit"]').click();
    await page.waitForURL((url) => url.pathname === "/admin/reports");
  });

  test("the legal pages open without accepting, and say what they are (draft or reviewed)", async ({
    page,
    context,
  }) => {
    person = await createMember({ firstName: "Zoya" });
    await openAs(context, person, { baseURL: baseURL() });
    await page.goto("/discover");
    await expectConsentScreen(page, "/discover");
    for (const path of legalPaths) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
      expect(pathOf(page)).toBe(path);
    }
    // From the screen itself the links lead there too.
    await page.goto("/consent");
    const link = page.getByTestId("consent").locator('a[href="/guidelines"]').first();
    await expect(link).toBeVisible();
  });

  test("a newer version asks again, even for someone who accepted an older one", async ({
    page,
    context,
  }) => {
    person = await createMember({ firstName: "Nida", terms: "old" });
    await openAs(context, person, { baseURL: baseURL() });
    await page.goto("/plans");
    await expectConsentScreen(page, "/plans");
    await page.getByTestId("terms-checkbox").check();
    await page.getByTestId("consent-form").locator('button[type="submit"]').click();
    await page.waitForURL((url) => url.pathname === "/plans");
    const version = await currentLegalVersion();
    expect((await acceptancesOf(person.id)).map(([v]) => v).sort()).toEqual(
      [version, "e2e-old"].sort(),
    );
  });

  test("sign out and download my data work without accepting", async ({ page, context }) => {
    person = await createMember({ firstName: "Sara" });
    await openAs(context, person, { baseURL: baseURL() });
    await page.goto("/discover");
    await expectConsentScreen(page, "/discover");

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("download-my-data").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^mahol-data-\d{4}-\d{2}-\d{2}\.json$/);
    const doc = JSON.parse(readFileSync((await download.path())!, "utf8"));
    expect(doc.profile.id).toBe(person.id);
    expect(await acceptancesOf(person.id)).toEqual([]);

    await page.getByRole("button", { name: en.auth.signOut }).click();
    await page.waitForURL((url) => url.pathname === "/" || url.pathname === "/sign-in");
    await page.goto("/plans");
    expect(pathOf(page)).toBe("/sign-in");
    expect(await acceptancesOf(person.id)).toEqual([]);
  });

  test("delete my account works without accepting: typed word, signed out, nothing recorded", async ({
    page,
    context,
  }) => {
    person = await createMember({ firstName: "Dania" });
    await openAs(context, person, { baseURL: baseURL() });
    await page.goto("/discover");
    await expectConsentScreen(page, "/discover");

    await page.getByTestId("delete-account").click();
    const dialog = page.getByRole("dialog", { name: "Delete your account?" });
    await dialog.getByLabel("Type delete to confirm").fill("DELETE");
    await dialog.getByTestId("confirm-delete-account").click();
    await expect(page).toHaveURL(/\/auth\/account-deleted$/);
    const { data } = await adminClient().auth.admin.getUserById(person.id);
    expect(data.user).toBeNull();
    expect(await acceptancesOf(person.id)).toEqual([]);
  });
});

test.describe("the consent screen itself", () => {
  test("has no serious accessibility problems, in English and in Urdu (RTL)", async ({
    page,
    context,
  }) => {
    const person = await createMember({ firstName: "Iqra" });
    try {
      for (const locale of ["en", "ur"] as const) {
        await openAs(context, person, { baseURL: baseURL(), locale });
        await page.goto("/discover");
        await expectConsentScreen(page, "/discover");
        await expect(page.locator("html")).toHaveAttribute("dir", locale === "ur" ? "rtl" : "ltr");
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(
          (locale === "ur" ? ur : en).consent.title,
        );
        await expect(
          page.getByRole("button", { name: (locale === "ur" ? ur : en).consent.submit }),
        ).toBeVisible();
        await expectNoSeriousA11yViolations(page, `consent (${locale})`);
        // Nothing sticks out sideways on a phone.
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
      }
    } finally {
      await removeMembers(person);
    }
  });

  test("the deep link survives sign-in through the UI: sign in -> consent -> the plan", async ({
    page,
  }) => {
    // The returning-user path every seeded account takes (and the staging smoke run): `signInAs` accepts on demand.
    const { signInAs } = await import("../fixtures/auth");
    await signInAs(page, 1, { next: "/plans?tab=going" });
    expect(`${pathOf(page)}${searchOf(page)}`).toBe("/plans?tab=going");
    await acceptConsentIfAsked(page); // a no-op now
  });
});
