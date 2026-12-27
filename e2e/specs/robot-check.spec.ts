import { expect, test } from "@playwright/test";
import { openPhoneForm } from "../fixtures/auth";
import { REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";

/**
 * The robot check (Cloudflare Turnstile) on the sign-in page, with stand-ins for Cloudflare's script. That the
 * real one accepts our key and address is in smoke.spec.ts, what the server refuses in safety.spec.ts.
 */
test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);

test("a failed check blocks the request and says why", async ({ page }) => {
  // A stand-in for Cloudflare's script whose challenge always fails.
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js*", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.turnstile = {
        render: function (el, opts) { setTimeout(function () { opts["error-callback"] && opts["error-callback"]("600010"); }, 50); return "w1"; },
        reset: function () {}, remove: function () {}
      };`,
    }),
  );
  const otpCalls: unknown[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/auth/otp") otpCalls.push(req.postDataJSON());
  });
  await page.goto("/sign-in");
  await openPhoneForm(page);
  await page.locator('input[name="phone"]').fill("3000000001");
  await page.locator('#main form button[type="submit"]').click();
  await expect(page.locator('#main form [role="alert"]')).toContainText(
    "We couldn't confirm you're a person",
  );
  await expect(page.locator('input[name="code"]')).toHaveCount(0);
  // Only the reason goes to the server, for its log. Without a token it refuses (safety.spec.ts).
  expect(otpCalls).toEqual([
    { phone: "+923000000001", turnstileError: "600010", locale: expect.any(String) },
  ]);
});

test("a challenge comes into view on the tap, not before, and the form waits for it", async ({
  page,
}) => {
  // A stand-in that asks for a tap at once, and passes when the test calls `solve`.
  await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js*", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.turnstile = {
        render: function (el, opts) {
          el.innerHTML = '<div style="height:70px">challenge</div>';
          window.solve = function () { opts["after-interactive-callback"](); opts.callback("solved-token"); };
          opts["before-interactive-callback"]();
          return "w1";
        },
        reset: function () {}, remove: function () {}
      };`,
    }),
  );
  const bodies: { turnstileToken?: string }[] = [];
  await page.route("**/auth/otp", async (route) => {
    bodies.push(route.request().postDataJSON() as { turnstileToken?: string });
    await route.fulfill({ json: { ok: true } });
  });
  await page.setViewportSize({ width: 390, height: 420 });
  await page.goto("/sign-in");
  await openPhoneForm(page);
  const box = page.getByTestId("turnstile");
  await expect(box).toContainText("challenge");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('input[name="phone"]').fill("3000000001");
  await expect(box).not.toBeInViewport();

  await page.locator('input[name="phone"]').press("Enter");
  await expect(box).toBeInViewport();
  expect(bodies).toEqual([]);

  await page.evaluate(() => (window as unknown as { solve: () => void }).solve());
  await expect(page.locator('input[name="code"]')).toBeVisible();
  expect(bodies).toHaveLength(1);
  expect(bodies[0]!.turnstileToken).toBe("solved-token");
});
