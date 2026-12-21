import { expect, test, type Page } from "@playwright/test";
import { signInWithApi } from "../fixtures/auth";
import { findPublicFamilyPlanId, REMOTE_TARGET } from "../fixtures/supabase";
import { SUPABASE_ENABLED } from "./_w15/supabase";

/**
 * W2.8 M1 security headers: enforced no-framing, nosniff, referrer and permissions policies on every
 * route, plus a report-only Content-Security-Policy with a per-response nonce. The main pages must
 * load with no CSP violation (they would show up as report-only console errors and events).
 */

test.describe("headers", () => {
  test("every page gets the enforced headers and a report-only CSP with a fresh nonce", async ({
    request,
  }) => {
    const first = await request.get("/", { maxRedirects: 0 });
    const h = first.headers();
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["content-security-policy"]).toBe("frame-ancestors 'none'");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["permissions-policy"]).toContain("camera=()");
    expect(h["permissions-policy"]).toContain("geolocation=()");
    expect(h["permissions-policy"]).toContain("microphone=()");
    const csp = h["content-security-policy-report-only"] ?? "";
    const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
    expect(nonce).toBeTruthy();
    expect(csp).toContain("'strict-dynamic'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    // Next.js puts the nonce on its own scripts.
    expect(await first.text()).toContain(`nonce="${nonce}"`);
    const second = await request.get("/", { maxRedirects: 0 });
    expect(second.headers()["content-security-policy-report-only"]).not.toBe(csp);
  });

  test("API routes and redirects carry them too; the share page keeps no-referrer; /verify may use the camera", async ({
    request,
  }) => {
    const api = await request.get("/api/health");
    expect(api.headers()["x-content-type-options"]).toBe("nosniff");
    expect(api.headers()["x-frame-options"]).toBe("DENY");

    const share = await request.get("/share/not-a-real-token", { maxRedirects: 0 });
    expect(share.headers()["referrer-policy"]).toBe("no-referrer");
    expect(share.headers()["x-frame-options"]).toBe("DENY");

    const verify = await request.get("/verify", { maxRedirects: 0 });
    expect(verify.headers()["permissions-policy"]).toContain("camera=(self)");
    expect(verify.headers()["permissions-policy"]).toContain("microphone=()");
    const profile = await request.get("/profile", { maxRedirects: 0 });
    expect(profile.status()).toBe(307);
    expect(profile.headers()["permissions-policy"]).toContain("camera=()");
    expect(profile.headers()["content-security-policy-report-only"]).toContain(
      "default-src 'self'",
    );
  });
});

/** Records CSP violations (report-only ones included) from events and the console. */
async function watchCsp(page: Page): Promise<string[]> {
  const violations: string[] = [];
  await page.exposeFunction("__cspViolation", (v: string) => violations.push(v));
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __cspViolation(v: string): void }).__cspViolation(
        `${e.violatedDirective} ${e.blockedURI}`,
      );
    });
  });
  page.on("console", (message) => {
    if (/Content[- ]Security[- ]Policy/i.test(message.text())) violations.push(message.text());
  });
  return violations;
}

/** Loads a page and gives lazy scripts (Turnstile, analytics, Realtime) a moment to run. */
async function settle(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("load");
  await page.waitForTimeout(1_500);
}

test.describe("no CSP violations", () => {
  test("public pages: landing and sign-in (Turnstile)", async ({ page }) => {
    const violations = await watchCsp(page);
    await settle(page, "/");
    await settle(page, "/sign-in");
    expect(violations).toEqual([]);
  });

  test("signed-in pages: discover, a plan, profile, safety settings", async ({ page }) => {
    test.skip(!SUPABASE_ENABLED || Boolean(REMOTE_TARGET), "needs the local Supabase stack");
    test.setTimeout(90_000);
    const violations = await watchCsp(page);
    await signInWithApi(page.context(), 1);
    const planId = await findPublicFamilyPlanId();
    for (const path of ["/discover", `/p/${planId}`, "/profile", "/settings/safety"]) {
      await settle(page, path);
    }
    expect(violations).toEqual([]);
  });
});
