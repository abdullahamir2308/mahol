/**
 * Phase 2.6: somebody who signed in and doesn't finish onboarding, or is under 18, can sign out, download their
 * data and delete the account on that same page; no other signed-in page opens for them. English and Urdu,
 * checked with axe. The account has an e-mail address, as after Google or a code by e-mail.
 */
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createFreshUser, deleteFreshUser, type FreshUser } from "../fixtures/auth";
import { expectNoSeriousA11yViolations } from "../fixtures/axe";
import { adminClient, REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";
import { openAs, pathOf } from "./g4.support";
import { hydrated } from "./_w15/hydration";

test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);

type Catalog = {
  auth: { signOut: string };
  onboarding: { exit: { heading: string }; under18Body: string; submit: string };
  safety: { data: { delete: { title: string; word: string; done: { title: string } } } };
};
const messages = (locale: string) =>
  JSON.parse(
    readFileSync(
      resolve(
        dirname(fileURLToPath(import.meta.url)),
        `../../packages/i18n/messages/${locale}.json`,
      ),
      "utf8",
    ),
  ) as Catalog;

const accountExists = async (id: string) =>
  (await adminClient().auth.admin.getUserById(id)).data.user !== null;

for (const locale of ["en", "ur"] as const) {
  test.describe(`onboarding not finished (${locale})`, () => {
    const t = messages(locale);
    let user: FreshUser;

    test.beforeEach(async ({ context }) => {
      user = await createFreshUser(locale);
      await openAs(context, user, { baseURL: test.info().project.use.baseURL!, locale });
      // Afterwards: an account with an address has no password to sign in with.
      const { error } = await adminClient().auth.admin.updateUserById(user.id, {
        email: `exit.${user.national}@example.pk`,
        email_confirm: true,
      });
      if (error) throw error;
    });
    test.afterEach(async () => {
      if (await accountExists(user.id)) await deleteFreshUser(user);
    });

    const open = async (page: Page) => {
      // Any signed-in page leads here, settings included.
      await page.goto("/settings/safety");
      await page.waitForURL((url) => url.pathname === "/onboarding");
      await hydrated(page.locator("#onb-isAdult button").first());
    };

    test("under 18: told kindly, nothing to send, and the account can be deleted at once", async ({
      page,
    }) => {
      await open(page);
      await page.locator("#onb-isAdult button").nth(1).click();
      await expect(page.getByText(t.onboarding.under18Body)).toBeVisible();
      await expect(page.getByRole("button", { name: t.onboarding.submit })).toHaveCount(0);
      await expectNoSeriousA11yViolations(page, `onboarding, under 18 (${locale})`);

      await page.getByTestId("delete-account").click();
      const dialog = page.getByRole("dialog", { name: t.safety.data.delete.title });
      await dialog.getByTestId("delete-account-confirmation").fill(t.safety.data.delete.word);
      await dialog.getByTestId("confirm-delete-account").click();
      await expect(page).toHaveURL(/\/auth\/account-deleted$/);
      await expect(page.getByTestId("account-deleted")).toContainText(
        t.safety.data.delete.done.title,
      );
      expect(await accountExists(user.id)).toBe(false);
    });

    test("not now: download the data, sign out, and the account is still there", async ({
      page,
    }) => {
      await open(page);
      const exit = page.getByTestId("account-exit");
      await expect(
        exit.getByRole("heading", { name: t.onboarding.exit.heading, exact: true }),
      ).toBeVisible();
      await expectNoSeriousA11yViolations(page, `onboarding (${locale})`);

      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByTestId("download-my-data").click(),
      ]);
      const doc = JSON.parse(readFileSync((await download.path())!, "utf8"));
      expect(doc.profile).toMatchObject({
        id: user.id,
        email: `exit.${user.national}@example.pk`,
      });
      expect(doc.invites).toEqual([]);
      expect(pathOf(page)).toBe("/onboarding");

      await exit.getByRole("button", { name: t.auth.signOut }).click();
      await page.waitForURL((url) => url.pathname !== "/onboarding");
      await page.goto("/settings/safety");
      await page.waitForURL((url) => url.pathname === "/sign-in");
      expect(await accountExists(user.id)).toBe(true);
    });
  });
}
