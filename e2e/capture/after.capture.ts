import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { requestCodeViaUi } from "../fixtures/auth";
import { loginInBrowser, signIn, type UserKey } from "../specs/_w15/supabase";

/**
 * AFTER screenshots for the visual direction v2 review (docs/design-refs/after/), with the same
 * names, screens and viewports as before/: mobile 390x844 at DPR 2, mobile full pages at DPR 1,
 * desktop 1440x900 at DPR 1. JPEG quality 75. Run against the demo seed:
 *   E2E_SUPABASE=1 CAPTURE_URL=http://localhost:3122 playwright test -c capture/playwright.capture.config.ts after
 */
const OUT = join(dirname(fileURLToPath(import.meta.url)), "../../docs/design-refs/after");

type View = "mobile" | "mobile-full" | "desktop" | "desktop-full";

async function open(
  browser: Browser,
  baseURL: string,
  view: View,
  opts: { user?: UserKey; locale?: "en" | "ur" } = {},
): Promise<{ context: BrowserContext; page: Page }> {
  const desktop = view.startsWith("desktop");
  const context = await browser.newContext({
    viewport: desktop ? { width: 1440, height: 900 } : { width: 390, height: 844 },
    deviceScaleFactor: view === "mobile" ? 2 : 1,
    isMobile: !desktop,
    hasTouch: !desktop,
    reducedMotion: "reduce",
  });
  if (opts.user) await loginInBrowser(context, await signIn(opts.user), baseURL);
  await context.addCookies([{ name: "NEXT_LOCALE", value: opts.locale ?? "en", url: baseURL }]);
  return { context, page: await context.newPage() };
}

async function shoot(page: Page, name: string, full: boolean): Promise<void> {
  // Let lazy covers load: scroll through the page, then back to the top.
  if (full) {
    await page.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += 600) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 120));
      }
      window.scrollTo(0, 0);
    });
  }
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(500);
  await page.screenshot({
    path: join(OUT, `${name}.jpg`),
    type: "jpeg",
    quality: 75,
    fullPage: full,
  });
}

async function capture(
  browser: Browser,
  baseURL: string,
  name: string,
  path: string,
  view: View,
  opts: { user?: UserKey; locale?: "en" | "ur"; before?: (page: Page) => Promise<void> } = {},
): Promise<void> {
  const { context, page } = await open(browser, baseURL, view, opts);
  await page.goto(path, { waitUntil: "networkidle" });
  if (opts.before) await opts.before(page);
  await shoot(page, name, view.endsWith("full"));
  await context.close();
}

test("after screenshots", async ({ browser, baseURL }) => {
  test.setTimeout(600_000);
  mkdirSync(OUT, { recursive: true });
  const base = baseURL!;

  // Plans to show, from the demo seed (RLS applies to each viewer).
  const male = await signIn("male");
  const maleHost = await signIn("maleHost");
  const upcoming = () =>
    male.client
      .from("plans")
      .select("id, audience, host_id, spots_taken, capacity, cover_preset")
      .eq("status", "published")
      .gt("starts_at", new Date().toISOString())
      .order("starts_at");
  const { data: visible } = await upcoming();
  const family = visible!.find(
    (p) => p.audience === "family" && p.cover_preset && p.spots_taken < p.capacity,
  )!;
  const { data: memberships } = await male.client
    .from("plan_members")
    .select("plan_id")
    .eq("user_id", male.userId)
    .eq("status", "approved");
  const memberOf = new Set((memberships ?? []).map((m) => m.plan_id));
  const asMember = visible!.find((p) => memberOf.has(p.id) && p.host_id !== male.userId)!;
  const nonMember = visible!.find(
    (p) => !memberOf.has(p.id) && p.audience === "men_only" && p.spots_taken < p.capacity,
  )!;
  const { data: hosted } = await maleHost.client
    .from("plans")
    .select("id")
    .eq("host_id", maleHost.userId)
    .eq("status", "published")
    .gt("starts_at", new Date().toISOString())
    .order("starts_at")
    .limit(1);
  const female = await signIn("female");
  const { data: womenOnly } = await female.client
    .from("plans")
    .select("id")
    .eq("audience", "women_only")
    .eq("status", "published")
    .gt("starts_at", new Date().toISOString())
    .order("starts_at")
    .limit(1);
  const hostPlan = hosted![0]!.id;
  const womenPlan = womenOnly![0]!.id;

  const otp = async (page: Page) => requestCodeViaUi(page, "3000000001");
  const pickSports = async (page: Page) => {
    await page.getByRole("button", { name: "Sports", exact: true }).first().click();
    await page.waitForTimeout(400);
  };

  const shots: [string, string, View, Parameters<typeof capture>[5]?][] = [
    ["mobile-landing-en", "/", "mobile"],
    ["mobile-landing-en-full", "/", "mobile-full"],
    ["mobile-landing-ur", "/", "mobile", { locale: "ur" }],
    ["mobile-landing-ur-full", "/", "mobile-full", { locale: "ur" }],
    ["desktop-landing-en", "/", "desktop"],
    ["desktop-landing-en-full", "/", "desktop-full"],
    ["desktop-landing-ur", "/", "desktop", { locale: "ur" }],
    ["desktop-landing-ur-full", "/", "desktop-full", { locale: "ur" }],
    ["mobile-sign-in", "/sign-in", "mobile"],
    ["mobile-sign-in-otp", "/sign-in", "mobile", { before: otp }],
    ["desktop-sign-in", "/sign-in", "desktop"],
    ["desktop-sign-in-otp", "/sign-in", "desktop", { before: otp }],
    ["mobile-discover", "/discover", "mobile", { user: "male" }],
    ["mobile-discover-full", "/discover", "mobile-full", { user: "male" }],
    ["desktop-discover", "/discover", "desktop", { user: "male" }],
    ["desktop-discover-full", "/discover", "desktop-full", { user: "male" }],
    ["mobile-plan-family-logged-out", `/p/${family.id}`, "mobile"],
    ["mobile-plan-family-logged-out-ur", `/p/${family.id}`, "mobile", { locale: "ur" }],
    ["desktop-plan-family-logged-out", `/p/${family.id}`, "desktop"],
    ["desktop-plan-family-logged-out-ur", `/p/${family.id}`, "desktop", { locale: "ur" }],
    ["mobile-plan-women-only-logged-out", `/p/${womenPlan}`, "mobile"],
    ["desktop-plan-women-only-logged-out", `/p/${womenPlan}`, "desktop"],
    ["mobile-plan-women-only-as-man", `/p/${womenPlan}`, "mobile", { user: "male" }],
    ["mobile-plan-member", `/p/${asMember.id}`, "mobile", { user: "male" }],
    ["mobile-plan-member-full", `/p/${asMember.id}`, "mobile-full", { user: "male" }],
    ["desktop-plan-member", `/p/${asMember.id}`, "desktop", { user: "male" }],
    ["mobile-plan-non-member", `/p/${nonMember.id}`, "mobile", { user: "male" }],
    ["mobile-plan-host", `/p/${hostPlan}`, "mobile", { user: "maleHost" }],
    ["mobile-plan-host-full", `/p/${hostPlan}`, "mobile-full", { user: "maleHost" }],
    ["mobile-create", "/create", "mobile", { user: "male", before: pickSports }],
    ["desktop-create", "/create", "desktop", { user: "male", before: pickSports }],
    ["mobile-plans", "/plans", "mobile", { user: "maleHost" }],
    ["mobile-requests", `/plans/${hostPlan}/requests`, "mobile", { user: "maleHost" }],
    ["mobile-profile", "/profile", "mobile", { user: "male" }],
    ["mobile-public-profile", `/u/${maleHost.userId}`, "mobile", { user: "male" }],
    ["mobile-notifications", "/notifications", "mobile", { user: "male" }],
  ];
  for (const [name, path, view, opts] of shots) {
    await capture(browser, base, name, path, view, opts);
  }
});
