import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  openPhoneForm,
  claimFreshSignupPhone,
  completeOnboardingViaUi,
  createFreshUser,
  deleteFreshUser,
  deleteUserByPhone,
  enterCodeViaUi,
  findUserIdByPhone,
  openSignIn,
  requestCodeViaUi,
  signInAs,
  signInFreshWithApi,
  signInWithApi,
  signInUrl,
  TEST_USERS,
  type FreshUser,
} from "../fixtures/auth";
import {
  adminClient,
  findPublicFamilyPlan,
  REMOTE_SKIP_REASON,
  REMOTE_TARGET,
} from "../fixtures/supabase";

type Catalog = {
  brand: { name: string };
  auth: {
    errors: Record<"invalid_code" | "invalid_phone" | "network" | "rate_limited", string>;
    countries: { pk: { invalid: string } };
    signIn: { otpHeading: string };
  };
  onboarding: { under18Title: string; under18Body: string };
  plan: { join: { signIn: string } };
};
const messagesDir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../packages/i18n/messages",
);
const catalog = (locale: "en" | "ur") =>
  JSON.parse(readFileSync(resolve(messagesDir, `${locale}.json`), "utf8")) as Catalog;
const en = catalog("en");
const ur = catalog("ur");
const withBrand = (text: string, c: Catalog) => text.replaceAll("{brand}", c.brand.name);

const pathOf = (page: Page) => new URL(page.url()).pathname;

// Staging smoke runs this file against a deployed URL (E2E_BASE_URL). The tests that call the local-stack
// fixtures (admin key, fresh users, route mocks on the local Auth URL) skip there; the UI-only ones still run.
test.describe("auth and onboarding", () => {
  test("new user: shared plan link -> sign up -> onboarding -> back on the same plan", async ({
    page,
  }) => {
    test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);
    const plan = await findPublicFamilyPlan();
    const planPath = `/p/${plan.id}`;
    const planHeading = page.getByRole("heading", { level: 1, name: plan.title });
    // A reserved test number with no account yet: the whole flow below is real (no faked calls).
    const { phone, national } = await claimFreshSignupPhone();
    try {
      // The shared link opens the real plan page without signing in.
      await page.goto(planPath);
      expect(pathOf(page)).toBe(planPath);
      await expect(planHeading).toBeVisible();

      // "Sign in to join" sends the visitor to sign-in with the plan as the return URL.
      await page.getByRole("link", { name: en.plan.join.signIn }).click();
      await page.waitForURL((url) => url.pathname === "/sign-in");
      expect(new URL(page.url()).searchParams.get("next")).toBe(planPath);
      await requestCodeViaUi(page, national);
      await expect(page.locator("#main form")).toContainText(
        withBrand(en.auth.signIn.otpHeading, en),
      );
      await enterCodeViaUi(page);

      await page.waitForURL((url) => url.pathname === "/onboarding");
      expect(new URL(page.url()).searchParams.get("next")).toBe(planPath);

      await completeOnboardingViaUi(page, {
        firstName: "Sana",
        lastInitial: "k",
        gender: "female",
      });
      await page.waitForURL((url) => url.pathname === planPath, { timeout: 20_000 });
      // Back on the same plan, now signed in: the page offers a real join action.
      await expect(planHeading).toBeVisible();
      await expect(page.getByRole("link", { name: en.plan.join.signIn })).toHaveCount(0);

      // The sign-in created a brand-new account, now onboarded.
      const userId = await findUserIdByPhone(phone);
      if (!userId) throw new Error(`no account was created for ${phone}`);
      const { data: profile } = await adminClient()
        .from("profiles")
        .select("first_name, last_initial, gender, is_18_confirmed, city_id")
        .eq("id", userId)
        .single();
      expect(profile).toMatchObject({
        first_name: "Sana",
        last_initial: "K",
        gender: "female",
        is_18_confirmed: true,
      });
      const { count } = await adminClient()
        .from("user_interests")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId);
      expect(count).toBe(3);

      // Onboarded now: protected routes open directly.
      await page.goto("/plans");
      expect(pathOf(page)).toBe("/plans");
    } finally {
      await deleteUserByPhone(phone);
    }
  });

  test("returning user signs in, lands on Discover and can sign out", async ({ page }) => {
    await signInAs(page, 5);
    expect(pathOf(page)).toBe("/discover");

    // Signed-in visitors skip the landing page and the sign-in page.
    await page.goto("/");
    expect(pathOf(page)).toBe("/discover");
    await page.goto(signInUrl("/plans"));
    expect(pathOf(page)).toBe("/plans");

    // Sign out (this session only), then protected routes ask for sign-in again.
    const res = await page.request.post("/auth/sign-out", { maxRedirects: 0 });
    expect(res.status()).toBe(303);
    await page.goto("/plans");
    expect(pathOf(page)).toBe("/sign-in");
  });

  test("under-18 is blocked and the profile is not completed", async ({ page, context }) => {
    test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);
    let user: FreshUser | undefined;
    try {
      user = await createFreshUser();
      await signInFreshWithApi(context, user);

      await page.goto("/discover");
      await page.waitForURL((url) => url.pathname === "/onboarding");

      await page.locator("#onb-isAdult button").nth(1).click(); // "No, I am under 18"
      const block = page.getByRole("alert").filter({
        hasText: withBrand(en.onboarding.under18Title, en),
      });
      await expect(block).toBeVisible();
      await expect(block).toContainText(en.onboarding.under18Body);
      await expect(page.locator("#onb-firstName")).toHaveCount(0);
      await expect(page.locator('#main form button[type="submit"]')).toBeDisabled();

      // Still not onboarded: the app keeps sending them back to onboarding.
      await page.goto("/plans");
      expect(pathOf(page)).toBe("/onboarding");
      const { data: profile } = await adminClient()
        .from("profiles")
        .select("first_name, is_18_confirmed")
        .eq("id", user.id)
        .single();
      expect(profile).toEqual({ first_name: null, is_18_confirmed: false });
    } finally {
      await deleteFreshUser(user);
    }
  });

  test("API sign-in helper gives a real session (for other specs)", async ({ page, context }) => {
    test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);
    await signInWithApi(context, 2);
    await page.goto("/plans");
    expect(pathOf(page)).toBe("/plans");
    await page.goto("/");
    expect(pathOf(page)).toBe("/discover");
  });

  test("protected routes keep the return URL; public routes stay open", async ({ page }) => {
    await page.goto("/plans?tab=going");
    expect(pathOf(page)).toBe("/sign-in");
    expect(new URL(page.url()).searchParams.get("next")).toBe("/plans?tab=going");

    await page.goto("/onboarding");
    expect(pathOf(page)).toBe("/sign-in");

    // Open redirects are dropped.
    await page.goto("/sign-in?next=https://evil.example/");
    expect(pathOf(page)).toBe("/sign-in");

    const landing = await page.goto("/");
    expect(landing?.status()).toBe(200);
    expect(pathOf(page)).toBe("/");
    await expect(page.locator(`a[href="/sign-in"]`).first()).toBeVisible();
  });

  test("a wrong code shows a human-readable error, with the resend timer running", async ({
    page,
  }) => {
    await openSignIn(page);
    await requestCodeViaUi(page, TEST_USERS[4].national);
    // Resend is disabled while the countdown runs (m:ss).
    const resend = page.locator("#main form button", { hasText: /\d:\d\d/ });
    await expect(resend).toBeDisabled();
    await enterCodeViaUi(page, "000000");
    await expect(page.locator('#main form [role="alert"]')).toContainText(
      en.auth.errors.invalid_code,
    );
  });

  test("OTP errors read naturally in Urdu (RTL)", async ({ page, context }) => {
    test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);
    await context.addCookies([{ name: "NEXT_LOCALE", value: "ur", url: localBase(page) }]);
    // Network failure and rate limit are simulated; the messages come from the ur catalog. Codes are
    // requested through the app's own route (W2.5: Turnstile and limits run there before Supabase).
    let mode: "network" | "rate" = "network";
    await page.route(
      (target) => target.pathname === "/auth/otp",
      (route) =>
        mode === "network"
          ? route.abort("internetdisconnected")
          : route.fulfill({
              status: 429,
              headers: { "content-type": "application/json", "retry-after": "60" },
              body: JSON.stringify({ ok: false, error: "rate_limited", retryAfter: 60 }),
            }),
    );
    await page.goto(signInUrl());
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

    await openPhoneForm(page);
    await page.locator('input[name="phone"]').fill("3001234567");
    await page.locator('#main form button[type="submit"]').click();
    await expect(page.locator('#main form [role="alert"]')).toContainText(ur.auth.errors.network);

    mode = "rate";
    await page.locator('#main form button[type="submit"]').click();
    await expect(page.locator('#main form [role="alert"]')).toContainText(
      ur.auth.errors.rate_limited,
    );

    await page.locator('input[name="phone"]').fill("12");
    await page.locator('#main form button[type="submit"]').click();
    await expect(page.locator('#main form [role="alert"]')).toContainText(
      // Pakistan is the only enabled country, so its own message is shown.
      withBrand(ur.auth.countries.pk.invalid, ur),
    );
  });
});

function localBase(page: Page): string {
  return new URL(page.url() === "about:blank" ? test.info().project.use.baseURL! : page.url())
    .origin;
}
