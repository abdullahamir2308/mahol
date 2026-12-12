import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { signInWithApi } from "../fixtures/auth";
import { findPublicFamilyPlanId } from "../fixtures/supabase";
import { SKIP_REASON, SUPABASE_ENABLED } from "./_w15/supabase";

/**
 * Initial JavaScript per route (docs/ops.md §8.6), measured on the running production build with
 * apps/web/scripts/measure-bundle.mjs (gzip level 6, every script the HTML loads, KiB).
 *
 * The product budget is 150 KB for the shell and for Discover and the plan page (design.md §2.7.4). Next 16's
 * app router and React DOM alone are about 118 KB, so these limits are a RATCHET: the numbers measured
 * in W1.8 plus a little headroom. They stop a route from growing and are meant to be lowered as work lands,
 * never raised without a note in docs/qa/phase-1/defects.md.
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);

const script = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../apps/web/scripts/measure-bundle.mjs",
);

/** Route -> limit in KiB gzipped. `public` routes are measured logged out, the others signed in. */
const LIMITS = [
  { route: "/", limit: 150, signedIn: false },
  { route: "/sign-in", limit: 162, signedIn: false },
  { route: "/p/:plan", limit: 162, signedIn: false },
  { route: "/discover", limit: 166, signedIn: true },
  { route: "/plans", limit: 181, signedIn: true },
  { route: "/profile", limit: 194, signedIn: true },
  { route: "/create", limit: 238, signedIn: true },
] as const;

test.describe("initial JS budget", () => {
  for (const { route, limit, signedIn } of LIMITS) {
    test(`${route} loads at most ${limit} KB of JavaScript (gzip)`, async ({
      browser,
      baseURL,
    }) => {
      let cookie = "";
      if (signedIn) {
        const context = await browser.newContext();
        await signInWithApi(context, 1);
        cookie = (await context.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
        await context.close();
      }
      const path = route.replace(":plan", await findPublicFamilyPlanId());
      const run = spawnSync(
        process.execPath,
        [script, "--url", baseURL!, "--route", path, "--budget", String(limit)],
        { env: { ...process.env, MEASURE_COOKIE: cookie }, encoding: "utf8", timeout: 60_000 },
      );
      const output = `${run.stdout}${run.stderr}`;
      // Also fails when the route redirected (for example to /sign-in): that would measure another page.
      expect(run.status, output).toBe(0);
      test.info().annotations.push({
        type: "initial JS",
        description: output.split("\n").find((line) => line.startsWith("TOTAL")) ?? "",
      });
    });
  }
});
