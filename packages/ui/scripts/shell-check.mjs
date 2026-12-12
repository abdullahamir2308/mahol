#!/usr/bin/env node
/**
 * Real-browser check of the running app shell (start it first: `pnpm --filter @mahol/web build && pnpm --filter @mahol/web start`).
 *   node scripts/shell-check.mjs http://localhost:3000
 *
 * Verifies, in mobile Chromium: axe (WITH colour contrast) on every shell route in English and Urdu, the language
 * switcher (lang/dir flip, no JS needed), bottom-nav navigation and aria-current, the skip link, and that the
 * service worker serves the offline page when the network is gone. Saves shell-en.png / shell-ur.png.
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium } from "playwright";
import { MOBILE, PKG_ROOT } from "./lib/browser.mjs";

const base = process.argv[2] ?? "http://localhost:3000";
const out = join(PKG_ROOT, "__screenshots__");
mkdirSync(out, { recursive: true });
const axePath = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
const ROUTES = ["/discover", "/plans", "/create", "/notifications", "/profile"];

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) failures.push(message);
};

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
try {
  for (const locale of ["en", "ur"]) {
    const context = await browser.newContext({
      ...MOBILE,
      locale: locale === "ur" ? "ur-PK" : "en-US",
    });
    await context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: base }]);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

    for (const route of ROUTES) {
      await page.goto(base + route, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready);
      await page.addScriptTag({ path: axePath });
      const violations = await page.evaluate(
        async () => (await axe.run(document, { resultTypes: ["violations"] })).violations,
      );
      const blocking = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      check(
        blocking.length === 0,
        `[${locale}] axe ${route}: ${blocking.map((v) => `${v.id} ${v.nodes[0]?.html.slice(0, 80)}`).join("; ") || "no serious/critical violations (contrast on)"}`,
      );
      for (const v of violations.filter((x) => !blocking.includes(x)))
        console.warn(`     warn [${locale}] ${route}: ${v.impact} ${v.id}`);
    }

    await page.goto(base + "/discover", { waitUntil: "networkidle" });
    check(
      (await page.getAttribute("html", "lang")) === locale,
      `[${locale}] <html lang="${locale}">`,
    );
    check(
      (await page.getAttribute("html", "dir")) === (locale === "ur" ? "rtl" : "ltr"),
      `[${locale}] <html dir> is ${locale === "ur" ? "rtl" : "ltr"}`,
    );
    check(
      (await page.locator("nav a[aria-current='page']").count()) === 1,
      `[${locale}] exactly one bottom-nav item is current on /discover`,
    );

    // Bottom nav: tapping "My plans" (second item) navigates and moves aria-current.
    await page.locator("nav ul li a").nth(1).click();
    await page.waitForURL("**/plans");
    check(
      (await page.locator("nav a[aria-current='page']").getAttribute("href")) === "/plans",
      `[${locale}] nav click goes to /plans and marks it current`,
    );

    // The primary "+" is a 44px+ target.
    const plus = await page.locator("nav ul li a[href='/create']").boundingBox();
    check(
      Boolean(plus && plus.width >= 44 && plus.height >= 44),
      `[${locale}] "+" target is at least 44x44 (${plus?.width}x${plus?.height})`,
    );

    await page.goto(base + "/discover", { waitUntil: "networkidle" });
    await page.screenshot({ path: join(out, `shell-${locale}.png`) });

    // Skip link is the first tab stop and moves focus to <main>.
    await page.keyboard.press("Tab");
    check(
      await page.evaluate(() => document.activeElement?.getAttribute("href") === "#main"),
      `[${locale}] first Tab stop is the skip link`,
    );

    check(
      errors.length === 0,
      `[${locale}] no console or page errors${errors.length ? `: ${errors[0]}` : ""}`,
    );
    await context.close();
  }

  // Language switch: the form posts, the page comes back in the other language.
  {
    const context = await browser.newContext({ ...MOBILE, locale: "en-US" });
    const page = await context.newPage();
    await page.goto(base + "/discover", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /اردو/ }).click();
    await page.waitForFunction(() => document.documentElement.lang === "ur");
    check(
      (await page.getAttribute("html", "dir")) === "rtl",
      "language switcher: English -> Urdu sets lang=ur dir=rtl",
    );
    await page.reload({ waitUntil: "networkidle" });
    check(
      (await page.getAttribute("html", "lang")) === "ur",
      "language choice persists across reload (cookie)",
    );
    await page.getByRole("button", { name: /English/ }).click();
    await page.waitForFunction(() => document.documentElement.lang === "en");
    check(
      (await page.getAttribute("html", "dir")) === "ltr",
      "language switcher: Urdu -> English sets lang=en dir=ltr",
    );
    await context.close();
  }

  // Service worker: after the first load it controls the page, and navigation offline shows /offline.html.
  {
    const context = await browser.newContext({
      ...MOBILE,
      locale: "en-US",
      serviceWorkers: "allow",
    });
    const page = await context.newPage();
    await page.goto(base + "/discover", { waitUntil: "networkidle" });
    const registered = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      return Boolean(reg.active);
    });
    check(registered, "service worker registers and activates");
    await page.reload({ waitUntil: "networkidle" }); // now controlled
    await context.setOffline(true);
    await page.goto(base + "/plans").catch(() => undefined);
    const body = (await page.textContent("body")) ?? "";
    check(/You are offline/.test(body), "offline navigation shows the offline page (en)");
    check(/Try again/.test(body), "offline page has a retry button");
    await page.screenshot({ path: join(out, "offline-en.png") });
    await context.setOffline(false);
    await context.close();
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll shell checks passed.");
