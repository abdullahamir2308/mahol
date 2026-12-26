import {
  expect,
  test,
  type APIResponse,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import {
  completeOnboardingViaUi,
  createFreshUser,
  deleteFreshUser,
  signInAs,
  signInFreshWithApi,
  signInWithApi,
} from "../fixtures/auth";
import { adminClient, REMOTE_TARGET } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import {
  cityBySlug,
  cleanup,
  createPlan,
  daysFromNow,
  joinAs,
  liveCategories,
  loginInBrowser,
  signIn,
  SUPABASE_ENABLED,
  unique,
  type Session,
} from "./_w15/supabase";
import { insertReport, insertVerification, removeVerificationFiles } from "./admin.support";

/**
 * Security headers (W2.8 M1, enforced in Phase 2.5 G2): no framing, nosniff, referrer and permissions
 * policies on every route, plus ONE enforced, static Content-Security-Policy (no nonce, so prerendered
 * and CDN-cached pages carry the same policy; docs/DECISIONS.md 2026-12-22) that also holds
 * `frame-ancestors`. Then proof that the policy blocks what it should (an injected script from an
 * unlisted host) and that nothing the product does is blocked: public pages in both languages, every
 * signed-in screen, the admin console, /verify uploads, chat over the Realtime websocket, Turnstile and
 * the service worker.
 *
 * These run against a production build (`next build && next start`, see playwright.config.ts) or a
 * deployed URL (the staging smoke run, where a failure rolls the deploy back), so they see the same
 * caching as Vercel; `next dev` renders everything dynamically. Against a deployed URL the tests that
 * need the local Supabase stack skip themselves; the rest use the staging test numbers.
 *
 * Fast rollback (docs/runbooks/rollback.md): a deployment built with CSP_MODE=report-only sends the same
 * policy as report-only plus an enforced `frame-ancestors`. Only a deployed URL may be in that shape
 * (the smoke run must pass on the rollback deployment, or the rollback would undo itself); local and CI
 * builds must always enforce.
 */

const POLICY_KEY = "content-security-policy";
const REPORT_ONLY_KEY = "content-security-policy-report-only";
const FRAME_ANCESTORS = "frame-ancestors 'none'";
const TURNSTILE = "https://challenges.cloudflare.com";

const valuesOf = (response: APIResponse, name: string): string[] =>
  response
    .headersArray()
    .filter((header) => header.name.toLowerCase() === name)
    .map((header) => header.value);

const directive = (policy: string, name: string) =>
  policy.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

interface CspShape {
  /** The full policy, wherever it is delivered. */
  policy: string;
  /** True only on a deployed URL built with CSP_MODE=report-only (the documented rollback). */
  rollback: boolean;
}

/**
 * Reads the CSP of a response and asserts its shape: exactly one enforced header holding the whole
 * policy including frame-ancestors (no second, separate header), or, on a deployed URL only, the
 * documented rollback shape.
 */
function cspShapeOf(response: APIResponse): CspShape {
  const enforced = valuesOf(response, POLICY_KEY);
  const reportOnly = valuesOf(response, REPORT_ONLY_KEY);
  if (REMOTE_TARGET && reportOnly.length === 1 && enforced.length === 1) {
    expect(enforced[0], "rollback shape: only frame-ancestors is enforced").toBe(FRAME_ANCESTORS);
    test.info().annotations.push({
      type: "csp-rollback",
      description: "CSP_MODE=report-only deployment: the policy is NOT being enforced",
    });
    return { policy: reportOnly[0]!, rollback: true };
  }
  expect(enforced, "exactly one enforced Content-Security-Policy header").toHaveLength(1);
  expect(reportOnly, "no report-only header while enforcing").toHaveLength(0);
  const policy = enforced[0]!;
  expect(policy, "frame-ancestors is merged into the one policy").toContain(FRAME_ANCESTORS);
  expect(policy.startsWith("default-src 'self'; ")).toBe(true);
  return { policy, rollback: false };
}

test.describe("headers", () => {
  test("every page gets the enforced headers and one static, enforced CSP (no nonce)", async ({
    request,
  }) => {
    const first = await request.get("/", { maxRedirects: 0 });
    const h = first.headers();
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["permissions-policy"]).toContain("camera=()");
    expect(h["permissions-policy"]).toContain("geolocation=()");
    expect(h["permissions-policy"]).toContain("microphone=()");

    const { policy } = cspShapeOf(first);
    expect(directive(policy, "default-src")).toBe("default-src 'self'");
    expect(directive(policy, "script-src")).toContain("'self'");
    expect(directive(policy, "script-src")).toContain(TURNSTILE);
    expect(directive(policy, "frame-src")).toContain(TURNSTILE);
    // Google's sign-in button: one path of accounts.google.com, never the whole host.
    for (const name of ["script-src", "frame-src", "connect-src", "style-src"]) {
      const google = directive(policy, name)
        .split(" ")
        .filter((source) => source.includes("google"));
      expect(google.length, name).toBeGreaterThan(0);
      for (const source of google) {
        expect(source, name).toMatch(/^https:\/\/accounts\.google\.com\/gsi\//);
      }
    }
    expect(directive(policy, "connect-src")).toContain("'self'");
    expect(directive(policy, "img-src")).toContain("'self'");
    expect(directive(policy, "object-src")).toBe("object-src 'none'");
    expect(directive(policy, "base-uri")).toBe("base-uri 'self'");
    expect(directive(policy, "form-action")).toBe("form-action 'self'");
    expect(directive(policy, "frame-ancestors")).toBe(FRAME_ANCESTORS);
    // The production policy has no eval: only `next dev` needs it.
    expect(policy).not.toContain("unsafe-eval");
    // A nonce can't work on statically cached pages (it would be baked in at build time).
    expect(policy).not.toMatch(/nonce-|strict-dynamic/);
    expect(await first.text()).not.toContain("nonce=");

    // The same policy on every response, cached or not, public pages included.
    for (const path of ["/", "/sign-in", "/terms", "/privacy", "/guidelines"]) {
      expect(cspShapeOf(await request.get(path, { maxRedirects: 0 })).policy, path).toBe(policy);
    }
  });

  test("API routes, redirects and the service worker carry them too; the share page keeps no-referrer; /verify may use the camera", async ({
    request,
  }) => {
    const api = await request.get("/api/health");
    expect(api.headers()["x-content-type-options"]).toBe("nosniff");
    expect(api.headers()["x-frame-options"]).toBe("DENY");

    // The worker script's own response is what governs the requests the worker makes.
    const worker = await request.get("/sw.js");
    expect(worker.status()).toBe(200);
    expect(directive(cspShapeOf(worker).policy, "connect-src")).toContain("'self'");

    const share = await request.get("/share/not-a-real-token", { maxRedirects: 0 });
    expect(share.headers()["referrer-policy"]).toBe("no-referrer");
    expect(share.headers()["x-frame-options"]).toBe("DENY");
    cspShapeOf(share);

    const verify = await request.get("/verify", { maxRedirects: 0 });
    expect(verify.headers()["permissions-policy"]).toContain("camera=(self)");
    expect(verify.headers()["permissions-policy"]).toContain("microphone=()");
    const profile = await request.get("/profile", { maxRedirects: 0 });
    expect(profile.status()).toBe(307);
    expect(profile.headers()["permissions-policy"]).toContain("camera=()");
    expect(cspShapeOf(profile).policy).toContain("default-src 'self'");
  });
});

// ---------------------------------------------------------------------------------------------
// The policy blocks what it should
// ---------------------------------------------------------------------------------------------

test.describe("the enforced policy blocks what it should", () => {
  const UNLISTED = "https://unlisted.example.test";

  test("an injected script from an unlisted host is blocked; a listed host still works", async ({
    page,
    request,
  }) => {
    test.skip(
      cspShapeOf(await request.get("/")).rollback,
      "rollback build (CSP_MODE=report-only): nothing is blocked on purpose",
    );
    // If the policy let it through, this script would run and set a flag. Nothing reaches the network.
    await page.route(`${UNLISTED}/**`, (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: "window.__unlistedScriptRan = true;",
      }),
    );
    await page.route(`${TURNSTILE}/__csp-probe.js`, (route) =>
      route.fulfill({ contentType: "text/javascript", body: "window.__listedScriptRan = true;" }),
    );
    await page.goto("/terms");
    const result = await page.evaluate(
      async ({ unlisted, listed }) => {
        const blocked: string[] = [];
        document.addEventListener("securitypolicyviolation", (e) => {
          blocked.push(`${e.effectiveDirective} ${e.blockedURI}`);
        });
        const load = (src: string) =>
          new Promise<string>((resolve) => {
            const script = document.createElement("script");
            script.src = src;
            script.onload = () => resolve("loaded");
            script.onerror = () => resolve("blocked");
            document.head.append(script);
          });
        const unlistedResult = await load(`${unlisted}/inject.js`);
        const listedResult = await load(`${listed}/__csp-probe.js`);

        // eval is off (no 'unsafe-eval'): this inline script is allowed to run, its eval() is not.
        const probe = document.createElement("script");
        probe.textContent =
          "try { eval('1'); window.__evalAllowed = true } catch (e) { window.__evalBlocked = true }";
        document.head.append(probe);

        const fetched = await fetch(`${unlisted}/data.json`).then(
          () => "fetched",
          () => "blocked",
        );
        const frame = document.createElement("iframe");
        frame.src = `${unlisted}/frame`;
        document.body.append(frame);
        await new Promise((resolve) => setTimeout(resolve, 300));
        const w = window as unknown as Record<string, unknown>;
        return {
          unlistedResult,
          listedResult,
          fetched,
          blocked,
          unlistedRan: w.__unlistedScriptRan === true,
          listedRan: w.__listedScriptRan === true,
          evalAllowed: w.__evalAllowed === true,
          evalBlocked: w.__evalBlocked === true,
        };
      },
      { unlisted: UNLISTED, listed: TURNSTILE },
    );

    // The unlisted script never ran and the browser reported the block as a script-src violation.
    expect(result.unlistedResult).toBe("blocked");
    expect(result.unlistedRan).toBe(false);
    expect(result.blocked).toContain(`script-src-elem ${UNLISTED}/inject.js`);
    // The control: a host on the list loads and runs, so the test is not blocked for another reason.
    expect(result.listedResult).toBe("loaded");
    expect(result.listedRan).toBe(true);
    // The other directives hold as well.
    expect(result.evalAllowed).toBe(false);
    expect(result.evalBlocked).toBe(true);
    expect(result.fetched).toBe("blocked");
    expect(result.blocked.some((v) => v.startsWith("connect-src"))).toBe(true);
    expect(result.blocked.some((v) => v.startsWith("frame-src"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// Nothing the product does is blocked
// ---------------------------------------------------------------------------------------------

/**
 * Records every CSP violation in a browser context (all its pages): the browser's
 * `securitypolicyviolation` events plus the console errors Chrome prints for them. Report-only
 * violations show up the same way, so this works for the rollback shape too. Service workers are
 * watched separately (`watchWorkerCsp`).
 */
const CSP_CONSOLE =
  /Content[- ]Security[- ]Policy|Refused to (?:load|connect|frame|execute|evaluate|apply)/i;

async function watchCsp(context: BrowserContext): Promise<string[]> {
  const violations: string[] = [];
  await context.exposeFunction("__cspViolation", (v: string) => {
    violations.push(`event: ${v}`);
  });
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      (window as unknown as { __cspViolation(v: string): void }).__cspViolation(
        `${e.violatedDirective} ${e.blockedURI}`,
      );
    });
  });
  context.on("console", (message) => {
    if (CSP_CONSOLE.test(message.text())) violations.push(`console: ${message.text()}`);
  });
  return violations;
}

/**
 * Records CSP violations inside service workers. Playwright does not surface the browser's own
 * "Refused to ..." messages of a worker as console messages, so this attaches to every service-worker
 * target through the Chrome DevTools protocol and reads its security log entries (entries from before
 * the attach are replayed when the log is enabled).
 */
async function watchWorkerCsp(
  browser: Browser,
): Promise<{ violations: string[]; stop: () => Promise<void> }> {
  const cdp = await browser.newBrowserCDPSession();
  const violations: string[] = [];
  const scripts = new Map<string, string>();
  cdp.on("Target.receivedMessageFromTarget", ({ sessionId, message }) => {
    const parsed = JSON.parse(message) as {
      method?: string;
      params?: { entry?: { source: string; text: string } };
    };
    const entry = parsed.params?.entry;
    if (parsed.method === "Log.entryAdded" && entry) {
      if (entry.source === "security" || CSP_CONSOLE.test(entry.text)) {
        violations.push(`service worker ${scripts.get(sessionId) ?? ""}: ${entry.text}`);
      }
    }
  });
  const attached = new Set<string>();
  cdp.on("Target.targetCreated", ({ targetInfo }) => {
    if (targetInfo.type !== "service_worker" || attached.has(targetInfo.targetId)) return;
    attached.add(targetInfo.targetId);
    void (async () => {
      const { sessionId } = await cdp.send("Target.attachToTarget", {
        targetId: targetInfo.targetId,
        flatten: false,
      });
      scripts.set(sessionId, targetInfo.url);
      await cdp.send("Target.sendMessageToTarget", {
        sessionId,
        message: JSON.stringify({ id: 1, method: "Log.enable" }),
      });
    })().catch(() => undefined);
  });
  await cdp.send("Target.setDiscoverTargets", { discover: true });
  return { violations, stop: () => cdp.detach() };
}

/** Loads a page and gives lazy scripts (Turnstile, analytics, Realtime) a moment to run. */
async function settle(page: Page, path: string): Promise<void> {
  const response = await page.goto(path);
  expect(response?.status(), `${path} should open`).toBeLessThan(400);
  await page.waitForLoadState("load");
  await page.waitForTimeout(1_200);
}

const setLanguage = (context: BrowserContext, locale: "en" | "ur", baseURL: string) =>
  context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseURL }]);

const baseUrl = () => test.info().project.use.baseURL!;

/** The path of the first public plan the page links to, or null when it shows none. */
async function firstPlanLink(page: Page): Promise<string | null> {
  const links = page.locator('a[href^="/p/"]');
  return (await links.count()) > 0 ? await links.first().getAttribute("href") : null;
}

test.describe("no CSP violations", () => {
  test("the violation watcher does report a blocked script (so a quiet run means something)", async ({
    page,
    request,
  }) => {
    test.skip(
      cspShapeOf(await request.get("/")).rollback,
      "rollback build (CSP_MODE=report-only): the browser still reports, but see the other test",
    );
    const violations = await watchCsp(page.context());
    await settle(page, "/terms");
    expect(violations).toEqual([]);
    await page.evaluate(() => {
      const script = document.createElement("script");
      script.src = "https://unlisted.example.test/probe.js";
      document.head.append(script);
    });
    await expect.poll(() => violations.length).toBeGreaterThan(0);
    expect(violations.join("\n")).toContain("unlisted.example.test");
  });

  for (const locale of ["en", "ur"] as const) {
    test(`public pages in ${locale}: landing, sign-in (Turnstile), the legal pages, a plan, offline`, async ({
      page,
    }) => {
      await setLanguage(page.context(), locale, baseUrl());
      const violations = await watchCsp(page.context());
      await settle(page, "/");
      // A public plan page, when the landing page shows one (it does when the database has plans).
      const plan = await firstPlanLink(page);
      for (const path of [
        "/sign-in",
        "/terms",
        "/privacy",
        "/guidelines",
        "/auth/account-deleted",
        "/share/not-a-real-token",
        "/offline.html",
        ...(plan ? [plan] : []),
      ]) {
        await settle(page, path);
      }
      expect(violations).toEqual([]);
    });
  }

  test("signing in through the real UI: Turnstile, the code request, verifying, the first screen", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const violations = await watchCsp(page.context());
    await signInAs(page, 5);
    await page.waitForLoadState("load");
    await page.waitForTimeout(1_200);
    expect(violations).toEqual([]);
  });

  test("signed-in screens: discover, a plan, my plans, create, crews, notifications, profile, settings, verify", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const violations = await watchCsp(page.context());
    if (REMOTE_TARGET) {
      await signInAs(page, 5);
    } else {
      await signInWithApi(page.context(), 5);
    }
    await settle(page, "/discover");
    const plan = await firstPlanLink(page);
    for (const path of [
      "/plans",
      "/create",
      "/crews",
      "/notifications",
      "/profile",
      "/settings/safety",
      "/settings/notifications",
      "/verify",
      ...(plan ? [plan] : []),
    ]) {
      await settle(page, path);
    }
    expect(violations).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// The flows that need the local stack: real data, uploads, Realtime, the admin console, the worker
// ---------------------------------------------------------------------------------------------

test.describe("no CSP violations: flows on the local stack", () => {
  test.skip(
    !SUPABASE_ENABLED || REMOTE_TARGET,
    "needs the local Supabase stack (E2E_SUPABASE=1); skipped against a deployed URL",
  );
  test.describe.configure({ mode: "serial" });

  let admin: Session;
  let host: Session;
  let member: Session;
  let applicant: Session;
  const plans = { open: "", approval: "", ended: "" };
  let crewId = "";
  let familyToken = "";

  test.beforeAll(async () => {
    [admin, host, member, applicant] = await Promise.all([
      signIn("admin"),
      signIn("maleHost"),
      signIn("male"),
      signIn("female"),
    ]);
    const city = await cityBySlug(admin.client, "islamabad");
    const [category] = await liveCategories(admin.client);
    const base = { host, cityId: city.id, categoryId: category!.id, startsAt: daysFromNow(3, 2) };
    plans.open = await createPlan({
      ...base,
      title: unique("E2E CSP open"),
      joinMode: "open",
      meetingPoint: "Gate 2",
    });
    plans.approval = await createPlan({
      ...base,
      title: unique("E2E CSP approval"),
      joinMode: "approval",
    });
    plans.ended = await createPlan({ ...base, title: unique("E2E CSP ended"), joinMode: "open" });
    await joinAs(member, plans.open);
    await joinAs(member, plans.ended);
    await joinAs(applicant, plans.approval); // a request waits for the host
    // The family plan that ended five hours ago: the "after" screen, and a crew from it.
    const past = daysFromNow(0, -5);
    const { error } = await adminClient()
      .from("plans")
      .update({
        starts_at: past.toISOString(),
        ends_at: new Date(past.getTime() + 3 * 3_600_000).toISOString(),
      })
      .eq("id", plans.ended);
    if (error) throw error;
    const link = await host.client.rpc("create_family_link", { p_plan_id: plans.open });
    if (link.error) throw link.error;
    familyToken = (link.data as { token: string }[])[0]!.token;
    const crew = await member.client.rpc("create_crew_from_plan", { p_plan_id: plans.ended });
    if (crew.error) throw crew.error;
    crewId = (crew.data as { id: string }).id;
  });

  test.afterAll(async () => {
    if (admin) await cleanup(admin, Object.values(plans).filter(Boolean));
  });

  const newContext = async (browser: Browser, session: Session | null): Promise<BrowserContext> => {
    const project = test.info().project.use;
    const context = await browser.newContext({ ...project });
    if (session) await loginInBrowser(context, session, project.baseURL!);
    return context;
  };

  test("host and member screens: my plans, requests, edit, after, a profile, a crew", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const hostContext = await newContext(browser, host);
    const memberContext = await newContext(browser, member);
    try {
      const hostViolations = await watchCsp(hostContext);
      const memberViolations = await watchCsp(memberContext);
      const hostPage = await hostContext.newPage();
      for (const path of [
        "/discover",
        "/plans",
        `/p/${plans.open}`,
        `/plans/${plans.approval}/requests`,
        `/plans/${plans.open}/edit`,
        `/plans/${plans.ended}/after`,
        "/notifications",
        "/settings/notifications",
      ]) {
        await settle(hostPage, path);
      }
      const memberPage = await memberContext.newPage();
      for (const path of [
        `/p/${plans.open}`,
        `/u/${host.userId}`,
        `/plans/${plans.ended}/after`,
        "/crews",
        `/crews/${crewId}`,
        "/settings/safety",
      ]) {
        await settle(memberPage, path);
      }
      expect(hostViolations).toEqual([]);
      expect(memberViolations).toEqual([]);
    } finally {
      await hostContext.close();
      await memberContext.close();
    }
  });

  test("a family share link opens signed out", async ({ browser }) => {
    const context = await newContext(browser, null);
    try {
      const violations = await watchCsp(context);
      const page = await context.newPage();
      await settle(page, `/share/${familyToken}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(violations).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("chat: the Realtime websocket connects and a message reaches the other person", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const a = await newContext(browser, host);
    const b = await newContext(browser, member);
    try {
      const violationsA = await watchCsp(a);
      const violationsB = await watchCsp(b);
      const sockets: string[] = [];
      const open = async (context: BrowserContext) => {
        const page = await context.newPage();
        page.on("websocket", (socket) => sockets.push(socket.url()));
        await page.goto(`/p/${plans.open}/chat`);
        const room = page.locator("[data-chat-room]");
        await expect(room).toBeVisible();
        await hydrated(room);
        await expect(room).toHaveAttribute("data-connection", "live", { timeout: 20_000 });
        return page;
      };
      const [pa, pb] = [await open(a), await open(b)];
      // The browser really opened Supabase Realtime's websocket (allowed by connect-src wss).
      expect(sockets.some((url) => url.includes("/realtime/v1/websocket"))).toBe(true);

      const text = unique("salam");
      await pa.getByRole("textbox", { name: "Message" }).fill(text);
      await pa.getByRole("button", { name: "Send", exact: true }).click();
      await expect(pb.locator('li[data-kind="user"]', { hasText: text })).toBeVisible({
        timeout: 15_000,
      });
      await pb.waitForTimeout(800);
      expect(violationsA).toEqual([]);
      expect(violationsB).toEqual([]);
    } finally {
      await a.close();
      await b.close();
    }
  });

  test("/verify: choosing photos (previews), compressing and uploading them to private storage", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const user = await createFreshUser();
    try {
      // Onboarded through the real form (this also covers the onboarding screen and its select).
      const context = await browser.newContext({ ...test.info().project.use });
      const violations = await watchCsp(context);
      await signInFreshWithApi(context, user);
      const page = await context.newPage();
      await settle(page, "/onboarding");
      await completeOnboardingViaUi(page, { firstName: "Saima", gender: "female" });
      await page.waitForURL((url) => !url.pathname.startsWith("/onboarding"), { timeout: 20_000 });

      await settle(page, "/verify");
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      );
      for (const [index, kind] of ["front", "back", "selfie"].entries()) {
        await page
          .getByTestId(`verify-${kind}`)
          .setInputFiles({ name: `${kind}.png`, mimeType: "image/png", buffer: png });
        await expect(page.getByRole("img", { name: /^Preview: / }).nth(index)).toBeVisible();
      }
      await page.getByRole("button", { name: "Send for review" }).click();
      await expect(page.getByTestId("verify-status-pending")).toBeVisible({ timeout: 20_000 });
      expect(violations).toEqual([]);
      await context.close();
    } finally {
      const files = await adminClient()
        .from("host_verifications")
        .select("cnic_front_path, cnic_back_path, selfie_path")
        .eq("user_id", user.id);
      const paths = (files.data ?? []).flatMap((row) => [
        row.cnic_front_path as string,
        row.cnic_back_path as string,
        row.selfie_path as string,
      ]);
      await removeVerificationFiles(paths);
      await deleteFreshUser(user);
    }
  });

  test("the admin console: every section, a report, and verification documents from private storage", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const violations = await watchCsp(page.context());
    // A report to open and a pending verification whose photos the page shows from signed URLs.
    const reportId = await insertReport({
      reporterId: member.userId,
      targetType: "user",
      targetId: applicant.userId,
    });
    const verification = await insertVerification(applicant.userId);
    try {
      await signInWithApi(page.context(), 3);
      for (const path of [
        "/admin",
        "/admin/reports",
        "/admin/audit",
        "/admin/users",
        "/admin/plans",
        "/admin/settings",
        "/admin/ambassador",
        "/admin/ambassador/bulk",
        "/admin/ambassador/weekend",
      ]) {
        await settle(page, path);
      }
      await settle(page, "/admin/verifications");
      const card = page.locator(`[data-verification-id="${verification.id}"]`);
      await expect(card).toBeVisible();
      const show = card.getByTestId("show-documents");
      await hydrated(show);
      await show.click();
      const images = card.locator("img");
      await expect(images).toHaveCount(3);
      for (const image of await images.all()) {
        await expect
          .poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
          .toBeGreaterThan(0);
      }
      expect(violations).toEqual([]);
    } finally {
      await adminClient().from("reports").delete().eq("id", reportId);
      await adminClient().from("host_verifications").delete().eq("id", verification.id);
      await removeVerificationFiles(verification.paths);
    }
  });

  test("the service worker installs, caches its shell and serves the offline page without a violation", async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);
    const context = page.context();
    const violations = await watchCsp(context);
    const worker = await watchWorkerCsp(browser);
    try {
      await settle(page, "/");
      // Registered, active and controlling: the worker fetched its precache under its own policy.
      const state = await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready;
        const names = await caches.keys();
        const shell = names.find((name) => name.startsWith("mahol-shell-"));
        const cached = shell ? await (await caches.open(shell)).match("/offline.html") : undefined;
        return { active: registration.active?.state, shell: Boolean(shell), offlinePage: !!cached };
      });
      expect(state).toEqual({ active: "activated", shell: true, offlinePage: true });
      expect(context.serviceWorkers().length).toBeGreaterThan(0);

      // Page loads fall back to the cached offline page when the network is gone.
      await page.reload();
      await context.setOffline(true);
      try {
        await page.goto("/discover").catch(() => undefined);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(/offline/i);
      } finally {
        await context.setOffline(false);
      }
      // Same-origin requests the worker makes (precache, cache-first assets, the push subscription
      // API) fall under connect-src 'self'; give any late request a moment to show up.
      await page.waitForTimeout(1_000);
      expect(violations).toEqual([]);
      expect(worker.violations).toEqual([]);
    } finally {
      await worker.stop();
    }
  });

  test("a violation inside a service worker is caught (negative control for the check above)", async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(60_000);
    const { policy } = cspShapeOf(await request.get("/"));
    const worker = await watchWorkerCsp(browser);
    try {
      // A worker script that asks for a host the policy does not list, served with the real policy.
      await page.context().route("**/csp-probe-sw.js", (route) =>
        route.fulfill({
          contentType: "text/javascript",
          headers: { "content-security-policy": policy, "service-worker-allowed": "/csp-probe/" },
          body: "self.addEventListener('install', () => { fetch('https://unlisted.example.test/probe').catch(() => {}); });",
        }),
      );
      await settle(page, "/terms");
      await page.evaluate(() =>
        navigator.serviceWorker.register("/csp-probe-sw.js", { scope: "/csp-probe/" }),
      );
      await expect
        .poll(() => worker.violations.filter((v) => v.includes("unlisted.example.test")).length, {
          timeout: 20_000,
        })
        .toBeGreaterThan(0);
    } finally {
      await worker.stop();
    }
  });
});
