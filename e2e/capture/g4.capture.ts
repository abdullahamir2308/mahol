import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import {
  devices,
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import {
  openPhoneForm,
  claimFreshSignupPhone,
  completeOnboardingViaUi,
  createFreshUser,
  deleteFreshUser,
  deleteUserByPhone,
  enterCodeViaUi,
  fillOnboardingViaUi,
  findUserIdByPhone,
  openSignIn,
  signInFreshWithApi,
} from "../fixtures/auth";
import { expectNoSeriousA11yViolations } from "../fixtures/axe";
import { adminClient } from "../fixtures/supabase";
import { hydrated } from "../specs/_w15/hydration";
import { deleteReports, insertReport } from "../specs/admin.support";
import { seedPlan, unique } from "../specs/after.support";
import {
  chooseAction,
  createMember,
  openAs,
  removeMembers,
  setStatus,
  type Member,
} from "../specs/g4.support";

/**
 * Phase 2.5, G4: screenshots of the new screens on a Pixel 5 profile, in English and Urdu (RTL), saved
 * to docs/qa/phase-2.5/img/<screen>-<locale>.png. Also prints the gzipped JavaScript each screen loads
 * (the 150 KB budget, docs/ops.md §8.6) and runs axe on every screen. Not part of the e2e suite:
 *
 *   E2E_SUPABASE=1 CAPTURE_URL=http://localhost:3192 pnpm --filter @mahol/e2e exec \
 *     playwright test -c capture/playwright.capture.config.ts g4
 *
 * Needs a production build against the local stack (public_signup on). Creates its own people and
 * removes them at the end.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const IMG = join(HERE, "../../docs/qa/phase-2.5/img");
// sharp ships with apps/web (next/image); used here only to shrink the saved PNGs.
const sharp = createRequire(join(HERE, "../../apps/web/package.json"))("sharp") as (
  input: Buffer,
) => { png(options: object): { toBuffer(): Promise<Buffer> } };

type Locale = "en" | "ur";
const BASE = process.env.CAPTURE_URL ?? "http://localhost:3120";
// One CSS pixel per image pixel keeps the PNGs small (a Pixel 5 is 2.75x).
const MOBILE = { ...devices["Pixel 5"], deviceScaleFactor: 1 };
const KB = 1024;
const jsReport: string[] = [];
const people: Member[] = [];
const reportIds: string[] = [];
const planIds: string[] = [];

async function context(browser: Browser, locale: Locale): Promise<BrowserContext> {
  const ctx = await browser.newContext({ ...MOBILE, baseURL: BASE });
  await ctx.addCookies([{ name: "NEXT_LOCALE", value: locale, url: BASE }]);
  return ctx;
}

/** Gzipped script bytes a page downloads until `settled()` is called (what the 150 KB budget counts). */
function trackScripts(page: Page) {
  const sizes = new Map<string, number>();
  page.on("response", async (response) => {
    if (response.request().resourceType() !== "script") return;
    try {
      sizes.set(response.url(), gzipSync(await response.body(), { level: 6 }).length);
    } catch {
      // A response that was cancelled by a navigation has no body.
    }
  });
  return (label: string) => {
    const total = [...sizes.values()].reduce((sum, bytes) => sum + bytes, 0);
    jsReport.push(`${label}: ${(total / KB).toFixed(1)} KiB gzip (${sizes.size} files)`);
  };
}

async function save(raw: Buffer, id: string, locale: Locale) {
  mkdirSync(IMG, { recursive: true });
  writeFileSync(
    join(IMG, `${id}-${locale}.png`),
    await sharp(raw)
      .png({ palette: true, quality: 70, effort: 10, compressionLevel: 9 })
      .toBuffer(),
  );
}

async function snap(page: Page | Locator, id: string, locale: Locale) {
  await save(await page.screenshot(), id, locale);
}

async function member(options: Parameters<typeof createMember>[0] = {}): Promise<Member> {
  const person = await createMember(options);
  people.push(person);
  return person;
}

test.describe.configure({ mode: "serial" });
test.afterAll(async () => {
  await deleteReports(...reportIds.splice(0));
  if (planIds.length) await adminClient().from("plans").delete().in("id", planIds.splice(0));
  await removeMembers(...people.splice(0));
  process.stdout.write(`\n${jsReport.join("\n")}\n`);
});

test("baseline: the JavaScript an existing screen loads, measured the same way", async ({
  browser,
}) => {
  const person = await member({ firstName: "Basil", terms: "current" });
  const ctx = await context(browser, "en");
  await openAs(ctx, person, { acceptTerms: true, baseURL: BASE });
  for (const route of ["/discover", "/plans"]) {
    const page = await ctx.newPage();
    const settled = trackScripts(page);
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    settled(`baseline ${route}`);
    await page.close();
  }
  const anonymous = await context(browser, "en");
  const page = await anonymous.newPage();
  const settled = trackScripts(page);
  await page.goto("/sign-in");
  await page.waitForTimeout(3_000); // the sign-in screen keeps a captcha request open: no network idle
  settled("baseline /sign-in");
  await ctx.close();
  await anonymous.close();
});

for (const locale of ["en", "ur"] as const) {
  test.describe(locale, () => {
    test(`consent and account status screens (${locale})`, async ({ browser }) => {
      const sana = await member({ firstName: "Sana", locale });
      const ctx = await context(browser, locale);
      const page = await ctx.newPage();
      const settled = trackScripts(page);
      await openAs(ctx, sana, { locale, acceptTerms: false, baseURL: BASE });

      // One-time acceptance screen for an existing account, on the way to a page it was heading to.
      await page.goto("/plans");
      await page.waitForURL((url) => url.pathname === "/consent");
      const box = page.getByTestId("terms-checkbox");
      await hydrated(box);
      await page.waitForLoadState("networkidle");
      settled("/consent");
      await snap(page, "consent", locale);
      await expectNoSeriousA11yViolations(page, `consent (${locale})`);

      // Paused, then closed: the same screen with the wording each person is owed.
      await sana.client.rpc("accept_legal_terms", {
        p_version: (await adminClient().rpc("get_legal_version")).data?.[0]?.version,
        p_locale: locale,
      });
      for (const status of ["suspended", "banned"] as const) {
        await setStatus(sana.id, status);
        // The gate keeps a short hint (up to 2 minutes): a new context sees the real state at once.
        const fresh = await context(browser, locale);
        await openAs(fresh, sana, { locale, acceptTerms: true, baseURL: BASE });
        const statusPage = await fresh.newPage();
        const statusSettled = trackScripts(statusPage);
        await statusPage.goto("/discover");
        await statusPage.waitForURL((url) => url.pathname === "/account-status");
        await statusPage.waitForLoadState("networkidle");
        statusSettled(`/account-status (${status})`);
        await snap(statusPage, `account-status-${status}`, locale);
        await expectNoSeriousA11yViolations(statusPage, `account status ${status} (${locale})`);
        await fresh.close();
      }
      await ctx.close();
    });

    test(`onboarding with the terms box (${locale})`, async ({ browser }) => {
      const user = await createFreshUser(locale);
      try {
        const ctx = await context(browser, locale);
        const page = await ctx.newPage();
        const settled = trackScripts(page);
        await signInFreshWithApi(ctx, user, { acceptTerms: false });
        await page.goto("/onboarding");
        await hydrated(page.locator("#onb-isAdult button").first());
        settled("/onboarding");
        await fillOnboardingViaUi(page, { firstName: "Sana", lastInitial: "K" });
        const terms = page.getByTestId("terms-checkbox");
        await terms.scrollIntoViewIfNeeded();
        await snap(page, "onboarding-terms", locale);
        await expectNoSeriousA11yViolations(page, `onboarding (${locale})`);
        await ctx.close();
      } finally {
        await deleteFreshUser(user);
      }
    });

    test(`admin: what the person is told, the kept copy, the number block (${locale})`, async ({
      browser,
    }) => {
      const admin = await member({ firstName: "Ada", role: "admin", gender: "male", locale });
      const host = await member({ firstName: "Hana", terms: "current", locale });
      const sender = await member({ firstName: "Sami", gender: "male", terms: "current" });
      const reporter = await member({ firstName: "Rabia", terms: "current" });
      const plan = await seedPlan({
        hostId: host.id,
        title: unique("Chai and chess"),
        startsInHours: 72,
        members: [{ userId: sender.id }, { userId: reporter.id }],
      });
      planIds.push(plan.id);
      const message = await adminClient()
        .from("messages")
        .insert({ plan_id: plan.id, sender_id: sender.id, kind: "user", body: "kept words" })
        .select("id")
        .single();
      if (message.error) throw message.error;
      const planReport = await insertReport({
        reporterId: reporter.id,
        targetType: "plan",
        targetId: plan.id,
      });
      const messageReport = await insertReport({
        reporterId: reporter.id,
        targetType: "message",
        targetId: message.data.id,
      });
      reportIds.push(planReport, messageReport);
      const deleted = await sender.client.rpc("delete_my_account");
      expect(deleted.error).toBeNull();

      const ctx = await context(browser, locale);
      const page = await ctx.newPage();
      const settled = trackScripts(page);
      await openAs(ctx, admin, { locale, acceptTerms: true, baseURL: BASE });
      await page.goto("/admin/reports");
      settled("/admin/reports");

      // "Take action": the preview of what each person will be told, before anything is saved.
      const planCard = page.locator(`[data-testid="report-card"][data-report-id="${planReport}"]`);
      const take = planCard.locator('button[aria-haspopup="dialog"]');
      await hydrated(take);
      await take.click();
      const dialog = page.getByRole("dialog");
      const preview = await chooseAction(dialog, "hide_content");
      await expect(preview.getByTestId("notice-preview-item").first()).toBeVisible();
      await preview.scrollIntoViewIfNeeded();
      await snap(page, "admin-notice-preview", locale);
      await expectNoSeriousA11yViolations(page, `notice preview (${locale})`);
      await page.keyboard.press("Escape");

      // The kept copy of a deleted account's message: its label and dates, and "ban" on it.
      const messageCard = page.locator(
        `[data-testid="report-card"][data-report-id="${messageReport}"]`,
      );
      const open = messageCard.getByTestId("open-evidence");
      await hydrated(open);
      await open.click();
      await expect(messageCard.getByTestId("evidence")).toBeVisible();
      await messageCard.scrollIntoViewIfNeeded();
      await snap(messageCard, "admin-evidence", locale);

      // Admin-only: the linked-account switch and the "lift number block" form.
      await page.goto("/admin/settings");
      const form = page.getByTestId("lift-block-form");
      await hydrated(form.getByRole("button").first());
      settled("/admin/settings");
      await form.scrollIntoViewIfNeeded();
      await snap(page, "admin-settings-block", locale);
      await expectNoSeriousA11yViolations(page, `admin settings (${locale})`);
      await ctx.close();
    });
  });
}

test("sign-in says a blocked number can't be used (en and ur)", async ({ browser }) => {
  const { phone, national } = await claimFreshSignupPhone();
  const reporter = await member({ firstName: "Rabia", terms: "current" });
  const admin = await member({ firstName: "Ada", role: "admin", gender: "male" });
  // The number may still be blocked by an earlier run: lift it first (and again at the end).
  const lift = () => admin.client.rpc("admin_lift_phone_block", { p_phone: phone });
  await lift();
  try {
    const first = await browser.newContext({ ...MOBILE, baseURL: BASE });
    const page = await first.newPage();
    await openSignIn(page);
    await openPhoneForm(page);
    await page.locator('input[name="phone"]').fill(national);
    await page.locator('#main form button[type="submit"]').click();
    await enterCodeViaUi(page);
    await page.waitForURL((url) => url.pathname === "/onboarding");
    await completeOnboardingViaUi(page, { firstName: "Zaid", lastInitial: "Q", gender: "male" });
    await page.waitForURL((url) => url.pathname === "/discover");
    const userId = (await findUserIdByPhone(phone))!;
    reportIds.push(
      await insertReport({ reporterId: reporter.id, targetType: "user", targetId: userId }),
    );
    // The person deletes the account through the real screen; the ban then goes on the kept copy.
    await page.goto("/settings/safety");
    await page.getByTestId("delete-account").click();
    const confirmation = page.getByRole("dialog", { name: "Delete your account?" });
    await confirmation.getByLabel("Type delete to confirm").fill("DELETE");
    await confirmation.getByTestId("confirm-delete-account").click();
    await expect(page).toHaveURL(/\/auth\/account-deleted$/);
    const banned = await admin.client.rpc("moderate_report", {
      p_report_id: reportIds[reportIds.length - 1]!,
      p_action: "ban",
    });
    expect(banned.error).toBeNull();
    await first.close();

    for (const locale of ["en", "ur"] as const) {
      const ctx = await context(browser, locale);
      const signIn = await ctx.newPage();
      const settled = trackScripts(signIn);
      await openSignIn(signIn);
      const alert = signIn.locator('#main form [role="alert"]');
      for (let attempt = 0; attempt < 5; attempt++) {
        await openPhoneForm(signIn);
        await signIn.locator('input[name="phone"]').fill(national);
        await signIn.locator('#main form button[type="submit"]').click();
        await expect(alert).toBeVisible({ timeout: 15_000 });
        if (/can.t be used|استعمال نہیں/.test(await alert.innerText())) break;
        await signIn.waitForTimeout(5_600);
      }
      settled("/sign-in (blocked)");
      await snap(signIn, "sign-in-blocked", locale);
      await expectNoSeriousA11yViolations(signIn, `sign-in blocked (${locale})`);
      await ctx.close();
    }
  } finally {
    await lift();
    await deleteUserByPhone(phone);
  }
});
