import { expect, test, type Page } from "@playwright/test";
import { signInWithApi } from "../fixtures/auth";
import { findPublicFamilyPlanId, REMOTE_TARGET } from "../fixtures/supabase";
import { SUPABASE_ENABLED } from "./_w15/supabase";

/**
 * W2.8 M1 security headers: enforced no-framing, nosniff, referrer and permissions policies on every
 * route, plus a static report-only Content-Security-Policy (no nonce, so prerendered and CDN-cached
 * pages carry the same policy; docs/DECISIONS.md 2026-12-22). The main pages must load with no CSP
 * violation (they would show up as report-only console errors and events).
 *
 * These run against a production build (`next build && next start`, see playwright.config.ts) or a
 * deployed URL, so they see the same caching as Vercel; `next dev` renders everything dynamically.
 */

test.describe("headers", () => {
  test("every page gets the enforced headers and a static report-only CSP (no nonce)", async ({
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
    const directive = (name: string) =>
      csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";
    expect(directive("default-src")).toBe("default-src 'self'");
    expect(directive("script-src")).toContain("'self'");
    expect(directive("script-src")).toContain("https://challenges.cloudflare.com");
    expect(directive("frame-src")).toContain("https://challenges.cloudflare.com");
    expect(directive("connect-src")).toContain("'self'");
    expect(directive("img-src")).toContain("'self'");
    expect(directive("object-src")).toBe("object-src 'none'");
    expect(directive("base-uri")).toBe("base-uri 'self'");
    expect(directive("form-action")).toBe("form-action 'self'");
    expect(directive("frame-ancestors")).toBe("frame-ancestors 'none'");
    // A nonce can't work on statically cached pages (it would be baked in at build time).
    expect(csp).not.toMatch(/nonce-|strict-dynamic/);
    expect(await first.text()).not.toContain("nonce=");
    // The same policy on every response, cached or not.
    const second = await request.get("/", { maxRedirects: 0 });
    expect(second.headers()["content-security-policy-report-only"]).toBe(csp);
    const signIn = await request.get("/sign-in", { maxRedirects: 0 });
    expect(signIn.headers()["content-security-policy-report-only"]).toBe(csp);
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
