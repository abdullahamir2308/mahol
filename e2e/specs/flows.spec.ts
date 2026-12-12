import { expect, test } from "@playwright/test";
import {
  claimFreshSignupPhone,
  completeOnboardingViaUi,
  deleteUserByPhone,
  enterCodeViaUi,
  requestCodeViaUi,
  signInWithApi,
} from "../fixtures/auth";
import { hydrated } from "./_w15/hydration";
import {
  cleanup,
  createCity,
  createPlan,
  daysFromNow,
  liveCategories,
  loginInBrowser,
  signIn,
  SKIP_REASON,
  SUPABASE_ENABLED,
  unique,
  type Session,
  type TestCity,
} from "./_w15/supabase";

/**
 * docs/design.md §2.5 flows 1-3 as whole journeys (the steps are also covered one by one in the other
 * specs; see docs/qa/phase-1/e2e-coverage.md for the map). Plans are set up through the API in a city of our
 * own; everything a person does is done in the UI.
 *
 *   1. Join:   Discover -> card -> plan page -> request -> host approves -> member sees the meeting point
 *   2. Host:   "+" in the navigation -> the stepper (publish, share sheet and manage requests: golden-path)
 *   3. Share-in: shared link, logged out -> sign in (new number) -> onboarding -> same plan -> join
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);
test.describe.configure({ mode: "serial" });

const MEETING = "E2E-flows-meeting-gate-5";

let admin: Session;
let maleHost: Session; // user 5, Fahad F.
let city: TestCity;
let categoryId: string;
const planIds: string[] = [];

test.beforeAll(async () => {
  [admin, maleHost] = await Promise.all([signIn("admin"), signIn("maleHost")]);
  city = await createCity(admin);
  const [category] = await liveCategories(admin.client);
  categoryId = category!.id;
});

test.afterAll(async () => {
  if (admin) await cleanup(admin, planIds, city?.id);
});

async function newPlan(title: string, joinMode: "open" | "approval") {
  const id = await createPlan({
    host: maleHost,
    cityId: city.id,
    categoryId,
    title,
    startsAt: daysFromNow(4, 3),
    joinMode,
    capacity: 6,
    meetingPoint: MEETING,
  });
  planIds.push(id);
  return id;
}

test("flow 1: Discover -> plan page -> request -> host approves -> member sees the meeting point", async ({
  browser,
}) => {
  const title = unique("E2E Flow1");
  const id = await newPlan(title, "approval");
  const { use } = test.info().project;

  // The member browses Discover in the city and taps the card.
  const guestContext = await browser.newContext({ ...use });
  await signInWithApi(guestContext, 1);
  const guest = await guestContext.newPage();
  await guest.goto(`/discover?city=${city.slug}`);
  const card = guest.locator("li[data-plan-card]").filter({ hasText: title });
  await expect(card).toBeVisible();
  await card.getByRole("link").first().click();
  await guest.waitForURL((url) => url.pathname === `/p/${id}`);
  await expect(guest.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(guest.getByText(MEETING)).toHaveCount(0);

  // Asks to join: the page says so and survives a reload.
  const request = guest.getByRole("button", { name: "Request to join" });
  await hydrated(request);
  await request.click();
  await expect(guest.locator("[data-join-state]")).toHaveAttribute("data-join-state", "requested");
  await guest.reload();
  await expect(guest.locator("[data-join-state]")).toHaveAttribute("data-join-state", "requested");

  // The host answers in S7.
  const hostContext = await browser.newContext({ ...use });
  await loginInBrowser(hostContext, maleHost, use.baseURL!);
  const host = await hostContext.newPage();
  await host.goto(`/plans/${id}/requests`);
  const approve = host.getByRole("button", { name: "Approve Bilal B." });
  await hydrated(approve);
  await approve.click();
  await expect(host.getByText("Bilal B. approved")).toBeVisible();

  // The member now sees where to meet.
  await guest.reload();
  await expect(guest.locator("[data-join-state]")).toHaveAttribute("data-join-state", "approved");
  await expect(guest.getByText(MEETING)).toBeVisible();

  await hostContext.close();
  await guestContext.close();
});

test("flow 2: the + in the navigation opens the host stepper", async ({ browser }) => {
  const context = await browser.newContext({ ...test.info().project.use });
  await signInWithApi(context, 5);
  const page = await context.newPage();
  await page.goto("/discover");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

  await page.getByRole("link", { name: "Host a plan" }).first().click();
  await page.waitForURL((url) => url.pathname === "/create");
  await expect(page.getByRole("heading", { level: 1, name: "Host a plan" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Cover and title" })).toBeVisible();
  await context.close();
});

test("flow 3: shared link -> sign in with a new number -> onboarding -> the same plan -> join", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const title = unique("E2E Flow3");
  const id = await newPlan(title, "open");
  const planPath = `/p/${id}`;
  const { phone, national } = await claimFreshSignupPhone();

  const context = await browser.newContext({ ...test.info().project.use });
  const page = await context.newPage();
  try {
    // The link opens without signing in; the meeting point is not part of the public view.
    await page.goto(planPath);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page.getByText(MEETING)).toHaveCount(0);

    // Join -> sign in. The plan is the return address all the way through.
    await page.getByRole("link", { name: "Sign in to join" }).click();
    await page.waitForURL((url) => url.pathname === "/sign-in");
    expect(new URL(page.url()).searchParams.get("next")).toBe(planPath);
    await requestCodeViaUi(page, national);
    await enterCodeViaUi(page);
    await page.waitForURL((url) => url.pathname === "/onboarding");
    expect(new URL(page.url()).searchParams.get("next")).toBe(planPath);
    await completeOnboardingViaUi(page, { firstName: "Hina", lastInitial: "M", gender: "female" });

    // Back on the same plan, ready to join: one tap puts her in and shows the meeting point.
    await page.waitForURL((url) => url.pathname === planPath, { timeout: 20_000 });
    const join = page.getByRole("button", { name: "Join", exact: true });
    await hydrated(join);
    await join.click();
    await expect(page.locator("[data-join-state]")).toHaveAttribute("data-join-state", "approved");
    await expect(page.getByText(MEETING)).toBeVisible();
  } finally {
    await context.close();
    await deleteUserByPhone(phone);
  }
});
