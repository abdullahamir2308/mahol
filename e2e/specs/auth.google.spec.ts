import { expect, test, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createFreshUser, deleteFreshUser } from "../fixtures/auth";
import { expectNoSeriousA11yViolations } from "../fixtures/axe";
import { expectNoSidewaysScroll } from "../fixtures/layout";
import { anonClient } from "../fixtures/supabase";

/**
 * The Google button (Phase 2.6, R8), on a server that has a client id. Google's script is played by the spec, and
 * so is Supabase's answer to the proof: only Google can sign one that the local Auth accepts. The proof itself,
 * with a test key, goes through real Auth in apps/web/tests/send-email/sign-in.integration.test.ts.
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

interface Played {
  initialize: { client_id: string; nonce: string }[];
  render: { locale: string; width: number }[];
}
declare global {
  interface Window {
    __google: Played;
  }
}

/** What Google's script does, as far as our page can see: remembers its options and draws a button. */
const SCRIPT = `
  window.__google = window.__google || { initialize: [], render: [] };
  let options;
  window.google = { accounts: { id: {
    initialize(o) { options = o; window.__google.initialize.push({ client_id: o.client_id, nonce: o.nonce }); },
    renderButton(parent, o) {
      window.__google.render.push({ locale: o.locale, width: o.width });
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Google";
      button.style.cssText = "height:40px;border-radius:20px;border:1px solid #747775;background:#fff;color:#1f1f1f;width:" + o.width + "px";
      button.onclick = () => options.callback({ credential: "proof-of-" + options.nonce });
      parent.append(button);
    },
  } } };`;

/** What the browser refused because of our policy. Must stay empty. */
const refused: string[] = [];
const watch = (page: Page) =>
  page.on("console", (message) => {
    if (/Content[- ]Security[- ]Policy/i.test(message.text())) refused.push(message.text());
  });
test.beforeEach(() => void (refused.length = 0));
test.afterEach(() => expect(refused, "nothing of ours is blocked by the CSP").toEqual([]));

async function open(page: Page, locale = "en") {
  watch(page);
  const url = test.info().project.use.baseURL!;
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: locale, url }]);
  const loads: string[] = [];
  await page.route("https://accounts.google.com/**", (route) => {
    loads.push(route.request().url());
    return route.fulfill({ contentType: "text/javascript", body: SCRIPT });
  });
  await page.goto("/sign-in?next=/plans");
  return loads;
}

for (const locale of ["en", "ur"]) {
  test(`${locale}: Google comes first; its proof carries a one-time value and signs the person in`, async ({
    page,
  }) => {
    const user = await createFreshUser();
    try {
      const session = await anonClient().auth.signInWithPassword({
        phone: user.phone,
        password: user.password,
      });
      const asked: Record<string, string>[] = [];
      await page.route("**/auth/v1/token?grant_type=id_token", async (route) => {
        if (route.request().method() === "POST") asked.push(route.request().postDataJSON());
        await route.fulfill({
          headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
          json: session.data.session,
        });
      });
      const loads = await open(page, locale);
      const google = page.getByTestId("google-button").getByRole("button");
      await expect(google).toBeVisible();
      await expectNoSeriousA11yViolations(page, `sign-in with Google, ${locale}`);
      await expectNoSidewaysScroll(page);
      // Above the e-mail form.
      const top = async (selector: string) => (await page.locator(selector).boundingBox())!.y;
      expect(await top('[data-testid="google-button"]')).toBeLessThan(
        await top('input[name="email"]'),
      );
      await google.click();
      await page.waitForURL((url) => url.pathname === "/onboarding", { timeout: 20_000 });

      expect(loads).toEqual(["https://accounts.google.com/gsi/client"]);
      expect(asked).toHaveLength(1);
      const { nonce, id_token: proof, provider } = asked[0]!;
      expect(provider).toBe("google");
      // Google only ever sees the hash; Supabase gets the value and compares.
      expect(proof).toBe(`proof-of-${createHash("sha256").update(nonce!).digest("hex")}`);
    } finally {
      await deleteFreshUser(user);
    }
  });
}

test("each proof has its own one-time value, and every refusal has its words", async ({ page }) => {
  const { auth, brand } = catalog("en");
  const words = (text: string | undefined) => (text ?? "").replaceAll("{brand}", brand.name);
  let answer: { status: number; msg: string } = { status: 403, msg: "" };
  await page.route("**/auth/v1/token?grant_type=id_token", (route) =>
    route.fulfill({
      status: answer.status,
      headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
      json: { code: answer.status, error_code: "unknown", msg: answer.msg },
    }),
  );
  await open(page);
  const google = page.getByTestId("google-button").getByRole("button");
  for (const [msg, status, key] of [
    ["invalid_account", 400, "invalid_account"],
    ["email_not_accepted", 403, "email_not_accepted"],
    ["signup_limit", 429, "signup_limit"],
    ["Database error updating user", 500, "google_failed"],
  ] as const) {
    answer = { status, msg };
    await google.click();
    await expect(page.locator('#main [role="alert"]')).toHaveText(words(auth.errors[key]));
    // The new button is there before the next round.
    await expect(google).toHaveCount(1);
  }
  await expect
    .poll(() => page.evaluate(() => new Set(window.__google.initialize.map((o) => o.nonce)).size))
    .toBe(5);

  answer = { status: 403, msg: "signup_closed" };
  await google.click();
  await expect(page.getByTestId("signup-closed")).toContainText(words(auth.signIn.closedTitle));
});

test("inside another app: no Google, the e-mail code, and how to open the browser", async ({
  browser,
}) => {
  for (const locale of ["en", "ur"]) {
    const context = await browser.newContext({
      baseURL: test.info().project.use.baseURL,
      viewport: { width: 390, height: 844 },
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 380.0.0.28.109 (iPhone16,2; iOS 18_5)",
    });
    const page = await context.newPage();
    const loads = await open(page, locale);
    await expect(page.getByTestId("in-app-note")).toContainText(
      catalog(locale).auth.signIn.inAppTitle!,
    );
    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expect(page.getByTestId("google-button")).toHaveCount(0);
    await expectNoSeriousA11yViolations(page, `inside an app, ${locale}`);
    await expectNoSidewaysScroll(page);
    expect(loads).toEqual([]);
    await context.close();
  }
});

test("a blocked script is said, and the other ways still work", async ({ page }) => {
  await page.route("https://accounts.google.com/**", (route) => route.abort());
  await page.goto("/sign-in");
  await expect(page.locator('#main [role="alert"]')).toHaveText(
    catalog("en").auth.errors.google_unavailable!,
  );
  await expect(page.locator('input[name="email"]')).toBeVisible();
});

test("a visitor from abroad reads a note and isn't stopped", async ({ browser }) => {
  for (const [country, shown] of [
    ["GB", 1],
    ["PK", 0],
  ] as const) {
    const context = await browser.newContext({
      baseURL: test.info().project.use.baseURL,
      extraHTTPHeaders: { "x-vercel-ip-country": country },
    });
    const page = await context.newPage();
    await page.route("https://accounts.google.com/**", (route) =>
      route.fulfill({ contentType: "text/javascript", body: SCRIPT }),
    );
    await page.goto("/sign-in");
    await expect(page.locator('input[name="email"]')).toBeEnabled();
    await expect(page.getByTestId("abroad-note")).toHaveCount(shown);
    await context.close();
  }
});
