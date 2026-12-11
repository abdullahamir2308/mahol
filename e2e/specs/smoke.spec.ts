import { expect, test } from "@playwright/test";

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
