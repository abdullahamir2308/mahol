import { expect, test, type APIRequestContext } from "@playwright/test";
import { hydrated } from "./_w15/hydration";
import {
  cityBySlug,
  cleanup,
  createPlan,
  daysFromNow,
  decideAs,
  joinAs,
  liveCategories,
  loginInBrowser,
  signIn,
  SKIP_REASON,
  SUPABASE_ENABLED,
  unique,
  type Session,
} from "./_w15/supabase";

/**
 * S5 plan page (/p/[id]): logged-out public view, audience rules, link previews, join and share.
 * Runs against the local Supabase stack with plans created here as real users (RLS applies).
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);
test.describe.configure({ mode: "serial" });

const PRIVATE_DESCRIPTION = "E2E-private-description-only-for-signed-in";
const PRIVATE_MEETING = "E2E-private-meeting-gate-7";
const PRIVATE_MAPS = "https://maps.example.com/e2e-private-pin";
const PRIVATE_WOMEN_AREA = "E2E-private-women-area";
const TITLE = unique("E2E Hiking");
const WOMEN_TITLE = unique("E2E Women");
const MEN_TITLE = unique("E2E Men");

let admin: Session;
let maleHost: Session;
let femaleHost: Session;
let male: Session;
let female: Session;
const created: string[] = [];
const ids = { approval: "", open: "", full: "", fullForError: "", women: "", men: "" };

test.beforeAll(async () => {
  [admin, maleHost, femaleHost, male, female] = await Promise.all([
    signIn("admin"),
    signIn("maleHost"),
    signIn("femaleHost"),
    signIn("male"),
    signIn("female"),
  ]);
  const city = await cityBySlug(admin.client, "islamabad");
  const [category] = await liveCategories(admin.client);
  const base = { cityId: city.id, categoryId: category!.id };

  ids.approval = await createPlan({
    ...base,
    host: maleHost,
    title: TITLE,
    startsAt: daysFromNow(3, 2),
    joinMode: "approval",
    capacity: 6,
    costPkr: 500,
    description: PRIVATE_DESCRIPTION,
    meetingPoint: PRIVATE_MEETING,
    mapsUrl: PRIVATE_MAPS,
  });
  ids.open = await createPlan({
    ...base,
    host: maleHost,
    title: unique("E2E Open"),
    startsAt: daysFromNow(4, 2),
    joinMode: "open",
    meetingPoint: PRIVATE_MEETING,
    mapsUrl: PRIVATE_MAPS,
  });
  // Capacity 1, already taken by the male user: the female user can only join the waitlist.
  ids.full = await createPlan({
    ...base,
    host: maleHost,
    title: unique("E2E Full"),
    startsAt: daysFromNow(5, 2),
    joinMode: "open",
    capacity: 1,
  });
  await joinAs(male, ids.full);
  ids.fullForError = await createPlan({
    ...base,
    host: maleHost,
    title: unique("E2E Errors"),
    startsAt: daysFromNow(6, 2),
    joinMode: "approval",
  });
  ids.women = await createPlan({
    ...base,
    host: femaleHost,
    title: WOMEN_TITLE,
    area: PRIVATE_WOMEN_AREA,
    startsAt: daysFromNow(3, 4),
    audience: "women_only",
  });
  ids.men = await createPlan({
    ...base,
    host: maleHost,
    title: MEN_TITLE,
    startsAt: daysFromNow(3, 5),
    audience: "men_only",
  });
  created.push(...Object.values(ids));
});

test.afterAll(async () => {
  if (admin) await cleanup(admin, created);
});

const planUrl = (id: string) => `/p/${id}`;

/** All <meta> tags of a page as name/property to content. */
async function metaTags(request: APIRequestContext, path: string) {
  const res = await request.get(path);
  const html = await res.text();
  const tags = new Map<string, string>();
  for (const tag of html.matchAll(/<meta\s+([^>]*?)\/?>/g)) {
    const attrs = Object.fromEntries(
      [...tag[1]!.matchAll(/([a-zA-Z:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]),
    );
    const key = attrs.property ?? attrs.name;
    if (key && attrs.content !== undefined) tags.set(key, decodeHtml(attrs.content));
  }
  return { html, tags, status: res.status() };
}

const decodeHtml = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");

test.describe("logged out", () => {
  test("shows public fields only", async ({ page, request }) => {
    const res = await page.goto(planUrl(ids.approval));
    expect(res?.status()).toBe(200);

    await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
    await expect(page.getByText("F-7 Markaz")).toBeVisible(); // area
    await expect(page.getByText("0 of 6 filled")).toBeVisible(); // spots meter
    await expect(page.getByText(/PKR\s?500 per person|Rs\.?\s?500 per person/)).toBeVisible();
    await expect(page.getByText(/^Hosted by [A-Za-z]+$/)).toBeVisible(); // first name only, no initial

    // Members-only data is absent from what the server sent, not just hidden by CSS.
    const html = await (await request.get(planUrl(ids.approval))).text();
    for (const hidden of [PRIVATE_DESCRIPTION, PRIVATE_MEETING, PRIVATE_MAPS]) {
      expect(html).not.toContain(hidden);
    }
    await expect(
      page.getByText("The exact meeting point is shared with people who are going."),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Who's going" })).toHaveCount(0);
  });

  test("the join button sends you to sign-in and back to this plan", async ({ page }) => {
    await page.goto(planUrl(ids.approval));
    const join = page.getByRole("link", { name: "Sign in to join" });
    await expect(join).toHaveAttribute(
      "href",
      `/sign-in?next=${encodeURIComponent(planUrl(ids.approval))}`,
    );
    await join.click();
    await expect(page).toHaveURL(new RegExp(`/sign-in\\?next=%2Fp%2F${ids.approval}`));
  });

  test("a women-only plan shows only 'A plan for women. Sign in to see it.'", async ({
    page,
    request,
  }) => {
    const res = await page.goto(planUrl(ids.women));
    expect(res?.status()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: "A plan for women. Sign in to see it." }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      `/sign-in?next=${encodeURIComponent(planUrl(ids.women))}`,
    );

    const html = await (await request.get(planUrl(ids.women))).text();
    expect(html).not.toContain(WOMEN_TITLE);
    expect(html).not.toContain(PRIVATE_WOMEN_AREA);
  });

  test("a men-only plan shows 'A plan for men. Sign in to see it.'", async ({ page }) => {
    await page.goto(planUrl(ids.men));
    await expect(
      page.getByRole("heading", { level: 1, name: "A plan for men. Sign in to see it." }),
    ).toBeVisible();
    await expect(page.getByText(MEN_TITLE)).toHaveCount(0);
  });

  test("a made-up plan id is 'This plan isn't available' (404)", async ({ page }) => {
    const res = await page.goto(planUrl("00000000-0000-4000-8000-00000000dead"));
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "This plan isn't available" })).toBeVisible();
    const notAUuid = await page.goto(planUrl("not-a-plan"));
    expect(notAUuid?.status()).toBe(404);
  });

  test("Urdu: right-to-left page with the Urdu restricted message", async ({
    page,
    context,
    baseURL,
  }) => {
    await context.addCookies([{ name: "NEXT_LOCALE", value: "ur", url: baseURL! }]);
    await page.goto(planUrl(ids.women));
    await expect(page.locator("html")).toHaveAttribute("lang", "ur");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "یہ خواتین کے لیے پلان ہے۔ دیکھنے کے لیے سائن اِن کریں۔",
      }),
    ).toBeVisible();
  });
});

test.describe("link previews (Open Graph)", () => {
  test("a family plan has title, description, image and Twitter card tags", async ({
    request,
    baseURL,
  }) => {
    const { tags, status } = await metaTags(request, planUrl(ids.approval));
    expect(status).toBe(200);

    expect(tags.get("og:title")).toBe(TITLE);
    expect(tags.get("og:description")).toMatch(/6 spots left/);
    expect(tags.get("og:description")).toContain("F-7 Markaz");
    expect(tags.get("og:url")).toBe(`${baseURL}${planUrl(ids.approval)}`);
    expect(tags.get("og:type")).toBe("website");
    expect(tags.get("twitter:card")).toBe("summary_large_image");
    expect(tags.get("twitter:title")).toBe(TITLE);

    const image = tags.get("og:image");
    expect(image).toBe(`${baseURL}/api/og?plan=${ids.approval}`);
    expect(tags.get("twitter:image")).toBe(image);

    // The preview image resolves: 200, PNG, a real picture.
    const png = await request.get(image!);
    expect(png.status()).toBe(200);
    expect(png.headers()["content-type"]).toBe("image/png");
    const body = await png.body();
    expect(body.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a"); // PNG signature
    expect(body.length).toBeGreaterThan(5_000);

    // And nothing private made it into any tag.
    const all = [...(await metaTags(request, planUrl(ids.approval))).tags.values()].join("\n");
    for (const hidden of [PRIVATE_DESCRIPTION, PRIVATE_MEETING, PRIVATE_MAPS]) {
      expect(all).not.toContain(hidden);
    }
  });

  test("a restricted plan gets generic tags and exactly the generic image", async ({ request }) => {
    const { tags } = await metaTags(request, planUrl(ids.women));
    expect(tags.get("og:title")).toBe("A plan on Mahol");
    expect(tags.get("og:description")).not.toContain(PRIVATE_WOMEN_AREA);
    expect(tags.get("robots")).toContain("noindex");

    const restricted = await request.get(`/api/og?plan=${ids.women}`);
    const unknown = await request.get(`/api/og?plan=00000000-0000-4000-8000-00000000dead`);
    const invalid = await request.get(`/api/og?plan=not-a-uuid`);
    for (const res of [restricted, unknown, invalid]) {
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toBe("image/png");
    }
    // Byte-identical: the image cannot reveal that the women-only plan exists.
    const bytes = (await restricted.body()).toString("base64");
    expect((await unknown.body()).toString("base64")).toBe(bytes);
    expect((await invalid.body()).toString("base64")).toBe(bytes);
    // ...and it differs from a real family plan's image.
    const family = await request.get(`/api/og?plan=${ids.approval}`);
    expect((await family.body()).toString("base64")).not.toBe(bytes);
  });

  test("a made-up plan page is noindex and has no preview", async ({ request }) => {
    const { tags, status } = await metaTags(
      request,
      planUrl("00000000-0000-4000-8000-00000000dead"),
    );
    expect(status).toBe(404);
    expect(tags.get("robots")).toContain("noindex");
    expect(tags.has("og:image")).toBe(false);
  });
});

test.describe("audience rules (a different viewer, the same link)", () => {
  test("a man opening a women-only link sees the neutral page, the same as a missing plan", async ({
    page,
    context,
    baseURL,
  }) => {
    await loginInBrowser(context, male, baseURL!);

    const res = await page.goto(planUrl(ids.women));
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "This plan isn't available" })).toBeVisible();
    await expect(page.getByText(WOMEN_TITLE)).toHaveCount(0);
    await expect(page.getByText(PRIVATE_WOMEN_AREA)).toHaveCount(0);
    const forbidden = await page.locator("main").innerText();

    await page.goto(planUrl("00000000-0000-4000-8000-00000000dead"));
    expect(await page.locator("main").innerText()).toBe(forbidden); // indistinguishable from "not found"
    expect(await page.title()).toContain("This plan isn't available");
  });

  test("a woman opening a men-only link sees the neutral page", async ({
    page,
    context,
    baseURL,
  }) => {
    await loginInBrowser(context, female, baseURL!);
    const res = await page.goto(planUrl(ids.men));
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "This plan isn't available" })).toBeVisible();
    await expect(page.getByText(MEN_TITLE)).toHaveCount(0);
  });

  test("the audience's own gender sees the plan", async ({ page, context, baseURL }) => {
    await loginInBrowser(context, female, baseURL!);
    await page.goto(planUrl(ids.women));
    await expect(page.getByRole("heading", { level: 1, name: WOMEN_TITLE })).toBeVisible();
    await expect(page.getByText(PRIVATE_WOMEN_AREA)).toBeVisible();
  });
});

test.describe("joining", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await loginInBrowser(context, female, baseURL!);
  });

  test("approval plan: request, see 'Request sent', host approves, member sees the meeting point", async ({
    page,
  }) => {
    await page.goto(planUrl(ids.approval));
    await hydrated(page.getByRole("button", { name: "Request to join" }));
    // Signed in: description is visible, the meeting point is locked, host name carries the initial.
    await expect(page.getByText(PRIVATE_DESCRIPTION)).toBeVisible();
    await expect(page.getByText(PRIVATE_MEETING)).toHaveCount(0);
    await expect(page.getByText(/^Hosted by [A-Za-z]+ [A-Z]\.$/)).toBeVisible();

    await page.getByRole("button", { name: "Request to join" }).click();
    const state = page.locator("[data-join-state]");
    await expect(state).toHaveAttribute("data-join-state", "requested");
    await expect(state).toContainText("Request sent");
    await expect(page.getByRole("button", { name: "Request to join" })).toHaveCount(0);

    // Reload: the state comes from the database, not from the page.
    await page.reload();
    await expect(page.locator("[data-join-state]")).toHaveAttribute("data-join-state", "requested");
    await expect(page.getByText(PRIVATE_MEETING)).toHaveCount(0);

    // The host approves (as the host, through the RPC): the member now sees the exact meeting point.
    const mine = await joinAs(female, ids.approval); // idempotent: returns the existing membership
    expect(mine.status).toBe("requested");
    await decideAs(maleHost, mine.id, true);
    await page.reload();
    await expect(page.locator("[data-join-state]")).toHaveAttribute("data-join-state", "approved");
    await expect(page.getByText(PRIVATE_MEETING)).toBeVisible();
    await expect(page.getByRole("link", { name: "Open in Maps" })).toHaveAttribute(
      "href",
      PRIVATE_MAPS,
    );
    await expect(page.getByRole("heading", { name: "Who's going" })).toBeVisible();
  });

  test("open plan: 'Join' puts you straight in", async ({ page }) => {
    await page.goto(planUrl(ids.open));
    await hydrated(page.getByRole("button", { name: "Join", exact: true }));
    await page.getByRole("button", { name: "Join", exact: true }).click();
    await expect(page.locator("[data-join-state]")).toHaveAttribute("data-join-state", "approved");
    await expect(page.locator("[data-join-state]")).toContainText("You're going");
    await expect(page.getByText(PRIVATE_MEETING)).toBeVisible();
  });

  test("full plan: offers the waitlist and shows 'You're on the waitlist'", async ({ page }) => {
    await page.goto(planUrl(ids.full));
    await hydrated(page.getByRole("button", { name: "Join the waitlist" }));
    await expect(page.getByText("This plan is full")).toBeVisible();
    await page.getByRole("button", { name: "Join the waitlist" }).click();
    await expect(page.locator("[data-join-state]")).toHaveAttribute(
      "data-join-state",
      "waitlisted",
    );
    await expect(page.locator("[data-join-state]")).toContainText("You're on the waitlist");
  });

  test("a database error shows its own message (plan_not_found)", async ({ page }) => {
    await page.goto(planUrl(ids.fullForError));
    await hydrated(page.getByRole("button", { name: "Request to join" }));
    // Point the form at a plan that doesn't exist: join_plan answers plan_not_found.
    await page.locator('input[name="planId"]').evaluate((el) => {
      (el as HTMLInputElement).value = "00000000-0000-4000-8000-00000000dead";
    });
    await page.getByRole("button", { name: "Request to join" }).click();
    await expect(page.locator("form [role=alert]")).toHaveText(
      "This plan isn't available anymore.",
    );
    // Nothing was joined.
    await expect(page.getByRole("button", { name: "Request to join" })).toBeVisible();
  });

  test("the host sees their own plan, the roster and the meeting point (no join button)", async ({
    page,
    context,
    baseURL,
  }) => {
    await context.clearCookies();
    await loginInBrowser(context, maleHost, baseURL!);
    await page.goto(planUrl(ids.approval));
    await expect(page.getByText("You're hosting this plan.")).toBeVisible();
    await expect(page.getByText(PRIVATE_MEETING)).toBeVisible();
    await expect(page.getByRole("img", { name: /1 person going/ })).toBeVisible(); // the approved member
    await expect(page.getByRole("button", { name: /join/i })).toHaveCount(0);
  });
});

test.describe("sharing", () => {
  test("WhatsApp link first, then copy link with a toast", async ({ page, context, baseURL }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(planUrl(ids.approval));
    await hydrated(page.getByRole("button", { name: "Copy link" }));

    const buttons = page.getByRole("region", { name: "Share this plan" }).locator("a, button");
    await expect(buttons.first()).toHaveText("Share on WhatsApp"); // WhatsApp comes first

    const href = await page.getByRole("link", { name: "Share on WhatsApp" }).getAttribute("href");
    expect(href).toMatch(/^https:\/\/wa\.me\/\?text=/);
    const text = decodeURIComponent(href!.slice(href!.indexOf("text=") + 5));
    expect(text).toContain(TITLE);
    expect(text).toContain(`${baseURL}${planUrl(ids.approval)}`);

    await page.getByRole("button", { name: "Copy link" }).click();
    await expect(page.getByText("Link copied")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      `${baseURL}${planUrl(ids.approval)}`,
    );
  });
});
