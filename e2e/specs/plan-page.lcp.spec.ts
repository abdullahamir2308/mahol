import { expect, test } from "@playwright/test";
import {
  cityBySlug,
  cleanup,
  createPlan,
  daysFromNow,
  liveCategories,
  signIn,
  SKIP_REASON,
  SUPABASE_ENABLED,
  unique,
  type Session,
} from "./_w15/supabase";

/**
 * Acceptance: the plan page paints its largest content in under 2.5 s on a mobile profile with 4G
 * throttling. Pixel 5 emulation comes from the Playwright project; the network and CPU limits below are the
 * Lighthouse "mobile, slow 4G" ones (1.6 Mbit/s down, 150 ms round trip, 4x slower CPU), which are stricter
 * than DevTools' "Fast 4G". Against `next start` + local Supabase; staging numbers come later.
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);

const BUDGET_MS = 2500;
const RUNS = 3;

let admin: Session;
let planId = "";

test.beforeAll(async () => {
  admin = await signIn("admin");
  const host = await signIn("maleHost");
  const city = await cityBySlug(admin.client, "islamabad");
  const [category] = await liveCategories(admin.client);
  planId = await createPlan({
    host,
    cityId: city.id,
    categoryId: category!.id,
    title: unique("E2E LCP"),
    startsAt: daysFromNow(3, 2),
    costPkr: 500,
  });
});

test.afterAll(async () => {
  if (planId) await cleanup(admin, [planId]);
});

test("plan page LCP is under 2.5 s on throttled 4G mobile", async ({
  browser,
  baseURL,
}, testInfo) => {
  // Warm the server (first request compiles nothing in production, but fills module and DB caches).
  await (await fetch(`${baseURL}/p/${planId}`)).text();

  const samples: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    // A fresh context per run: cold HTTP cache, like a first visit from a WhatsApp link.
    const context = await browser.newContext(testInfo.project.use);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
    });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

    await page.addInitScript(() => {
      (window as unknown as { __lcp: number }).__lcp = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries())
          (window as unknown as { __lcp: number }).__lcp = entry.startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
    });

    await page.goto(`/p/${planId}`, { waitUntil: "load" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForTimeout(1500); // let any later, larger paint show up
    samples.push(await page.evaluate(() => (window as unknown as { __lcp: number }).__lcp));
    await context.close();
  }

  samples.sort((a, b) => a - b);
  const median = samples[Math.floor(samples.length / 2)]!;
  const summary = `LCP samples (ms): ${samples.map(Math.round).join(", ")}; median ${Math.round(median)} (budget ${BUDGET_MS})`;
  process.stdout.write(`${summary}\n`);
  testInfo.annotations.push({ type: "lcp", description: summary });

  expect(median, summary).toBeGreaterThan(0);
  expect(median, summary).toBeLessThan(BUDGET_MS);
});
