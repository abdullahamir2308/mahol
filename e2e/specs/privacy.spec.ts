import { createClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { createFreshUser, deleteFreshUser, type FreshUser } from "../fixtures/auth";
import { adminClient, localSupabase } from "../fixtures/supabase";
import {
  cleanup,
  removeCity,
  createCity,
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
  type Actor,
  type Session,
  type TestCity,
} from "./_w15/supabase";

/**
 * docs/00-overview.md §3.5: one e2e test per privacy rule, driven through the UI so they keep passing
 * however the data layer reads profiles (views, RPCs). A viewer's page must not carry the private value
 * anywhere in its HTML (text, aria-labels, alt text, the streamed React payload), not only be visually hidden.
 *
 *   hide_from_men  a man never sees a woman who hides from men: not her profile, not as a host card, not
 *                  in Discover, not in the "who's going" faces. Women still see her.
 *   meeting point  only the host and APPROVED members see the exact meeting point; a person who has
 *                  asked (requested), is waitlisted or was declined does not.
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);
test.describe.configure({ mode: "serial" });

const HIDDEN_NAME = "Zarqaish"; // distinctive: not in the seed, so any hit is a leak
const HIDDEN_INITIAL = "Q";
const MEETING = "E2E-privacy-meeting-gate-31";
const MAPS = "https://maps.example.com/e2e-privacy-pin-31";

let admin: Session;
let maleHost: Session; // user 5
let male: Session; // user 1
let female: Session; // user 2
let city: TestCity;
let categoryId: string;
let hidden: Actor; // a woman with "hide my profile from men" on
let hiddenUser: FreshUser | undefined;
const planIds: string[] = [];

test.beforeAll(async () => {
  [admin, maleHost, male, female] = await Promise.all([
    signIn("admin"),
    signIn("maleHost"),
    signIn("male"),
    signIn("female"),
  ]);
  city = await createCity(admin);
  const [category] = await liveCategories(admin.client);
  categoryId = category!.id;

  // A brand-new woman, onboarded as the real RPC does it, with hide_from_men switched on.
  hiddenUser = await createFreshUser();
  const { url, publishableKey } = localSupabase();
  const client = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signedIn = await client.auth.signInWithPassword({
    phone: hiddenUser.phone,
    password: hiddenUser.password,
  });
  if (signedIn.error) throw signedIn.error;
  const interests = await adminClient().from("interests").select("id").limit(3);
  if (interests.error || !interests.data?.length) throw new Error("no interests in the seed");
  const onboarded = await client.rpc("complete_onboarding", {
    p_first_name: HIDDEN_NAME,
    p_last_initial: HIDDEN_INITIAL,
    p_gender: "female",
    p_is_adult: true,
    p_city_id: city.id,
    p_interest_ids: interests.data.map((row) => row.id as string),
    p_locale: "en",
  });
  if (onboarded.error) throw onboarded.error;
  const flagged = await adminClient()
    .from("profiles")
    .update({ hide_from_men: true })
    .eq("id", hiddenUser.id);
  if (flagged.error) throw flagged.error;
  hidden = { client, userId: hiddenUser.id };
});

test.afterAll(async () => {
  if (admin) await cleanup(admin, planIds);
  await deleteFreshUser(hiddenUser);
  if (admin) await removeCity(admin, city?.id);
});

const newPlan = async (over: Partial<Parameters<typeof createPlan>[0]> & { title: string }) => {
  const id = await createPlan({
    host: maleHost,
    cityId: city.id,
    categoryId,
    startsAt: daysFromNow(3, 3),
    joinMode: "open",
    meetingPoint: MEETING,
    mapsUrl: MAPS,
    ...over,
  });
  planIds.push(id);
  return id;
};

/** A page opened as `session` (or logged out), in a context of its own. */
async function openAs(browser: Browser, session: Session | null, path: string) {
  const { use } = test.info().project;
  const context = await browser.newContext({ ...use });
  if (session) await loginInBrowser(context, session, use.baseURL!);
  const page = await context.newPage();
  await page.goto(path);
  return { page, context };
}

/** The whole document, including aria-labels, alt text and the streamed React payload. */
async function expectAbsent(page: Page, ...values: string[]) {
  const html = await page.content();
  for (const value of values)
    expect(html, `"${value}" must not be anywhere in the page`).not.toContain(value);
}

test.describe("hide_from_men", () => {
  test("a woman who hides from men is not shown as host to a man, to a visitor, or in Discover", async ({
    browser,
  }) => {
    const title = unique("E2E Hidden host");
    const id = await newPlan({ title, host: hidden, meetingPoint: undefined, mapsUrl: undefined });

    // A man can open the plan (it is a family plan) but the host card is not there at all.
    const man = await openAs(browser, male, `/p/${id}`);
    await expect(man.page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(man.page.getByText(/^Hosted by /)).toHaveCount(0);
    await expect(man.page.getByRole("region", { name: "Host", exact: true })).toHaveCount(0);
    await expectAbsent(man.page, HIDDEN_NAME, hiddenUser!.id);

    // A logged-out visitor could be anyone: the same.
    const visitor = await openAs(browser, null, `/p/${id}`);
    await expect(visitor.page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(visitor.page.getByText(/^Hosted by /)).toHaveCount(0);
    await expectAbsent(visitor.page, HIDDEN_NAME, hiddenUser!.id);

    // Discover: the card exists, without her face or name.
    const feed = await openAs(browser, male, `/discover?city=${city.slug}`);
    const card = feed.page.locator("li[data-plan-card]").filter({ hasText: title });
    await expect(card).toBeVisible();
    await expectAbsent(feed.page, HIDDEN_NAME, hiddenUser!.id);

    // A woman sees her as the host: the rule is about men, the page is not just broken.
    const woman = await openAs(browser, female, `/p/${id}`);
    await expect(woman.page.getByText(`Hosted by ${HIDDEN_NAME} ${HIDDEN_INITIAL}.`)).toBeVisible();

    await Promise.all([man, visitor, feed, woman].map((v) => v.context.close()));
  });

  test("going to the same plan as her never reveals her: the count is honest, the face and name are absent", async ({
    browser,
  }) => {
    const title = unique("E2E Hidden member");
    const id = await newPlan({ title, joinMode: "open", capacity: 6 });
    await joinAs(hidden, id);
    await joinAs(male, id);
    await joinAs(female, id);

    // The man who joined sees "who's going": three people, but not her.
    const man = await openAs(browser, male, `/p/${id}`);
    await expect(man.page.getByRole("heading", { name: "Who's going" })).toBeVisible();
    await expect(man.page.getByRole("img", { name: /3 people going/ })).toBeVisible();
    await expectAbsent(man.page, HIDDEN_NAME, hiddenUser!.id);

    // The male host sees the same three, still without her name or profile link.
    const host = await openAs(browser, maleHost, `/p/${id}`);
    await expect(host.page.getByText("You're hosting this plan.")).toBeVisible();
    await expect(host.page.getByRole("img", { name: /3 people going/ })).toBeVisible();
    await expectAbsent(host.page, HIDDEN_NAME, hiddenUser!.id);

    // Another woman who is going does see her.
    const woman = await openAs(browser, female, `/p/${id}`);
    await expect(woman.page.getByRole("img", { name: /3 people going/ })).toBeVisible();
    await expect(woman.page.getByText(new RegExp(HIDDEN_NAME)).first()).toBeVisible();

    await Promise.all([man, host, woman].map((v) => v.context.close()));
  });

  test("a request from her reaches the host as a private member, not by name", async ({
    browser,
  }) => {
    const title = unique("E2E Hidden request");
    const id = await newPlan({ title, joinMode: "approval", capacity: 4 });
    await joinAs(hidden, id);

    const { page, context } = await openAs(browser, maleHost, `/plans/${id}/requests`);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    await expect(page.getByTestId("pending-request")).toHaveCount(1);
    await expect(page.getByTestId("pending-request")).toContainText("Private member");
    await expectAbsent(page, HIDDEN_NAME, hiddenUser!.id);
    await context.close();
  });
});

test.describe("exact meeting point", () => {
  /** True when neither the text nor the maps link of the meeting point is anywhere in the page. */
  async function expectMeetingPointLocked(page: Page) {
    await expect(
      page.getByText("The exact meeting point is shared with people who are going."),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Open in Maps" })).toHaveCount(0);
    await expectAbsent(page, MEETING, MAPS);
  }

  test("a person who asked, is waitlisted or was declined cannot see it; once approved they can", async ({
    browser,
  }) => {
    // Approval plan with one spot: the man's pending request holds it, the woman goes to the waitlist.
    const id = await newPlan({
      title: unique("E2E Meeting point"),
      joinMode: "approval",
      capacity: 1,
    });
    const asked = await joinAs(male, id);
    expect(asked.status).toBe("requested");
    const waiting = await joinAs(female, id);
    expect(waiting.status).toBe("waitlisted");

    const requested = await openAs(browser, male, `/p/${id}`);
    await expect(requested.page.locator("[data-join-state]")).toHaveAttribute(
      "data-join-state",
      "requested",
    );
    await expectMeetingPointLocked(requested.page);

    const waitlisted = await openAs(browser, female, `/p/${id}`);
    await expect(waitlisted.page.locator("[data-join-state]")).toHaveAttribute(
      "data-join-state",
      "waitlisted",
    );
    await expectMeetingPointLocked(waitlisted.page);

    // Someone who never asked sees the same locked card.
    const stranger = await openAs(browser, null, `/p/${id}`);
    await expect(stranger.page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectAbsent(stranger.page, MEETING, MAPS);

    // The host approves the man: now he (and only he) sees it.
    await decideAs(maleHost, asked.id, true);
    await requested.page.reload();
    await expect(requested.page.locator("[data-join-state]")).toHaveAttribute(
      "data-join-state",
      "approved",
    );
    await expect(requested.page.getByText(MEETING)).toBeVisible();
    await expect(requested.page.getByRole("link", { name: "Open in Maps" })).toHaveAttribute(
      "href",
      MAPS,
    );
    await waitlisted.page.reload();
    await expectMeetingPointLocked(waitlisted.page);

    await Promise.all([requested, waitlisted, stranger].map((v) => v.context.close()));
  });

  test("a declined request does not unlock it", async ({ browser }) => {
    const id = await newPlan({ title: unique("E2E Declined"), joinMode: "approval", capacity: 3 });
    const asked = await joinAs(male, id);
    await decideAs(maleHost, asked.id, false);

    const declined = await openAs(browser, male, `/p/${id}`);
    await expect(declined.page.getByRole("heading", { level: 1 })).toBeVisible();
    await expectAbsent(declined.page, MEETING, MAPS);
    await declined.context.close();
  });
});
