import { expect, test, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signInAs } from "../fixtures/auth";
import { publicSupabase } from "../fixtures/public-supabase";

test("landing page loads on a mobile viewport", async ({ page }) => {
  const response = await page.goto("/");
  expect(response?.ok()).toBe(true);
  await expect(page).toHaveTitle(/mahol/i);
  expect(page.viewportSize()?.width).toBeLessThanOrEqual(500);
});

test("/api/health reports status, version and the deployed commit", async ({ request }) => {
  const response = await request.get("/api/health");
  expect(response.ok()).toBe(true);
  expect(response.headers()["cache-control"]).toBe("no-store");

  const body = await response.json();
  expect(body).toEqual({
    status: "ok",
    version: expect.any(String),
    commit: expect.any(String),
  });
  // CI starts the server with GIT_COMMIT_SHA=<sha> and expects the same value back.
  if (process.env.E2E_EXPECT_COMMIT) expect(body.commit).toBe(process.env.E2E_EXPECT_COMMIT);
});

// Every other smoke test goes past the robot check with a secret header, so only this one sees a wrong key or an
// address that Cloudflare's widget doesn't allow. A robot may fail the check itself: other codes are no error here.
// A new deployment has an address of its own, which the widget doesn't know. So with E2E_SITE_URL the browser opens
// the address people use, and gets the pages of the deployment under test.
test.describe("robot check", () => {
  // page.route doesn't see what a service worker asks for: in a release that would come from the live site.
  test.use({ serviceWorkers: "block" });

  test("Cloudflare accepts the robot check's key on this address", async ({ page, baseURL }) => {
    const site = process.env.E2E_SITE_URL;
    if (site && baseURL) {
      await page.route(`${new URL(site).origin}/**`, async (route) => {
        const { pathname, search } = new URL(route.request().url());
        await route.fulfill({
          response: await route.fetch({ url: new URL(pathname + search, baseURL).href }),
        });
      });
    }
    await page.goto(site ? new URL("/sign-in", site).href : "/sign-in");
    const box = page.getByTestId("turnstile");
    await expect(box.locator("> *").first(), "no widget: is there a site key?").toBeAttached({
      timeout: 20_000,
    });
    // The answer to a wrong key comes within a second or two.
    await page.waitForTimeout(6_000);
    expect((await box.getAttribute("data-error")) ?? "", "Cloudflare's error code").not.toMatch(
      /^(1101\d\d|110200|400020|400021|400070)$/,
    );
  });
});

// ---- Supabase sends no e-mail that our own page didn't ask for (docs/runbooks/deploy.md, "Send Email hook") ----

const REFUSED = "email_refused: no_allowance";
/** Auth's own answers after which nothing was sent either. */
const NOTHING_SENT = new Set([
  "email_provider_disabled",
  "signup_disabled",
  "otp_disabled",
  "email_address_invalid",
  "over_request_rate_limit",
]);
/** An address that can't exist. */
const nobody = () => `gate-${randomUUID()}@mahol.invalid`;

async function expectNothingSent(answer: Awaited<ReturnType<APIRequestContext["post"]>>) {
  const body = (await answer.json().catch(() => ({}))) as { msg?: string; error_code?: string };
  expect(
    !answer.ok() && (body.msg === REFUSED || NOTHING_SENT.has(body.error_code ?? "")),
    `HTTP ${answer.status()} ${JSON.stringify(body)}`,
  ).toBe(true);
}

test("a direct call to Supabase for a code by e-mail sends nothing", async ({ page, request }) => {
  const { url, key } = await publicSupabase(page);
  await expectNothingSent(
    await request.post(`${url}/auth/v1/otp`, {
      headers: { apikey: key },
      data: { email: nobody(), create_user: true },
    }),
  );
});

// The call above is refused before Auth thinks of an e-mail, because the address is new. An address change by
// somebody who is signed in does reach the Send Email hook, so this proves that Auth and the function share the
// secret. Needs a test account: staging and local, not production.
test("a direct address change reaches the Send Email hook and is refused there", async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const { url, key } = await publicSupabase(page);
  const options = await request.post(`${url}/rest/v1/rpc/get_sign_in_options`, {
    headers: { apikey: key },
    data: {},
  });
  const { email_codes: on } = (await options.json()) as { email_codes?: boolean };
  test.skip(!on, "codes by e-mail are not switched on here");
  await signInAs(page, 4); // skips itself without the smoke secret on a deployed URL
  const cookies = (await page.context().cookies())
    .filter((cookie) => /^sb-.*-auth-token(\.\d+)?$/.test(cookie.name))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  const value = decodeURIComponent(cookies.map((cookie) => cookie.value).join(""));
  const { access_token: token } = JSON.parse(
    Buffer.from(value.replace(/^base64-/, ""), "base64url").toString("utf8"),
  ) as { access_token: string };
  await expectNothingSent(
    await request.put(`${url}/auth/v1/user`, {
      headers: { apikey: key, authorization: `Bearer ${token}` },
      data: { email: nobody() },
    }),
  );
});
