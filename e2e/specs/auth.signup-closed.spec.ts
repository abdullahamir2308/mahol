import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { openPhoneForm, signInAs, signInUrl } from "../fixtures/auth";

// Runs only in the "mobile-chrome-signup-closed" project: a server with public_signup OFF.
type Catalog = { brand: { name: string }; auth: { errors: { signup_closed: string } } };
const en = JSON.parse(
  readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../../packages/i18n/messages/en.json"),
    "utf8",
  ),
) as Catalog;

test.describe("sign-up closed (invite-only)", () => {
  test("a number without an account sees the invite-only message", async ({ page }) => {
    await page.goto(signInUrl());
    // Random number outside the seeded and reserved test ranges: no account, and no account is created.
    const national = `398${String(Math.floor(Math.random() * 10_000_000)).padStart(7, "0")}`;
    await openPhoneForm(page);
    await page.locator('input[name="phone"]').fill(national);
    await page.locator('#main form button[type="submit"]').click();
    await expect(page.locator('#main form [role="alert"]')).toContainText(
      en.auth.errors.signup_closed.replaceAll("{brand}", en.brand.name),
    );
    await expect(page.locator('input[name="code"]')).toHaveCount(0);
  });

  test("existing accounts can still sign in", async ({ page }) => {
    await signInAs(page, 3);
    expect(new URL(page.url()).pathname).toBe("/discover");
  });
});
