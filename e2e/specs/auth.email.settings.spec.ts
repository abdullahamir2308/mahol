import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { completeOnboardingViaUi } from "../fixtures/auth";
import { expectNoSeriousA11yViolations } from "../fixtures/axe";
import { sql } from "../fixtures/db";
import { codeFor, mailsTo, wakeSendEmail } from "../fixtures/mailbox";
import { expectNoSidewaysScroll } from "../fixtures/layout";

/**
 * Signing in with a code by e-mail (Phase 2.6, R8), through the page, the real local Auth, its Send Email hook,
 * the send-email function and the local mailbox. Sign-up is closed and the day's limit is changed here, for the
 * whole database, so these run alone and one after the other (playwright.config.ts, "mobile-chrome-settings").
 */
const catalog = (locale: string) =>
  JSON.parse(
    readFileSync(
      resolve(
        dirname(fileURLToPath(import.meta.url)),
        `../../packages/i18n/messages/${locale}.json`,
      ),
      "utf8",
    ),
  ) as {
    brand: { name: string };
    auth: { signIn: Record<string, string>; errors: Record<string, string> };
  };

test.describe.configure({ mode: "serial" });

const run = Date.now().toString(36);
const address = (name: string) => `${name}.${run}.${test.info().retry}@example.net`;
const sent = async () =>
  Number(
    (
      await sql(
        "select coalesce(sum(new_accounts + members), 0)::int as n from private.email_send_days",
      )
    )[0]?.n,
  );

async function reset() {
  await sql(
    `update public.app_settings set public_signup = true, email_sends_per_day = 90, email_sends_kept_for_members = 30`,
  );
  await sql(`delete from private.signup_attempts`);
  await sql(`delete from private.email_send_days`);
  await sql(`delete from private.email_send_allowances`);
}
test.beforeAll(async () => {
  test.setTimeout(90_000);
  await reset();
  await sql("update public.app_settings set public_signup = false");
  await wakeSendEmail();
});
test.afterAll(async () => {
  await reset();
  // The profile first: Auth's own delete cascades through guards that ask who is calling.
  const mine = `email like '%.${run}.%@example.net'`;
  await sql(`delete from public.profiles where id in (select id from auth.users where ${mine})`);
  await sql(`delete from auth.users where ${mine}`);
  await sql(`delete from private.signup_email_invites where ${mine}`);
});

async function open(page: Page, locale: string) {
  const url = test.info().project.use.baseURL!;
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: locale, url }]);
  // Google isn't part of this spec: its script is answered with nothing.
  await page.route("https://accounts.google.com/**", (route) => route.abort());
  await page.goto("/sign-in");
  await expect(page.locator("html")).toHaveAttribute("dir", locale === "ur" ? "rtl" : "ltr");
}
async function askForCode(page: Page, email: string) {
  await page.locator('input[name="email"]').fill(email);
  await page.locator('#main form button[type="submit"]').click();
}

for (const locale of ["en", "ur"] as const) {
  const { auth, brand } = catalog(locale);
  const words = (text: string | undefined) => (text ?? "").replaceAll("{brand}", brand.name);

  test(`${locale}: an invited person joins with a code by e-mail`, async ({ page }) => {
    const email = address(`invited.${locale}`);
    await sql("select private.add_email_invite($1)", [email]);
    await open(page, locale);
    await expect(page.getByTestId("invite-only")).toHaveText(words(auth.signIn.inviteOnly));
    await expectNoSeriousA11yViolations(page, `sign-in, ${locale}`);
    await expectNoSidewaysScroll(page);

    await askForCode(page, email);
    const code = page.locator('input[name="code"]');
    await expect(code).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("#main")).toContainText(email);
    await expectNoSeriousA11yViolations(page, `the code, ${locale}`);
    const digits = await codeFor(email);
    expect((await mailsTo(email))[0]?.Subject).toContain(brand.name);

    await code.fill(digits === "00000000" ? "00000001" : "00000000");
    await expect(page.locator('#main form [role="alert"]')).toContainText(
      words(auth.errors.invalid_email_code),
    );
    await code.fill(digits);
    await page.waitForURL((url) => url.pathname === "/onboarding", { timeout: 20_000 });
    await completeOnboardingViaUi(page);
    await page.waitForURL((url) => url.pathname === "/discover", { timeout: 20_000 });
  });

  test(`${locale}: somebody without an invite gets a friendly page, and no account is left`, async ({
    page,
  }) => {
    const email = address(`stranger.${locale}`);
    const before = await sent();
    await open(page, locale);
    await askForCode(page, email);
    const closed = page.getByTestId("signup-closed");
    await expect(closed).toContainText(words(auth.signIn.closedTitle), { timeout: 15_000 });
    // Focus moves to the heading of the new page.
    await expect(closed.getByRole("heading")).toBeFocused();
    await expectNoSeriousA11yViolations(page, `no invite, ${locale}`);
    expect(await sql("select id from auth.users where email = $1", [email])).toEqual([]);
    expect(await mailsTo(email)).toEqual([]);
    expect(await sent()).toBe(before);

    await closed.getByRole("button").click();
    await expect(page.locator('input[name="email"]')).toHaveValue(email);
  });

  test(`${locale}: a banned address reads what anybody whose code can't be sent reads`, async ({
    page,
  }) => {
    const email = address(`banned.${locale}`);
    const block = "phone_hash = private.identity_hash('email', $1)";
    await sql(
      "insert into private.phone_blocks (phone_hash, kind, reason) values (private.identity_hash('email', $1), 'email', 'banned')",
      [email],
    );
    try {
      // By invite only: the same page as for a stranger, which says where to ask.
      await open(page, locale);
      await askForCode(page, email);
      const closed = page.getByTestId("signup-closed");
      await expect(closed).toContainText(words(auth.signIn.closedTitle), { timeout: 15_000 });
      await expect(closed.getByTestId("contact-placeholder")).toBeVisible();
      await sql("update public.app_settings set public_signup = true");
      await closed.getByRole("button").click();
      await askForCode(page, email);
      await expect(page.locator('#main form [role="alert"]')).toContainText(
        words(auth.errors.email_failed).split("{contact}")[0]!.trim(),
        { timeout: 15_000 },
      );
      expect(await mailsTo(email)).toEqual([]);
    } finally {
      await sql("update public.app_settings set public_signup = false");
      await sql(`delete from private.phone_blocks where ${block}`, [email]);
    }
  });

  test(`${locale}: when the day's codes are used up the page says so, and members still sign in`, async ({
    page,
  }) => {
    const member = `invited.${locale}.${run}.${test.info().retry}@example.net`;
    const newcomer = address(`late.${locale}`);
    test.skip(
      (await sql("select id from auth.users where email = $1", [member])).length === 0,
      "needs the account of the first test",
    );
    await sql("select private.add_email_invite($1)", [newcomer]);
    await sql(
      "update public.app_settings set email_sends_per_day = $1::int, email_sends_kept_for_members = 5000",
      [(await sent()) + 1],
    );
    try {
      await open(page, locale);
      await askForCode(page, newcomer);
      await expect(page.locator('#main form [role="alert"]')).toContainText(
        words(auth.errors.email_day_limit_google),
        { timeout: 15_000 },
      );
      expect(await mailsTo(newcomer)).toEqual([]);

      await askForCode(page, member);
      const code = page.locator('input[name="code"]');
      await expect(code).toBeVisible({ timeout: 15_000 });
      await code.fill(await codeFor(member, 2));
      await page.waitForURL((url) => url.pathname === "/discover", { timeout: 20_000 });
    } finally {
      await sql(
        "update public.app_settings set email_sends_per_day = 90, email_sends_kept_for_members = 30",
      );
    }
  });
}
