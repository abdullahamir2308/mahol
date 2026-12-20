import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { signInWithApi } from "../fixtures/auth";
import { findPublicFamilyPlanId } from "../fixtures/supabase";
import {
  cityBySlug,
  cleanup,
  createPlan,
  daysFromNow,
  joinAs,
  liveCategories,
  signIn,
  SKIP_REASON,
  SUPABASE_ENABLED,
  unique,
} from "./_w15/supabase";

/**
 * Initial JavaScript per route, measured on the running production build with apps/web/scripts/measure-bundle.mjs
 * (gzip level 6, every script the HTML loads, KiB). The numbers below are the budget in docs/ops.md §8.6 and
 * docs/design.md §2.7.4 (decision D-13, docs/DECISIONS.md); change all three together.
 *
 *   - HARD budgets, a product limit: `/` (the shell) 150 KB; `/sign-in`, `/discover` and `/p/[id]` 170 KB.
 *   - RATCHET, for signed-in routes that are still above their target (`/plans`, `/profile`, `/create`, `/p/[id]/chat`; `/onboarding`
 *     is not measured here): the size measured in W1.8 plus a little headroom. A ratchet only stops growth. Lower it
 *     as work lands, never raise it without a note in docs/qa/phase-1/defects.md. The target is 200 KB or less by Phase 2.
 *
 * Next 16 (app router) and React DOM alone are about 118 KB gzip, which is why the shell is not lower.
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);

const script = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../apps/web/scripts/measure-bundle.mjs",
);

/**
 * Route -> limit in KiB gzipped. `signedIn: false` routes are measured logged out, the others signed in.
 * `kind` says what the limit is: a product `hard` budget or a growth-only `ratchet`.
 */
const LIMITS = [
  { route: "/", limit: 150, kind: "hard", signedIn: false },
  { route: "/sign-in", limit: 170, kind: "hard", signedIn: false },
  { route: "/p/:plan", limit: 170, kind: "hard", signedIn: false },
  { route: "/discover", limit: 170, kind: "hard", signedIn: true },
  { route: "/plans", limit: 181, kind: "ratchet", signedIn: true },
  { route: "/profile", limit: 194, kind: "ratchet", signedIn: true },
  { route: "/create", limit: 238, kind: "ratchet", signedIn: true },
  // The chat room's own code is lazy-loaded (Supabase client, report sheet); the first page is server-rendered.
  { route: "/p/:plan/chat", limit: 195, kind: "ratchet", signedIn: true }, // W2.3: measured 192.2
] as const;

/** A plan the measured user (user 1) is an approved member of, so the chat route renders the room. */
async function chatPlanForMember(): Promise<{ id: string; remove: () => Promise<void> }> {
  const [admin, host, member] = await Promise.all([
    signIn("admin"),
    signIn("maleHost"),
    signIn("male"),
  ]);
  const city = await cityBySlug(admin.client, "islamabad");
  const [category] = await liveCategories(admin.client);
  const id = await createPlan({
    host,
    title: unique("E2E bundle chat"),
    cityId: city.id,
    categoryId: category!.id,
    startsAt: daysFromNow(3, 2),
    joinMode: "open",
    capacity: 6,
  });
  await joinAs(member, id);
  return { id, remove: () => cleanup(admin, [id]) };
}

test.describe("initial JS budget", () => {
  for (const { route, limit, kind, signedIn } of LIMITS) {
    test(`${route} loads at most ${limit} KB of JavaScript (gzip, ${kind})`, async ({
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
      const chat = route.endsWith("/chat") ? await chatPlanForMember() : null;
      const path = route.replace(":plan", chat?.id ?? (await findPublicFamilyPlanId()));
      const run = spawnSync(
        process.execPath,
        [script, "--url", baseURL!, "--route", path, "--budget", String(limit)],
        { env: { ...process.env, MEASURE_COOKIE: cookie }, encoding: "utf8", timeout: 60_000 },
      );
      await chat?.remove();
      const output = `${run.stdout}${run.stderr}`;
      // Also fails when the route redirected (for example to /sign-in): that would measure another page.
      expect(run.status, output).toBe(0);
      test.info().annotations.push({
        type: "initial JS",
        description: `${kind} ${limit} KB: ${output.split("\n").find((line) => line.startsWith("TOTAL")) ?? ""}`,
      });
    });
  }
});
