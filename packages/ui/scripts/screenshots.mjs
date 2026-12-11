#!/usr/bin/env node
/**
 * Takes the RTL (and matching LTR) screenshots of PlanCard and the sign-up/host form, using Playwright
 * against the static Ladle build. Output: packages/ui/__screenshots__/*.png
 *
 *   pnpm --filter @mahol/ui stories:build && pnpm --filter @mahol/ui screenshots
 *
 * Rendering is deterministic: fixed clock (FIXED_NOW), fixed 390px mobile viewport at 2x, animations settled.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch, MOBILE, openStory, PKG_ROOT, serveLadle } from "./lib/browser.mjs";

const OUT = join(PKG_ROOT, "__screenshots__");
mkdirSync(OUT, { recursive: true });

const SHOTS = [
  ["components--plancard--rtl", "plan-card-rtl.png"],
  ["components--plancard--default", "plan-card-en.png"],
  ["components--plancard--long-text", "plan-card-long-text.png"],
  ["forms--sign-up-and-host--rtl", "form-rtl.png"],
  ["forms--sign-up-and-host--default", "form-en.png"],
  ["forms--sign-up-and-host--error", "form-error-en.png"],
  ["components--bottomnav--rtl", "bottom-nav-rtl.png"],
];

const server = await serveLadle();
const browser = await launch();
try {
  const context = await browser.newContext(MOBILE);
  const page = await context.newPage();
  for (const [id, file] of SHOTS) {
    await openStory(page, server.url, id);
    const frame = page.locator("[data-story-frame]").first();
    await frame.screenshot({ path: join(OUT, file), animations: "disabled" });
    console.log(`saved ${file}  (${id})`);
  }
} finally {
  await browser.close();
  await server.close();
}
