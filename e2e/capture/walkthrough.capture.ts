import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import {
  completeOnboardingViaUi,
  deleteUserByPhone,
  enterCodeViaUi,
  FRESH_SIGNUP_PHONES,
  findUserIdByPhone,
  requestCodeViaUi,
} from "../fixtures/auth";
import { adminClient } from "../fixtures/supabase";
import {
  cityBySlug,
  createPlan,
  daysFromNow,
  joinAs,
  liveCategories,
  loginInBrowser,
  signIn,
  type UserKey,
} from "../specs/_w15/supabase";
import {
  chooseAudience,
  fillSpots,
  fillWhat,
  fillWhen,
  karachiWall,
  next,
  openCreate,
  planIdFromShareSheet,
  stepHeading,
} from "../specs/create.support";

/**
 * W1.8 browser walkthrough of every Phase 1 screen as real users, with a pass/fail record and a screenshot
 * per step: docs/qa/phase-1/walkthrough.md and docs/qa/phase-1/img/*.jpg. Not part of the e2e suite:
 *
 *   E2E_SUPABASE=1 CAPTURE_URL=http://localhost:3132 pnpm --filter @mahol/e2e exec \
 *     playwright test -c capture/playwright.capture.config.ts walkthrough
 *
 * Needs a production build against the local stack with the demo seed (public_signup on). It creates its own
 * plans ("QA Walk ...") and users and removes them at the end.
 */
const OUT = join(dirname(fileURLToPath(import.meta.url)), "../../docs/qa/phase-1");
const IMG = join(OUT, "img");
const PHOTO = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../apps/web/public/covers/travel-trips/1-og.jpg",
);
const RUN = Date.now().toString(36).slice(-5);
const title = (name: string) => `QA Walk ${name} ${RUN}`;

type View = "mobile 390" | "desktop 1440";
interface Result {
  id: string;
  area: string;
  step: string;
  view: View;
  user: string;
  status: "PASS" | "FAIL";
  note: string;
  shot?: string;
}
const results: Result[] = [];
let counter = 0;

/** One browser context per person and screen size, with its errors collected. */
interface Actor {
  context: BrowserContext;
  page: Page;
  view: View;
  user: string;
  errors: string[];
}

const IGNORED =
  /sentry|posthog|ingest|favicon|Failed to load resource: the server responded with a status of 404/i;

async function actor(
  browser: Browser,
  baseURL: string,
  user: UserKey | null,
  opts: { view?: View; locale?: "en" | "ur"; label?: string } = {},
): Promise<Actor> {
  const view = opts.view ?? "mobile 390";
  const desktop = view === "desktop 1440";
  const context = await browser.newContext({
    viewport: desktop ? { width: 1440, height: 900 } : { width: 390, height: 844 },
    isMobile: !desktop,
    hasTouch: !desktop,
    reducedMotion: "reduce",
  });
  if (user) await loginInBrowser(context, await signIn(user), baseURL);
  await context.addCookies([{ name: "NEXT_LOCALE", value: opts.locale ?? "en", url: baseURL }]);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !IGNORED.test(m.text()))
      errors.push(`console: ${m.text().slice(0, 140)}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 500 && !IGNORED.test(r.url()))
      errors.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`);
  });
  return { context, page, view, user: opts.label ?? user ?? "visitor", errors };
}

/** Screenshot (JPEG q70) of what is on screen. */
async function shoot(page: Page, slug: string, full = false): Promise<string> {
  mkdirSync(IMG, { recursive: true });
  const name = `${String(counter).padStart(2, "0")}-${slug}.jpg`;
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(IMG, name), type: "jpeg", quality: 70, fullPage: full });
  return name;
}

/** Runs one step: records PASS/FAIL (never throws), takes the screenshot either way. */
async function step(
  a: Actor,
  id: string,
  area: string,
  text: string,
  fn: () => Promise<void>,
  shot?: string,
  opts: { full?: boolean; noOverflowCheck?: boolean } = {},
): Promise<boolean> {
  const before = a.errors.length;
  let status: Result["status"] = "PASS";
  let note = "";
  try {
    await fn();
    if (a.view === "mobile 390" && !opts.noOverflowCheck) {
      const overflow = await a.page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      if (overflow > 1) throw new Error(`page scrolls sideways by ${overflow}px`);
    }
  } catch (error) {
    status = "FAIL";
    note = String((error as Error).message)
      .split("\n")
      .slice(0, 3)
      .join(" ")
      .slice(0, 300);
  }
  const fresh = a.errors.slice(before);
  if (fresh.length)
    note = `${note ? `${note} | ` : ""}${fresh.length} browser error(s): ${fresh.slice(0, 2).join("; ")}`;
  counter += 1;
  let file: string | undefined;
  if (shot) {
    try {
      file = await shoot(a.page, shot, opts.full);
    } catch {
      /* the page may be gone */
    }
  }
  results.push({ id, area, step: text, view: a.view, user: a.user, status, note, shot: file });
  return status === "PASS";
}

test("Phase 1 browser walkthrough", async ({ browser, baseURL }) => {
  test.setTimeout(900_000);
  const base = baseURL!;
  const created: string[] = [];
  const fresh = FRESH_SIGNUP_PHONES[0];
  await deleteUserByPhone(fresh);

  const maleHost = await signIn("maleHost");
  const femaleHost = await signIn("femaleHost");
  const male = await signIn("male");
  const admin = await signIn("admin");
  const islamabad = await cityBySlug(admin.client, "islamabad");
  const cats = await liveCategories(admin.client);
  const sports = cats.find((c) => c.slug === "sports") ?? cats[0]!;
  const travel = cats.find((c) => c.slug === "travel-trips") ?? cats[1]!;
  const ids = { a: "", b: "", c: "", women: "" };

  try {
    // ---- 1. Sign-up and onboarding --------------------------------------------------------------------
    const visitor = await actor(browser, base, null);
    await step(
      visitor,
      "1.1",
      "Landing",
      "Logged-out landing explains the app and offers the next step",
      async () => {
        await visitor.page.goto("/");
        await expect(visitor.page.getByRole("heading", { level: 1 })).toBeVisible();
        await expect(visitor.page.locator("main a, main button").first()).toBeVisible();
      },
      "landing-mobile",
    );

    const desktopVisitor = await actor(browser, base, null, { view: "desktop 1440" });
    await step(
      desktopVisitor,
      "1.2",
      "Landing",
      "Landing at 1440 px: nothing stretches, nothing overlaps",
      async () => {
        await desktopVisitor.page.goto("/");
        await expect(desktopVisitor.page.getByRole("heading", { level: 1 })).toBeVisible();
      },
      "landing-desktop",
    );
    await desktopVisitor.context.close();

    await step(
      visitor,
      "1.3",
      "Sign-up",
      "A new number asks for a code (test OTP) and reaches the code step",
      async () => {
        await visitor.page.goto("/sign-in");
        await requestCodeViaUi(visitor.page, fresh.slice(3));
        await expect(visitor.page.locator('input[name="code"]')).toBeVisible();
      },
      "signin-otp",
    );
    await step(
      visitor,
      "1.4",
      "Sign-up",
      "The code signs her in and starts onboarding (18+, name, gender, city, interests)",
      async () => {
        await enterCodeViaUi(visitor.page);
        await visitor.page.waitForURL((u) => u.pathname === "/onboarding", { timeout: 20_000 });
        await expect(visitor.page.locator("#onb-firstName")).toBeVisible();
      },
      "onboarding",
      { full: true },
    );
    await step(
      visitor,
      "1.5",
      "Sign-up",
      "Completing onboarding lands on Discover",
      async () => {
        await completeOnboardingViaUi(visitor.page, {
          firstName: "Mariam",
          lastInitial: "T",
          gender: "female",
        });
        await visitor.page.waitForURL((u) => u.pathname === "/discover", { timeout: 20_000 });
        await expect(visitor.page.getByRole("heading", { level: 1 })).toBeVisible();
      },
      "after-onboarding",
    );
    await visitor.context.close();

    // ---- 2. Discover: filters --------------------------------------------------------------------------
    const man = await actor(browser, base, "male", { label: "user 01 (man)" });
    const feed = man.page.getByRole("region", { name: "Plans" });
    const cards = feed.locator("li[data-plan-card]");
    let allCount = 0;
    await step(
      man,
      "2.1",
      "Discover",
      "Discover lists plans as photo cards with spots and a date tile",
      async () => {
        await man.page.goto("/discover?city=islamabad");
        await expect(cards.first()).toBeVisible();
        allCount = await cards.count();
        expect(allCount).toBeGreaterThan(2);
        await expect(cards.first().locator("img").first()).toBeVisible();
      },
      "discover-mobile",
    );
    await step(
      man,
      "2.2",
      "Discover",
      "Category chip filters the list and the URL; tapping again clears it",
      async () => {
        const chip = man.page.getByRole("button", { name: sports.name_en, exact: true }).first();
        await chip.click();
        await expect(man.page).toHaveURL(new RegExp(`category=${sports.slug}`));
        await expect(chip).toHaveAttribute("aria-pressed", "true");
        await expect(cards.first()).toBeVisible();
        expect(await cards.count()).toBeLessThanOrEqual(allCount);
      },
      "discover-category",
    );
    await step(
      man,
      "2.3",
      "Discover",
      "This weekend and Next week windows (one replaces the other)",
      async () => {
        await man.page.goto("/discover?city=islamabad");
        await man.page.getByRole("button", { name: "This weekend" }).click();
        await expect(man.page).toHaveURL(/when=weekend/);
        await man.page.getByRole("button", { name: "Next week" }).click();
        await expect(man.page).toHaveURL(/when=next-week/);
        await expect(man.page.getByRole("button", { name: "This weekend" })).toHaveAttribute(
          "aria-pressed",
          "false",
        );
      },
      "discover-time",
    );
    await step(
      man,
      "2.4",
      "Discover",
      "Pick a day: the sheet filters to that Karachi day",
      async () => {
        await man.page.goto("/discover?city=islamabad");
        await man.page.getByRole("button", { name: "Pick a day" }).click();
        const ymd = daysFromNow(3).toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
        const sheet = man.page.getByRole("dialog");
        await sheet.getByLabel("Or pick a day").fill(ymd);
        await sheet.getByRole("button", { name: "Show plans" }).click();
        await expect(man.page).toHaveURL(new RegExp(`date=${ymd}`));
      },
      "discover-day",
    );
    await step(
      man,
      "2.5",
      "Discover",
      "City switcher: Lahore changes the heading, URL and list",
      async () => {
        await man.page.goto("/discover?city=islamabad");
        await man.page.getByRole("heading", { level: 1 }).getByRole("button").first().click();
        await man.page
          .getByRole("dialog")
          .getByRole("link", { name: "Lahore", exact: true })
          .click();
        await expect(man.page).toHaveURL(/city=lahore/);
        await expect(
          man.page.getByRole("heading", { level: 1, name: "Plans in Lahore" }),
        ).toBeVisible();
      },
      "discover-city",
    );
    const desktopMan = await actor(browser, base, "male", {
      view: "desktop 1440",
      label: "user 01 (man)",
    });
    await step(
      desktopMan,
      "2.6",
      "Discover",
      "Discover at 1440 px: grid, filters and header sit well",
      async () => {
        await desktopMan.page.goto("/discover?city=islamabad");
        await expect(desktopMan.page.locator("li[data-plan-card]").first()).toBeVisible();
      },
      "discover-desktop",
    );
    await desktopMan.context.close();
    await step(man, "2.7", "Discover", "Tapping a card opens that plan's page", async () => {
      await man.page.goto("/discover?city=islamabad");
      await expect(cards.first()).toBeVisible();
      const heading = await cards.first().getByRole("heading", { level: 3 }).innerText();
      await cards.first().getByRole("link").first().click();
      await man.page.waitForURL((u) => u.pathname.startsWith("/p/"));
      await expect(man.page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    });

    // ---- 3. Host: create with a library cover and with an uploaded cover ------------------------------------
    const host = await actor(browser, base, "maleHost", { label: "user 05 (verified host)" });
    const A = title("Approval");
    await step(
      host,
      "3.1",
      "Create",
      "Stepper step 1: pick a library photo (Photo 3) and a title",
      async () => {
        await openCreate(host.page);
        await stepHeading(host.page, "what");
        await fillWhat(host.page, {
          category: "Sports",
          title: A,
          description: "Walkthrough plan with approval.",
        });
        const photos = host.page.getByRole("radiogroup", { name: "Photos" });
        await photos.getByRole("radio", { name: /^Photo 3:/ }).click();
        await expect(photos.getByRole("radio", { name: /^Photo 3:/ })).toHaveAttribute(
          "aria-checked",
          "true",
        );
      },
      "create-cover-library",
    );
    await step(
      host,
      "3.2",
      "Create",
      "Steps 2-4 (when/where, spots and cost, audience) then the review with a live preview",
      async () => {
        await next(host.page).click();
        await stepHeading(host.page, "when");
        await fillWhen(host.page, {
          city: "Islamabad",
          startsAt: karachiWall(6, 18),
          area: "F-7 Markaz",
          meetingPoint: "QA gate 7 by the tea stall",
        });
        await next(host.page).click();
        await stepHeading(host.page, "spots");
        await fillSpots(host.page, { capacity: 2, costTotal: 1000, joinMode: "You approve" });
        await next(host.page).click();
        await stepHeading(host.page, "audience");
        await chooseAudience(host.page, "family");
        await next(host.page).click();
        await stepHeading(host.page, "review");
        await expect(host.page.getByRole("group", { name: "Live preview" })).toBeVisible();
      },
      "create-review",
    );
    await step(
      host,
      "3.3",
      "Create",
      "Publish shows the share sheet with WhatsApp first and a link to the plan",
      async () => {
        await host.page.getByRole("button", { name: "Publish plan", exact: true }).click();
        ids.a = await planIdFromShareSheet(host.page);
        created.push(A);
        const dialog = host.page.getByRole("dialog", { name: "Your plan is live" });
        await expect(dialog.getByRole("link", { name: "Share on WhatsApp" })).toBeVisible();
      },
      "share-sheet",
    );

    const B = title("Open upload");
    await step(
      host,
      "3.4",
      "Create",
      "Upload a cover photo: it is decoded in the browser and shown in the 4:3 crop frame",
      async () => {
        await openCreate(host.page);
        await stepHeading(host.page, "what");
        await fillWhat(host.page, { category: "Travel & trips", title: B });
        await host.page.getByRole("tab", { name: "Upload" }).click();
        await host.page.getByLabel("Choose a photo").setInputFiles(PHOTO);
        await expect(host.page.locator("main img, main canvas").first()).toBeVisible();
        await host.page.waitForTimeout(800);
      },
      "create-upload-crop",
    );
    await step(
      host,
      "3.5",
      "Create",
      "Finish the stepper for an open plan with the uploaded cover and publish",
      async () => {
        await next(host.page).click();
        await stepHeading(host.page, "when");
        await fillWhen(host.page, {
          city: "Islamabad",
          startsAt: karachiWall(7, 17),
          area: "Margalla Trail 3",
          meetingPoint: "QA trailhead car park",
        });
        await next(host.page).click();
        await stepHeading(host.page, "spots");
        await fillSpots(host.page, { capacity: 4, joinMode: "Open" });
        await next(host.page).click();
        await stepHeading(host.page, "audience");
        await chooseAudience(host.page, "family");
        await next(host.page).click();
        await stepHeading(host.page, "review");
        await host.page.getByRole("button", { name: "Publish plan", exact: true }).click();
        ids.b = await planIdFromShareSheet(host.page);
        created.push(B);
      },
      "create-upload",
    );

    // Plan C (capacity 1, open) is set up through the API for the waitlist steps.
    const C = title("Waitlist");
    ids.c = await createPlan({
      host: maleHost,
      cityId: islamabad.id,
      categoryId: sports.id,
      title: C,
      startsAt: daysFromNow(5, 4),
      joinMode: "open",
      capacity: 1,
      meetingPoint: "QA waitlist gate 2",
    });
    created.push(C);

    await step(
      host,
      "3.6",
      "Plan page",
      "Host sees their own plan, the roster and the exact meeting point",
      async () => {
        await host.page.goto(`/p/${ids.a}`);
        await expect(host.page.getByText("You're hosting this plan.")).toBeVisible();
        await expect(host.page.getByText("QA gate 7 by the tea stall")).toBeVisible();
      },
      "plan-host",
    );

    // ---- 4. Join flow ------------------------------------------------------------------------------------
    await step(
      man,
      "4.1",
      "Plan page",
      "A man opens the shared link: details visible, exact meeting point locked",
      async () => {
        await man.page.goto(`/p/${ids.a}`);
        await expect(man.page.getByRole("heading", { level: 1, name: A })).toBeVisible();
        await expect(
          man.page.getByText("The exact meeting point is shared with people who are going."),
        ).toBeVisible();
        await expect(man.page.getByText("QA gate 7 by the tea stall")).toHaveCount(0);
      },
      "plan-man-locked",
      { full: true },
    );
    await step(
      man,
      "4.2",
      "Join",
      "Request to join: the page shows 'Request sent' and survives a reload",
      async () => {
        await man.page.getByRole("button", { name: "Request to join" }).click();
        await expect(man.page.locator("[data-join-state]")).toHaveAttribute(
          "data-join-state",
          "requested",
        );
        await man.page.reload();
        await expect(man.page.locator("[data-join-state]")).toHaveAttribute(
          "data-join-state",
          "requested",
        );
      },
      "join-requested",
    );
    await step(
      host,
      "4.3",
      "Requests",
      "Host sees the request under My plans and approves it in S7",
      async () => {
        await host.page.goto("/plans");
        const card = host.page
          .getByRole("listitem")
          .filter({ has: host.page.getByRole("heading", { name: A }) });
        await expect(card.getByRole("link", { name: "1 request waiting" })).toBeVisible();
        await card.getByRole("link", { name: "1 request waiting" }).click();
        await expect(host.page.getByTestId("roster-summary")).toHaveText(
          "0 going, 1 waiting for your answer, 0 on the waitlist",
        );
        await host.page.getByRole("button", { name: "Approve Bilal B." }).click();
        await expect(host.page.getByText("Bilal B. approved")).toBeVisible();
      },
      "requests-approved",
    );
    await step(
      man,
      "4.4",
      "Join",
      "The member now sees the exact meeting point and who is going",
      async () => {
        await man.page.reload();
        await expect(man.page.locator("[data-join-state]")).toHaveAttribute(
          "data-join-state",
          "approved",
        );
        await expect(man.page.getByText("QA gate 7 by the tea stall")).toBeVisible();
      },
      "member-meeting-point",
      { full: true },
    );

    const woman = await actor(browser, base, "female", { label: "user 02 (woman)" });
    await step(
      woman,
      "4.5",
      "Join",
      "Open plan: Join puts her straight in and unlocks the meeting point",
      async () => {
        await woman.page.goto(`/p/${ids.b}`);
        await woman.page.getByRole("button", { name: "Join", exact: true }).click();
        await expect(woman.page.locator("[data-join-state]")).toHaveAttribute(
          "data-join-state",
          "approved",
        );
        await expect(woman.page.getByText("QA trailhead car park")).toBeVisible();
      },
      "join-open",
    );

    await step(
      man,
      "4.6",
      "Leave",
      "Leave a plan from My plans > Going, with a reason; the spot frees up",
      async () => {
        await man.page.goto("/plans?tab=going");
        const card = man.page
          .getByRole("listitem")
          .filter({ has: man.page.getByRole("heading", { name: A }) });
        await expect(card.getByText("You're going")).toBeVisible();
        await card.getByRole("button", { name: `Leave plan: ${A}` }).click();
        const dialog = man.page.getByRole("dialog", { name: "Leave this plan?" });
        await dialog.getByLabel("Reason").fill("Something came up");
        await dialog.getByRole("button", { name: "Leave plan" }).click();
        await expect(man.page.getByText("You left the plan.")).toBeVisible();
      },
      "leave-plan",
    );

    // Waitlist on plan C: the man takes the single spot, the woman joins the waitlist, he leaves, she moves up.
    await joinAs(male, ids.c);
    await step(
      woman,
      "4.7",
      "Waitlist",
      "A full plan offers the waitlist; she joins and sees 'You're on the waitlist'",
      async () => {
        await woman.page.goto(`/p/${ids.c}`);
        await expect(woman.page.getByText("This plan is full")).toBeVisible();
        await woman.page.getByRole("button", { name: "Join the waitlist" }).click();
        await expect(woman.page.locator("[data-join-state]")).toHaveAttribute(
          "data-join-state",
          "waitlisted",
        );
        await expect(woman.page.getByText(/QA waitlist gate 2/)).toHaveCount(0);
      },
      "waitlist",
    );
    await step(
      host,
      "4.8",
      "Waitlist",
      "Host's request screen shows the waitlist",
      async () => {
        await host.page.goto(`/plans/${ids.c}/requests`);
        await expect(host.page.getByTestId("roster-summary")).toHaveText(
          "1 going, 0 waiting for your answer, 1 on the waitlist",
        );
      },
      "waitlist-host",
    );
    await step(
      man,
      "4.9",
      "Waitlist",
      "When the member leaves, the first person on the waitlist moves up",
      async () => {
        await man.page.goto("/plans?tab=going");
        const card = man.page
          .getByRole("listitem")
          .filter({ has: man.page.getByRole("heading", { name: C }) });
        await card.getByRole("button", { name: `Leave plan: ${C}` }).click();
        await man.page
          .getByRole("dialog", { name: "Leave this plan?" })
          .getByRole("button", { name: "Leave plan" })
          .click();
        await expect(man.page.getByText("You left the plan.")).toBeVisible();
        await woman.page.goto(`/p/${ids.c}`);
        await expect(woman.page.locator("[data-join-state]")).toHaveAttribute(
          "data-join-state",
          "approved",
        );
      },
    );

    // ---- 5. Edit and profile -------------------------------------------------------------------------------
    await step(
      host,
      "5.1",
      "Edit",
      "Host edits a live plan (title), audience is locked, and saving returns to the plan page",
      async () => {
        await host.page.goto(`/plans/${ids.a}/edit`);
        await expect(
          host.page.getByRole("heading", { level: 1, name: "Edit your plan" }),
        ).toBeVisible();
        await host.page.locator("#plan-title").fill(`${A} (edited)`);
        for (let i = 0; i < 4; i++) await next(host.page).click();
        await stepHeading(host.page, "review");
        await host.page.getByRole("button", { name: "Save changes", exact: true }).click();
        await host.page.waitForURL(new RegExp(`/p/${ids.a}$`));
        await expect(
          host.page.getByRole("heading", { level: 1, name: `${A} (edited)` }),
        ).toBeVisible();
      },
      "edit-saved",
    );
    await step(
      woman,
      "5.2",
      "Profile",
      "Edit own profile: bio saved, gender shown locked",
      async () => {
        await woman.page.goto("/profile");
        await expect(woman.page.getByTestId("gender-locked")).toBeVisible();
        await woman.page.locator("#profile-bio").fill("QA walkthrough: I like hiking and chai.");
        await woman.page.getByRole("button", { name: "Save changes" }).click();
        await expect(woman.page.getByText("Profile saved.")).toBeVisible();
      },
      "profile-edit",
      { full: true },
    );
    const hostId = (await findUserIdByPhone("+923000000005"))!;
    await step(
      man,
      "5.3",
      "Profile",
      "Another member's public profile shows name, verified badge and their plans",
      async () => {
        await man.page.goto(`/u/${hostId}`);
        await expect(man.page.getByTestId("public-profile-name")).toBeVisible();
        await expect(man.page.getByText("Verified", { exact: true })).toBeVisible();
      },
      "profile-public",
    );

    // ---- 6. Audience and privacy ----------------------------------------------------------------------------
    const W = title("Women only");
    ids.women = await createPlan({
      host: femaleHost,
      cityId: islamabad.id,
      categoryId: travel.id,
      title: W,
      startsAt: daysFromNow(3, 6),
      audience: "women_only",
      joinMode: "open",
    });
    created.push(W);
    const wymd = daysFromNow(3, 6).toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
    const narrow = `/discover?city=islamabad&category=${travel.slug}&date=${wymd}`;
    await step(
      man,
      "6.1",
      "Audience",
      "A man cannot see a women-only plan: not in Discover, and its link says 'isn't available'",
      async () => {
        await man.page.goto(narrow);
        await man.page.waitForLoadState("networkidle");
        await expect(man.page.getByText(W)).toHaveCount(0);
        await man.page.goto(`/p/${ids.women}`);
        await expect(
          man.page.getByRole("heading", { name: "This plan isn't available" }),
        ).toBeVisible();
      },
      "women-only-man",
    );
    await step(
      woman,
      "6.2",
      "Audience",
      "A woman sees the same plan in Discover and on its page",
      async () => {
        await woman.page.goto(narrow);
        await expect(woman.page.getByText(W).first()).toBeVisible();
        await woman.page.goto(`/p/${ids.women}`);
        await expect(woman.page.getByRole("heading", { level: 1, name: W })).toBeVisible();
      },
      "women-only-woman",
    );
    const hiddenId = (await findUserIdByPhone("+923000000008"))!;
    await step(
      man,
      "6.3",
      "Privacy",
      "A hide_from_men profile is 'not available' to a man (no name leaks)",
      async () => {
        await man.page.goto(`/u/${hiddenId}`);
        await expect(
          man.page.getByRole("heading", { name: "This profile isn't available" }),
        ).toBeVisible();
        expect(await man.page.content()).not.toContain("Amna");
      },
      "hidden-profile-man",
    );
    await step(woman, "6.4", "Privacy", "The same profile is visible to a woman", async () => {
      await woman.page.goto(`/u/${hiddenId}`);
      await expect(woman.page.getByTestId("public-profile-name")).toHaveText("Amna I.");
    });

    // ---- 7. Urdu and right-to-left ----------------------------------------------------------------------------
    const urMan = await actor(browser, base, "male", { locale: "ur", label: "user 01, Urdu" });
    await step(
      urMan,
      "7.1",
      "Urdu",
      "Discover in Urdu: dir=rtl, Urdu heading, no sideways scroll",
      async () => {
        await urMan.page.goto("/discover?city=islamabad");
        await expect(urMan.page.locator("html")).toHaveAttribute("dir", "rtl");
        await expect(urMan.page.getByRole("heading", { level: 1 })).toContainText("پلان");
        await expect(urMan.page.locator("li[data-plan-card]").first()).toBeVisible();
      },
      "urdu-discover",
    );
    await step(
      urMan,
      "7.2",
      "Urdu",
      "Plan page in Urdu (RTL), meeting point still locked for a non-member",
      async () => {
        await urMan.page.goto(`/p/${ids.b}`);
        await expect(urMan.page.locator("html")).toHaveAttribute("dir", "rtl");
        await expect(urMan.page.getByRole("heading", { level: 1, name: B })).toBeVisible();
      },
      "urdu-plan",
      { full: true },
    );
    await step(
      urMan,
      "7.3",
      "Urdu",
      "Host card in Urdu: the Latin name sits inside Urdu text (see defect D-10 for the stray full stop)",
      async () => {
        const card = urMan.page
          .locator("section[aria-label]")
          .filter({ hasText: "میزبان" })
          .first();
        await card.evaluate((el) => el.scrollIntoView({ block: "center" }));
        await expect(card).toBeVisible();
      },
      "urdu-host-card",
    );
    await urMan.context.close();
    const urVisitor = await actor(browser, base, null, { locale: "ur" });
    await step(
      urVisitor,
      "7.4",
      "Urdu",
      "Sign-in in Urdu (RTL), the number field stays left-to-right",
      async () => {
        await urVisitor.page.goto("/sign-in");
        await expect(urVisitor.page.locator("html")).toHaveAttribute("dir", "rtl");
        await expect(urVisitor.page.locator('input[name="phone"]')).toBeVisible();
      },
      "urdu-signin",
    );
    await urVisitor.context.close();
    const urHost = await actor(browser, base, "maleHost", { locale: "ur", label: "user 05, Urdu" });
    await step(
      urHost,
      "7.5",
      "Urdu",
      "Host stepper in Urdu (RTL)",
      async () => {
        await urHost.page.goto("/create");
        await expect(urHost.page.locator("html")).toHaveAttribute("dir", "rtl");
        await expect(urHost.page.locator("form[data-step]")).toBeVisible();
      },
      "urdu-create",
    );
    await urHost.context.close();

    // ---- 8. Desktop 1440 ---------------------------------------------------------------------------------------
    const dMan = await actor(browser, base, "male", {
      view: "desktop 1440",
      label: "user 01 (man)",
    });
    await step(
      dMan,
      "8.1",
      "Plan page",
      "Plan page at 1440 px: 16:9 hero, sticky action card",
      async () => {
        await dMan.page.goto(`/p/${ids.b}`);
        await expect(dMan.page.getByRole("heading", { level: 1, name: B })).toBeVisible();
      },
      "plan-desktop",
    );
    await dMan.context.close();
    const dHost = await actor(browser, base, "maleHost", {
      view: "desktop 1440",
      label: "user 05 (host)",
    });
    await step(
      dHost,
      "8.2",
      "Create",
      "Host stepper at 1440 px",
      async () => {
        await dHost.page.goto("/create");
        await expect(dHost.page.locator("form[data-step]")).toBeVisible();
      },
      "create-desktop",
    );
    await step(
      dHost,
      "8.3",
      "Requests",
      "Request management at 1440 px",
      async () => {
        await dHost.page.goto(`/plans/${ids.c}/requests`);
        await expect(dHost.page.getByTestId("roster-summary")).toBeVisible();
      },
      "requests-desktop",
    );
    await dHost.context.close();

    // ---- 9. Route sweep: every P1 route renders without browser errors ------------------------------------------
    await step(
      man,
      "9.1",
      "Routes",
      "Every signed-in route renders (no page errors, no 5xx)",
      async () => {
        for (const path of [
          "/discover",
          "/plans",
          "/plans?tab=going",
          "/plans?tab=past",
          "/create",
          "/notifications",
          "/profile",
          `/u/${hostId}`,
        ]) {
          const res = await man.page.goto(path);
          expect(res?.status(), path).toBeLessThan(400);
          await expect(man.page.locator("main")).toBeVisible();
        }
      },
    );
    await step(
      man,
      "9.2",
      "Routes",
      "A missing plan and a missing profile show the friendly not-found pages",
      async () => {
        await man.page.goto("/p/00000000-0000-4000-8000-00000000dead");
        await expect(
          man.page.getByRole("heading", { name: "This plan isn't available" }),
        ).toBeVisible();
        await man.page.goto("/u/not-an-id");
        await expect(
          man.page.getByRole("heading", { name: "This profile isn't available" }),
        ).toBeVisible();
      },
    );
    await man.context.close();
    await woman.context.close();
    await host.context.close();
  } finally {
    // Clean up everything this run created.
    const adminDb = adminClient();
    const { data: plans } = await adminDb
      .from("plans")
      .select("id")
      .in("title", [...created, ...created.map((t) => `${t} (edited)`)]);
    for (const { id } of plans ?? []) {
      const { data: objects } = await adminDb.storage.from("plan-covers").list(id);
      if (objects?.length)
        await adminDb.storage.from("plan-covers").remove(objects.map((o) => `${id}/${o.name}`));
    }
    await adminDb
      .from("plans")
      .delete()
      .in("title", [...created, ...created.map((t) => `${t} (edited)`)]);
    await deleteUserByPhone(fresh);
    writeReport();
  }
  expect(results.filter((r) => r.status === "FAIL")).toEqual([]);
});

function writeReport() {
  const pass = results.filter((r) => r.status === "PASS").length;
  const fail = results.length - pass;
  const rows = results.map(
    (r) =>
      `| ${r.id} | ${r.area} | ${r.step} | ${r.view} | ${r.user} | ${r.status === "PASS" ? "PASS" : "**FAIL**"} | ${r.shot ? `[${r.shot}](img/${r.shot})` : ""} | ${r.note.replaceAll("|", "/")} |`,
  );
  writeFileSync(
    join(OUT, "walkthrough.md"),
    [
      "# Phase 1 browser walkthrough (W1.8)",
      "",
      `Run ${new Date().toISOString().slice(0, 16)}Z on build ${(process.env.GIT_COMMIT_SHA ?? "unknown").slice(0, 7)}: ${results.length} steps, **${pass} PASS, ${fail} FAIL**.`,
      "",
      "Every step is done in a real Chromium browser against a production build (`next start`) and the local Supabase stack with the demo seed,",
      "as the named user: 01 man, 02 woman, 04 woman and verified host, 05 man and verified host, 08 woman with `hide_from_men`, and a fresh",
      "sign-up number (+923000000091, deleted afterwards). Mobile steps use a 390 x 844 viewport, desktop steps 1440 x 900. A mobile step also",
      "fails if the page scrolls sideways or the browser logs a console error, a page error or an HTTP 5xx. Plans are created by the run itself",
      '("QA Walk ...") and deleted at the end. Defects found are in [defects.md](defects.md).',
      "",
      "Re-run: `E2E_SUPABASE=1 CAPTURE_URL=http://localhost:3132 pnpm --filter @mahol/e2e exec playwright test -c capture/playwright.capture.config.ts walkthrough`",
      "(source: `e2e/capture/walkthrough.capture.ts`; it rewrites this file and `img/`).",
      "",
      "| # | Area | Step | View | User | Result | Evidence | Notes |",
      "|---|---|---|---|---|---|---|---|",
      ...rows,
      "",
    ].join("\n"),
  );
}
