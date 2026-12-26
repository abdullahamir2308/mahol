#!/usr/bin/env node
/**
 * Reads the public Supabase key from a deployed site (fixtures/public-supabase.ts) and masks it in the log.
 * As a command, for a GitHub job: writes SUPABASE_PUBLISHABLE_KEY for the steps after it (load-smoke.yml).
 *
 *   BASE_URL=https://... node e2e/scripts/deployed-supabase.mjs
 *
 * Env: BASE_URL, GITHUB_ENV, VERCEL_AUTOMATION_BYPASS_SECRET (sent to that site only), CHROME_PATH.
 */
import { chromium } from "@playwright/test";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { publicSupabase } from "../fixtures/public-supabase.ts";

export async function deployedSupabase(base) {
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  const { origin } = new URL(base);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    const page = await browser.newPage();
    if (bypass) {
      await page.route(
        (url) => url.origin === origin,
        (route) =>
          route.continue({
            headers: { ...route.request().headers(), "x-vercel-protection-bypass": bypass },
          }),
      );
    }
    return await publicSupabase(page, new URL("/sign-in", origin).href);
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { key } = await deployedSupabase(process.env.BASE_URL);
  appendFileSync(process.env.GITHUB_ENV, `SUPABASE_PUBLISHABLE_KEY=${key}\n`);
  console.log("Read the site's public Supabase key. It is masked in this log.");
}
