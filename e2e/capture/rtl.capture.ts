import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { devices, expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  createFreshUser,
  requestCodeViaUi,
  signInFreshWithApi,
  signInWithApi,
  TEST_USERS,
  type TestUserIndex,
} from "../fixtures/auth";
import { adminClient } from "../fixtures/supabase";
import { signIn } from "../specs/_w15/supabase";
import { insertReport, insertVerification } from "../specs/admin.support";
import { hoursFromNow, seedNotification, seedPlan, seededUserId } from "../specs/after.support";

/**
 * W2.7 RTL and Urdu rendering review of every screen on a Pixel 5 profile, in English and Urdu.
 * Saves docs/qa/phase-2/rtl/img/<screen>-<locale>.png and docs/qa/phase-2/rtl/results.json, which index.md is
 * written from. Not part of the e2e suite:
 *
 *   E2E_SUPABASE=1 CAPTURE_URL=http://localhost:3127 pnpm --filter @mahol/e2e exec \
 *     playwright test -c capture/playwright.capture.config.ts rtl
 *
 * Needs a production build against the local stack with the demo seed (public_signup on). It seeds its own
 * plans ("RTL ...") and removes them at the end. Besides the screenshots, every page is checked for
 * horizontal overflow, text clipped by a fixed-height box, squeezed icons, Urdu line-height below 1.7, and axe violations
 * (colour contrast on).
 */
const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "../../docs/qa/phase-2/rtl");
const IMG = join(OUT, "img");
const SCRATCH = process.env.RTL_SCRATCH;
// sharp ships with apps/web (next/image); used here only to shrink the saved PNGs.
const sharp = createRequire(join(HERE, "../../apps/web/package.json"))("sharp") as (
  input: Buffer,
) => { png(options: object): { toBuffer(): Promise<Buffer> } };
/** Checked and reviewed like every other screen, but a second state of a route that already has a screenshot. */
const SECONDARY = new Set([
  "sign-in-error",
  "plan-restricted",
  "plan-not-found",
  "share-unavailable",
  "discover-filtered",
  "discover-city-sheet",
  "plan-other",
  "plan-host",
  "plans-going",
  "plans-past",
  "after-member",
  "create-when",
  "create-spots",
  "create-audience",
  "create-review",
  "chat-message-sheet",
  "chat-locked",
  "report-sheet",
]);
const AXE = createRequire(join(HERE, "../../packages/ui/package.json")).resolve(
  "axe-core/axe.min.js",
);

type Locale = "en" | "ur";
type User = TestUserIndex | "fresh" | null;
interface Screen {
  id: string;
  group: string;
  route: (ctx: Ctx) => string;
  user: User;
  /** Full page (capped) instead of the first screen. */
  tall?: boolean;
  /** Runs after the page loaded, before the screenshot. */
  prepare?: (page: Page, locale: Locale, ctx: Ctx) => Promise<void>;
  note?: string;
}
interface Ctx {
  familyPlanId: string;
  womenPlanId: string;
  memberPlan: string;
  hostPlan: string;
  afterHostPlan: string;
  afterMemberPlan: string;
  strangerPlan: string;
  crewId: string;
  shareToken: string;
  userSix: string;
}

interface Finding {
  kind: "overflow-x" | "clipped" | "icon" | "line-height" | "axe" | "console" | "status";
  detail: string;
}
interface Result {
  id: string;
  group: string;
  route: string;
  locale: Locale;
  findings: Finding[];
  image: string;
}
const results: Result[] = [];
const RUN = Date.now().toString(36).slice(-4);
const seededPlanIds: string[] = [];
const cleanups: Array<() => Promise<void>> = [];

const pixel = devices["Pixel 5"];
// One CSS pixel per image pixel keeps the PNGs small (a Pixel 5 is 2.75x).
const MOBILE = { ...pixel, deviceScaleFactor: 1 };

const IGNORED_CONSOLE =
  /sentry|posthog|ingest|favicon|Failed to load resource: the server responded with a status of 4/i;

async function seed(): Promise<Ctx> {
  const admin = adminClient();
  const [u1, u5, u2] = await Promise.all([seededUserId(1), seededUserId(5), seededUserId(2)]);
  const people = await Promise.all(
    [6, 7, 8, 9, 10].map(async (n) => lookup(`+9230000000${String(n).padStart(2, "0")}`)),
  );
  const [p6, p7, p8, p9] = people as [string, string, string, string, string];

  // Plans live outside the demo window so they never clash with the seed.
  const memberPlan = await seedPlan({
    hostId: u5,
    title: `RTL Sunday cricket ${RUN}`,
    startsInHours: 52,
    endsInHours: 55,
    capacity: 8,
    members: [{ userId: u1 }, { userId: p6 }, { userId: p7 }],
  });
  const hostPlan = await seedPlan({
    hostId: u1,
    title: `RTL Chai and board games ${RUN}`,
    startsInHours: 76,
    endsInHours: 79,
    capacity: 6,
    members: [{ userId: p6 }],
  });
  // Pending requests and a waitlist entry for the host's requests screen.
  for (const [userId, status] of [
    [p7, "requested"],
    [p8, "requested"],
    [p9, "waitlisted"],
  ] as const) {
    const { error } = await admin.from("plan_members").insert({
      plan_id: hostPlan.id,
      user_id: userId,
      role: "member",
      status,
    });
    if (error) throw error;
  }
  const afterHostPlan = await seedPlan({
    hostId: u1,
    title: `RTL Hiking at Margalla ${RUN}`,
    startsInHours: -6,
    endsInHours: -3,
    capacity: 8,
    members: [{ userId: p6 }, { userId: p7 }, { userId: u5 }],
  });
  const afterMemberPlan = await seedPlan({
    hostId: u5,
    title: `RTL Gaming night ${RUN}`,
    startsInHours: -7,
    endsInHours: -4,
    capacity: 8,
    members: [
      { userId: u1, attended: true },
      { userId: p6, attended: true },
    ],
  });
  const strangerPlan = await seedPlan({
    hostId: u5,
    title: `RTL Chess in the park ${RUN}`,
    startsInHours: 30,
    endsInHours: 33,
    capacity: 8,
    members: [{ userId: p8 }],
  });
  seededPlanIds.push(
    memberPlan.id,
    hostPlan.id,
    afterHostPlan.id,
    afterMemberPlan.id,
    strangerPlan.id,
  );

  // Chat history.
  const say = async (sender: string, body: string, minutesAgo: number) => {
    const { error } = await admin.from("messages").insert({
      plan_id: memberPlan.id,
      sender_id: sender,
      body,
      created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    });
    if (error) throw error;
  };
  await say(u5, "Salam everyone! We meet at the main gate, bring water.", 200);
  await say(p6, "سلام! میں پندرہ منٹ پہلے پہنچ جاؤں گا۔", 150);
  await say(u1, "Sounds good. Can someone share the exact pitch location?", 90);
  await say(
    u5,
    "Ground number two, next to the café. A very long message without breaks to test wrapping: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    30,
  );
  await admin.from("messages").insert({
    plan_id: memberPlan.id,
    kind: "system",
    body: "member_joined",
    metadata: { user_id: p7, name: "Ali" },
  });

  // Notifications for user 1.
  const planTitle = memberPlan.title;
  await seedNotification({
    userId: u1,
    type: "request_approved",
    payload: { plan_id: memberPlan.id, plan_title: planTitle, actor_name: "Bilal" },
    createdAt: hoursFromNow(-1),
  });
  await seedNotification({
    userId: u1,
    type: "reminder_24h",
    payload: { plan_id: memberPlan.id, plan_title: planTitle },
    createdAt: hoursFromNow(-3),
  });
  await seedNotification({
    userId: u1,
    type: "request_received",
    payload: { plan_id: hostPlan.id, plan_title: hostPlan.title, actor_name: "Hamza" },
    createdAt: hoursFromNow(-5),
    readAt: hoursFromNow(-4),
  });
  await seedNotification({
    userId: u1,
    type: "plan_cancelled",
    payload: {
      plan_id: strangerPlan.id,
      plan_title: "ایک بہت لمبا اردو عنوان جو دو لائنوں میں جائے گا",
    },
    createdAt: hoursFromNow(-30),
  });

  // A crew for user 1.
  const { data: city } = await admin
    .from("cities")
    .select("id")
    .eq("is_live", true)
    .order("slug")
    .limit(1)
    .single();
  const { data: category } = await admin
    .from("categories")
    .select("id")
    .eq("is_live", true)
    .neq("slug", "womens-circles")
    .order("sort")
    .limit(1)
    .single();
  const { data: crew, error: crewError } = await admin
    .from("crews")
    .insert({
      name: `RTL Weekend crew ${RUN}`,
      category_id: category!.id,
      city_id: city!.id,
      owner_id: u1,
    })
    .select("id")
    .single();
  if (crewError) throw crewError;
  for (const [userId, role] of [
    [u1, "owner"],
    [p6, "member"],
    [p7, "member"],
    [u2, "member"],
  ] as const) {
    const { error } = await admin
      .from("crew_members")
      .insert({ crew_id: crew.id, user_id: userId, role });
    if (error) throw error;
  }
  cleanups.push(async () => {
    await admin.from("crews").delete().eq("id", crew.id);
  });

  // Admin queues.
  const report = await insertReport({
    reporterId: u1,
    targetType: "user",
    targetId: p6,
    reason: "harassment",
    details: "Sent unwanted messages after the plan.",
    ageHours: 20,
  });
  await insertReport({
    reporterId: p7,
    targetType: "plan",
    targetId: strangerPlan.id,
    reason: "spam",
    ageHours: 2,
  });
  const verification = await insertVerification(p8);
  cleanups.push(async () => {
    await admin.from("reports").delete().eq("id", report);
    await admin.from("host_verifications").delete().eq("id", verification.id);
    await admin.storage.from("host-verifications").remove(verification.paths);
  });

  // Public pages.
  const { data: family } = await admin
    .from("plans")
    .select("id")
    .eq("audience", "family")
    .eq("status", "published")
    .gt("starts_at", new Date().toISOString())
    .not("title", "like", "RTL %")
    .order("starts_at")
    .limit(1)
    .single();
  const { data: women } = await admin
    .from("plans")
    .select("id")
    .eq("audience", "women_only")
    .eq("status", "published")
    .gt("starts_at", new Date().toISOString())
    .limit(1)
    .single();

  const host = await signIn("maleHost");
  const { data: created, error: linkError } = await host.client.rpc("create_family_link", {
    p_plan_id: memberPlan.id,
  });
  if (linkError) throw linkError;
  const shareToken = (created as { token: string }[])[0]!.token;

  return {
    familyPlanId: family!.id,
    womenPlanId: women!.id,
    memberPlan: memberPlan.id,
    hostPlan: hostPlan.id,
    afterHostPlan: afterHostPlan.id,
    afterMemberPlan: afterMemberPlan.id,
    strangerPlan: strangerPlan.id,
    crewId: crew.id,
    shareToken,
    userSix: p6,
  };
}

async function lookup(phone: string): Promise<string> {
  const { findUserIdByPhone } = await import("../fixtures/auth");
  const id = await findUserIdByPhone(phone);
  if (!id) throw new Error(`no seeded user ${phone}`);
  return id;
}

const SCREENS: Screen[] = [
  // Logged out
  { id: "landing", group: "Public", route: () => "/", user: null, tall: true },
  { id: "sign-in", group: "Public", route: () => "/sign-in", user: null },
  {
    id: "sign-in-code",
    group: "Public",
    route: () => "/sign-in",
    user: null,
    note: "OTP step",
    prepare: async (page) => {
      await requestCodeViaUi(page, TEST_USERS[4].national);
    },
  },
  {
    id: "sign-in-error",
    group: "Public",
    route: () => "/sign-in",
    user: null,
    note: "wrong code",
    prepare: async (page) => {
      await requestCodeViaUi(page, TEST_USERS[4].national);
      await page.locator('input[name="code"]').fill("000000");
      await expect(page.locator('#main form [role="alert"]')).toBeVisible({ timeout: 15_000 });
    },
  },
  {
    id: "plan-public",
    group: "Public",
    route: (c) => `/p/${c.familyPlanId}`,
    user: null,
    tall: true,
  },
  { id: "plan-restricted", group: "Public", route: (c) => `/p/${c.womenPlanId}`, user: null },
  {
    id: "plan-not-found",
    group: "Public",
    route: () => "/p/00000000-0000-4000-8000-000000000000",
    user: null,
  },
  {
    id: "share-family",
    group: "Public",
    route: (c) => `/share/${c.shareToken}`,
    user: null,
    tall: true,
  },
  { id: "share-unavailable", group: "Public", route: () => "/share/not-a-token", user: null },
  { id: "offline", group: "Public", route: () => "/offline.html", user: null },
  // Onboarding
  { id: "onboarding", group: "Onboarding", route: () => "/onboarding", user: "fresh", tall: true },
  // Signed in (user 1)
  { id: "discover", group: "Browse", route: () => "/discover", user: 1, tall: true },
  {
    id: "discover-filtered",
    group: "Browse",
    route: () => "/discover?when=weekend&category=hiking",
    user: 1,
    note: "filters in the URL",
  },
  {
    id: "discover-city-sheet",
    group: "Browse",
    route: () => "/discover",
    user: 1,
    note: "city picker sheet",
    prepare: async (page) => {
      await page.locator("h1 button").first().click();
      await page.waitForTimeout(400);
    },
  },
  { id: "plan-member", group: "Plan", route: (c) => `/p/${c.memberPlan}`, user: 1, tall: true },
  { id: "plan-other", group: "Plan", route: (c) => `/p/${c.strangerPlan}`, user: 1, tall: true },
  { id: "plan-host", group: "Plan", route: (c) => `/p/${c.hostPlan}`, user: 1 },
  {
    id: "plans-hosting",
    group: "My plans",
    route: () => "/plans?tab=hosting",
    user: 1,
    tall: true,
  },
  { id: "plans-going", group: "My plans", route: () => "/plans?tab=going", user: 1, tall: true },
  { id: "plans-past", group: "My plans", route: () => "/plans?tab=past", user: 1 },
  {
    id: "requests",
    group: "My plans",
    route: (c) => `/plans/${c.hostPlan}/requests`,
    user: 1,
    tall: true,
  },
  {
    id: "after-host",
    group: "After the plan",
    route: (c) => `/plans/${c.afterHostPlan}/after`,
    user: 1,
    tall: true,
  },
  {
    id: "after-member",
    group: "After the plan",
    route: (c) => `/plans/${c.afterMemberPlan}/after`,
    user: 1,
    tall: true,
  },
  { id: "create-what", group: "Create", route: () => "/create", user: 1, tall: true },
  {
    id: "create-when",
    group: "Create",
    route: (c) => `/plans/${c.hostPlan}/edit`,
    user: 1,
    tall: true,
    prepare: async (page) => advanceCreate(page, 1),
  },
  {
    id: "create-spots",
    group: "Create",
    route: (c) => `/plans/${c.hostPlan}/edit`,
    user: 1,
    prepare: async (page) => advanceCreate(page, 2),
  },
  {
    id: "create-audience",
    group: "Create",
    route: (c) => `/plans/${c.hostPlan}/edit`,
    user: 1,
    prepare: async (page) => advanceCreate(page, 3),
  },
  {
    id: "create-review",
    group: "Create",
    route: (c) => `/plans/${c.hostPlan}/edit`,
    user: 1,
    tall: true,
    prepare: async (page) => advanceCreate(page, 4),
  },
  { id: "chat", group: "Chat", route: (c) => `/p/${c.memberPlan}/chat`, user: 1 },
  {
    id: "chat-message-sheet",
    group: "Chat",
    route: (c) => `/p/${c.memberPlan}/chat`,
    user: 1,
    note: "message options and report",
    prepare: async (page) => {
      await page
        .getByRole("button", { name: /(More options|مزید)/ })
        .first()
        .click();
      await page.waitForTimeout(400);
    },
  },
  { id: "chat-locked", group: "Chat", route: (c) => `/p/${c.strangerPlan}/chat`, user: 1 },
  {
    id: "notifications",
    group: "Notifications",
    route: () => "/notifications",
    user: 1,
    tall: true,
  },
  {
    id: "notification-settings",
    group: "Notifications",
    route: () => "/settings/notifications",
    user: 1,
    tall: true,
  },
  { id: "crews", group: "Crews", route: () => "/crews", user: 1 },
  { id: "crew", group: "Crews", route: (c) => `/crews/${c.crewId}`, user: 1, tall: true },
  { id: "profile", group: "Profile", route: () => "/profile", user: 1, tall: true },
  { id: "profile-public", group: "Profile", route: (c) => `/u/${c.userSix}`, user: 1 },
  { id: "safety", group: "Safety", route: () => "/settings/safety", user: 1, tall: true },
  { id: "verify", group: "Safety", route: () => "/verify", user: 1, tall: true },
  {
    id: "report-sheet",
    group: "Safety",
    route: (c) => `/p/${c.strangerPlan}`,
    user: 1,
    note: "report a plan",
    prepare: async (page) => {
      await page
        .getByRole("button", { name: /(Safety options|حفاظت کے اختیارات)/ })
        .first()
        .click();
      await page.waitForTimeout(300);
    },
  },
  // Admin (user 3)
  { id: "admin", group: "Admin", route: () => "/admin", user: 3, tall: true },
  { id: "admin-reports", group: "Admin", route: () => "/admin/reports", user: 3, tall: true },
  {
    id: "admin-verifications",
    group: "Admin",
    route: () => "/admin/verifications",
    user: 3,
    tall: true,
  },
  { id: "admin-users", group: "Admin", route: () => "/admin/users", user: 3 },
  { id: "admin-plans", group: "Admin", route: () => "/admin/plans", user: 3 },
  { id: "admin-ambassador", group: "Admin", route: () => "/admin/ambassador", user: 3, tall: true },
  {
    id: "admin-weekend",
    group: "Admin",
    route: () => "/admin/ambassador/weekend",
    user: 3,
    tall: true,
  },
  { id: "admin-bulk", group: "Admin", route: () => "/admin/ambassador/bulk", user: 3, tall: true },
  { id: "admin-audit", group: "Admin", route: () => "/admin/audit", user: 3 },
  { id: "admin-settings", group: "Admin", route: () => "/admin/settings", user: 3, tall: true },
];

/** Presses "Next" `steps` times (the edit page opens a finished plan, so every step is valid). */
async function advanceCreate(page: Page, steps: number): Promise<void> {
  const next = page.getByRole("button", { name: /^(Next|آگے)/ });
  for (let i = 0; i < steps; i++) {
    await next.click();
    await page.waitForTimeout(300);
  }
}

/** Runs inside the page. Returns findings only, never throws. */
function inspectPage(urdu: boolean): Array<Finding> {
  const found: Finding[] = [];
  const scrollW = document.documentElement.scrollWidth;
  if (scrollW > window.innerWidth + 1)
    found.push({
      kind: "overflow-x",
      detail: `page is ${scrollW}px wide in a ${window.innerWidth}px window`,
    });
  const name = (el: Element) =>
    `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}.${String(
      (el as HTMLElement).className || "",
    )
      .toString()
      .split(/\s+/)
      .slice(0, 3)
      .join(".")}`;
  const arabic = /[\u0600-\u06FF]/;
  const seen = new Set<string>();
  for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.display === "contents") continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    if (rect.width <= 1 || rect.height <= 1) continue; // sr-only
    if (el.classList.contains("sr-only")) continue; // the skip link: visually hidden until focused
    const text = (el.textContent ?? "").trim();
    // Text that spills out of a fixed-height box (clipped when the box hides overflow, overlapping when not).
    if (
      text &&
      el.clientHeight > 0 &&
      el.scrollHeight - el.clientHeight > 2 &&
      !["auto", "scroll"].includes(cs.overflowY) &&
      el.tagName !== "HTML" &&
      el.tagName !== "BODY" &&
      !cs.getPropertyValue("-webkit-line-clamp").match(/^\d/) &&
      cs.webkitLineClamp === "none"
    ) {
      const key = `clip:${name(el)}`;
      if (!seen.has(key)) {
        seen.add(key);
        found.push({
          kind: "clipped",
          detail: `${name(el)} content ${el.scrollHeight}px in a ${el.clientHeight}px box (${cs.overflowY}): "${text.slice(0, 40)}"`,
        });
      }
    }
    // A square icon squeezed out of shape (a flex item shrunk by padding: the notifications gear once rendered
    // 4px wide and 24px high inside a 44px link).
    if (
      el.tagName.toLowerCase() === "svg" &&
      /^0 0 (\d+) \1$/.test(el.getAttribute("viewBox") ?? "") &&
      Math.min(rect.width, rect.height) < Math.max(rect.width, rect.height) * 0.75
    ) {
      const key = `icon:${name(el)}`;
      if (!seen.has(key)) {
        seen.add(key);
        found.push({
          kind: "icon",
          detail: `${name(el)} renders ${Math.round(rect.width)}x${Math.round(rect.height)}px, expected a square`,
        });
      }
    }
    // Direct Urdu text below the required line height.
    if (urdu) {
      const own = Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? "")
        .join("")
        .trim();
      if (own && arabic.test(own) && el.closest("[lang=en]") === null) {
        const fs = parseFloat(cs.fontSize);
        const lh = cs.lineHeight === "normal" ? 1.2 * fs : parseFloat(cs.lineHeight);
        if (lh / fs < 1.69) {
          const key = `lh:${name(el)}`;
          if (!seen.has(key)) {
            seen.add(key);
            found.push({
              kind: "line-height",
              detail: `${name(el)} has line-height ${(lh / fs).toFixed(2)}: "${own.slice(0, 30)}"`,
            });
          }
        }
      }
    }
  }
  return found;
}

test.describe.configure({ mode: "serial" });
test.use({ ...MOBILE });

let ctx!: Ctx;

test.beforeAll(async () => {
  mkdirSync(IMG, { recursive: true });
  if (SCRATCH) mkdirSync(SCRATCH, { recursive: true });
  ctx = await seed();
});

test.afterAll(async () => {
  const admin = adminClient();
  if (seededPlanIds.length > 0) await admin.from("plans").delete().in("id", seededPlanIds);
  for (const run of cleanups) await run().catch(() => undefined);
  writeFileSync(join(OUT, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
});

async function open(
  context: BrowserContext,
  locale: Locale,
  user: User,
  base: string,
): Promise<void> {
  await context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: base }]);
  if (user === "fresh") await signInFreshWithApi(context, await freshUser());
  else if (user) await signInWithApi(context, user);
}

let fresh: Awaited<ReturnType<typeof createFreshUser>> | undefined;
async function freshUser() {
  fresh ??= await createFreshUser();
  return fresh;
}

for (const locale of ["en", "ur"] as const) {
  test.describe(`screens in ${locale}`, () => {
    for (const screen of SCREENS) {
      test(`${screen.id} (${locale})`, async ({ browser, baseURL }) => {
        test.setTimeout(90_000);
        let context: BrowserContext | undefined;
        try {
          context = await browser.newContext({
            ...MOBILE,
            locale: locale === "ur" ? "ur-PK" : "en-US",
            baseURL: baseURL!,
          });
          const page = await context.newPage();
          const consoleErrors: string[] = [];
          page.on("pageerror", (e) => consoleErrors.push(e.message));
          page.on("console", (m) => {
            if (m.type() === "error" && !IGNORED_CONSOLE.test(m.text()))
              consoleErrors.push(m.text());
          });
          await open(context, locale, screen.user, baseURL!);
          const route = screen.route(ctx);
          const response = await page.goto(route, { waitUntil: "load" });
          await page.evaluate(() => document.fonts.ready);
          await screen.prepare?.(page, locale, ctx);
          await page.waitForTimeout(700);

          const findings: Finding[] = [];
          const status = response?.status() ?? 0;
          if (status >= 500) findings.push({ kind: "status", detail: `HTTP ${status}` });
          const html = await page.evaluate(() => ({
            lang: document.documentElement.lang,
            dir: document.documentElement.dir,
          }));
          if (html.lang !== locale || html.dir !== (locale === "ur" ? "rtl" : "ltr"))
            findings.push({ kind: "status", detail: `html lang=${html.lang} dir=${html.dir}` });

          findings.push(...(await page.evaluate(inspectPage, locale === "ur")));

          await page.addScriptTag({ path: AXE });
          const axe = await page.evaluate(async () => {
            const r = await (
              window as unknown as {
                axe: {
                  run: (
                    c: Document,
                    o: object,
                  ) => Promise<{
                    violations: Array<{
                      id: string;
                      impact: string;
                      nodes: Array<{ html: string }>;
                    }>;
                  }>;
                };
              }
            ).axe.run(document, { resultTypes: ["violations"] });
            return r.violations.map((v) => ({
              id: v.id,
              impact: v.impact,
              html: v.nodes[0]?.html.slice(0, 100) ?? "",
              count: v.nodes.length,
            }));
          });
          for (const v of axe)
            findings.push({ kind: "axe", detail: `${v.impact} ${v.id} x${v.count}: ${v.html}` });
          for (const e of consoleErrors)
            findings.push({ kind: "console", detail: e.slice(0, 160) });

          const image = `img/${screen.id}-${locale}.png`;
          let raw: Buffer;
          if (screen.tall) {
            const height = await page.evaluate(() => document.documentElement.scrollHeight);
            raw = await page.screenshot({
              fullPage: true,
              clip: { x: 0, y: 0, width: MOBILE.viewport.width, height: Math.min(height, 1400) },
            });
          } else {
            raw = await page.screenshot();
          }
          // Every screen is written to the scratch folder for review; only the main screens (one per route) go
          // into the repo, as palette PNGs to keep the folder small.
          if (SCRATCH) writeFileSync(join(SCRATCH, `${screen.id}-${locale}.png`), raw);
          if (!SECONDARY.has(screen.id)) {
            writeFileSync(
              join(OUT, image),
              await sharp(raw)
                .png({ palette: true, quality: 70, effort: 10, compressionLevel: 9 })
                .toBuffer(),
            );
          }
          results.push({ id: screen.id, group: screen.group, route, locale, findings, image });
        } catch (error) {
          results.push({
            id: screen.id,
            group: screen.group,
            route: screen.route(ctx),
            locale,
            findings: [
              { kind: "status", detail: `capture failed: ${String(error).slice(0, 200)}` },
            ],
            image: "",
          });
        } finally {
          await context?.close();
        }
      });
    }
  });
}
