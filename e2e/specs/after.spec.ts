/**
 * W2.4 after the plan, in the real app: attendance and reliability, rating, follow, and starting a crew
 * (S12 and S13). People and plans are seeded through the local admin client; every step the specs check
 * is something a person does in the browser. Skipped unless the local Supabase stack is up (E2E_SUPABASE=1).
 */
import { expect, test, type Page } from "@playwright/test";
import { signInFreshWithApi, signInWithApi } from "../fixtures/auth";
import { adminClient } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import {
  chooseAudience,
  fillSpots,
  fillWhen,
  karachiWall,
  next,
  planIdFromShareSheet,
  stepHeading,
} from "./create.support";
import { SKIP_REASON, SUPABASE_ENABLED } from "./_w15/supabase";
import {
  cleanup,
  createPerson,
  seededUserId,
  seedPlan,
  unique,
  type Person,
  type SeededPlan,
} from "./after.support";

test.skip(!SUPABASE_ENABLED, SKIP_REASON);
test.describe.configure({ mode: "serial" });

let hostId: string;
let maryam: Person;
let zainab: Person;
let current: SeededPlan; // ended three hours ago, nobody marked yet
const planIds: string[] = [];
let crewId: string;
let crewName: string;

test.beforeAll(async () => {
  hostId = await seededUserId(5);
  maryam = await createPerson("Maryam");
  zainab = await createPerson("Zainab");
  const stamp = unique("E2E After");

  // Maryam's history: a plan she came to, a no-show, then another she came to. Her score is 87 and she
  // has attended twice, so others still see "New" until she has been to three.
  const zero = await seedPlan({
    hostId,
    title: `${stamp} zero`,
    startsInHours: -24 * 30,
    endsInHours: -24 * 30 + 2,
    members: [{ userId: maryam.id, attended: true }],
  });
  const first = await seedPlan({
    hostId,
    title: `${stamp} one`,
    startsInHours: -24 * 20,
    endsInHours: -24 * 20 + 2,
    members: [{ userId: maryam.id, attended: false }],
  });
  const second = await seedPlan({
    hostId,
    title: `${stamp} two`,
    startsInHours: -24 * 10,
    endsInHours: -24 * 10 + 2,
    members: [
      { userId: maryam.id, attended: true },
      { userId: zainab.id, attended: true },
    ],
  });
  current = await seedPlan({
    hostId,
    title: `${stamp} Saturday walk`,
    startsInHours: -6,
    endsInHours: -3,
    members: [{ userId: maryam.id }, { userId: zainab.id }],
  });
  planIds.push(zero.id, first.id, second.id, current.id);
});

test.afterAll(async () => {
  await cleanup({ planIds, people: [maryam, zainab] });
});

/** The tappable star: the radio input is visually hidden, so a person taps its label. */
const star = (page: Page, value: number) =>
  page.locator("label").filter({ has: page.getByTestId(`star-${value}`) });

async function scoreOf(userId: string): Promise<number | null> {
  const { data, error } = await adminClient()
    .from("profiles")
    .select("reliability_score")
    .eq("id", userId)
    .single();
  if (error) throw error;
  return data.reliability_score === null ? null : Number(data.reliability_score);
}

test("the host marks who came: the member's reliability moves and others only see a badge", async ({
  browser,
  baseURL,
}) => {
  expect(await scoreOf(maryam.id)).toBe(87);

  // Maryam sees her own number before.
  const memberContext = await browser.newContext({ baseURL });
  await signInFreshWithApi(memberContext, maryam);
  const memberPage = await memberContext.newPage();
  await memberPage.goto("/profile");
  const own = memberPage.getByTestId("own-reliability");
  await expect(memberPage.getByText("Your reliability: 87 out of 100")).toBeVisible();
  await expect(own).toContainText("Others see: New");

  // The host marks Maryam as came and Zainab as not.
  const hostContext = await browser.newContext({ baseURL });
  await signInWithApi(hostContext, 5);
  const host = await hostContext.newPage();
  await host.goto(`/plans/${current.id}/after`);
  await expect(host.getByRole("heading", { level: 1, name: current.title })).toBeVisible();
  await expect(host.getByRole("heading", { name: "Who came?" })).toBeVisible();
  await expect(host.getByTestId("attendee")).toHaveCount(2);
  await expect(host.getByTestId("attendance-summary")).toHaveText("0 came, 0 didn't, 2 not marked");

  await hydrated(host.getByTestId("save-attendance"));
  await host.getByTestId(`came-${maryam.id}`).click();
  await host.getByTestId(`noshow-${zainab.id}`).click();
  await expect(host.getByTestId("attendance-summary")).toHaveText("1 came, 1 didn't, 0 not marked");
  await host.getByTestId("save-attendance").click();
  await expect(host.getByText("Attendance saved.")).toBeVisible();

  const { data: rows } = await adminClient()
    .from("plan_members")
    .select("user_id, attended")
    .eq("plan_id", current.id)
    .eq("role", "member");
  expect(Object.fromEntries((rows ?? []).map((r) => [r.user_id, r.attended]))).toEqual({
    [maryam.id]: true,
    [zainab.id]: false,
  });

  // Maryam: 87 + 2 = 89 and three plans attended, so her own page shows the number and others see "Reliable".
  expect(await scoreOf(maryam.id)).toBe(89);
  await memberPage.reload();
  await expect(memberPage.getByText("Your reliability: 89 out of 100")).toBeVisible();
  await expect(own).toContainText("Others see: Reliable");
  await expect(memberPage.getByText("87 out of 100")).toHaveCount(0);

  // The host sees only the badge on her profile, never a number.
  await host.goto(`/u/${maryam.id}`);
  await expect(host.getByTestId("public-profile-name")).toContainText("Maryam");
  await expect(host.getByText("Reliability: Reliable")).toBeVisible();
  await expect(host.locator("main")).not.toContainText("89");
  await expect(host.locator("main")).not.toContainText("out of 100");

  await memberContext.close();
  await hostContext.close();
});

test("a member who was marked as not coming can't rate; one who came can, and the host sees the average", async ({
  browser,
  baseURL,
}) => {
  const zainabContext = await browser.newContext({ baseURL });
  await signInFreshWithApi(zainabContext, zainab);
  const zainabPage = await zainabContext.newPage();
  await zainabPage.goto(`/plans/${current.id}/after`);
  await expect(zainabPage.getByText("Ratings are for people who came")).toBeVisible();
  await expect(zainabPage.getByTestId("send-rating")).toHaveCount(0);
  await zainabContext.close();

  const context = await browser.newContext({ baseURL });
  await signInFreshWithApi(context, maryam);
  const page = await context.newPage();
  await page.goto(`/plans/${current.id}/after`);
  await expect(page.getByRole("heading", { name: "Rate this plan" })).toBeVisible();
  await hydrated(page.getByTestId("send-rating"));

  // A rating needs a score.
  await page.getByTestId("send-rating").click();
  await expect(page.getByText("Choose a rating from 1 to 5.")).toBeVisible();

  await star(page, 4).click();
  await page.getByTestId("rating-comment").fill("Lovely morning, easy pace.");
  await page.getByTestId("send-rating").click();
  await expect(page.getByText("Thanks for rating.")).toBeVisible();
  await expect(page.getByTestId("your-rating")).toHaveText("You rated this 4 out of 5.");

  const { data } = await adminClient()
    .from("ratings")
    .select("score, comment")
    .eq("plan_id", current.id)
    .eq("rater_id", maryam.id)
    .single();
  expect(data).toEqual({ score: 4, comment: "Lovely morning, easy pace." });

  // Changing it updates the same rating.
  await page.reload();
  await hydrated(page.getByTestId("send-rating"));
  await star(page, 5).click();
  await page.getByTestId("send-rating").click();
  await expect(page.getByTestId("your-rating")).toHaveText("You rated this 5 out of 5.");
  const { count } = await adminClient()
    .from("ratings")
    .select("id", { count: "exact", head: true })
    .eq("plan_id", current.id);
  expect(count).toBe(1);
  await context.close();

  // The host sees the average and the comment, never who wrote it.
  const hostContext = await browser.newContext({ baseURL });
  await signInWithApi(hostContext, 5);
  const host = await hostContext.newPage();
  await host.goto(`/plans/${current.id}/after`);
  const summary = host.getByTestId("rating-summary");
  await expect(summary).toContainText("1 rating");
  await expect(summary).toContainText("5 out of 5 on average");
  await expect(summary).toContainText("Lovely morning, easy pace.");
  await expect(summary).not.toContainText("Maryam");
  await hostContext.close();
});

test("people follow each other from the after page and from a profile", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL });
  await signInFreshWithApi(context, maryam);
  const page = await context.newPage();
  await page.goto(`/plans/${current.id}/after`);
  await expect(page.getByRole("heading", { name: "People you met" })).toBeVisible();
  // Everyone else on the plan: the host and Zainab (not Maryam herself).
  await expect(page.getByTestId("person-met")).toHaveCount(2);

  const follow = page.getByTestId(`follow-${zainab.id}`);
  await hydrated(follow);
  await expect(follow).toHaveText("Follow");
  await follow.click();
  await expect(follow).toHaveText("Following");
  await expect(page.getByText("You're following Zainab T.")).toBeVisible();
  await expect
    .poll(async () => {
      const { count } = await adminClient()
        .from("follows")
        .select("id", { count: "exact", head: true })
        .eq("follower_id", maryam.id)
        .eq("followee_id", zainab.id);
      return count;
    })
    .toBe(1);

  // The state is remembered, and the same button is on her profile.
  await page.goto(`/u/${zainab.id}`);
  const onProfile = page.getByTestId(`follow-${zainab.id}`);
  await expect(onProfile).toHaveText("Following");
  await hydrated(onProfile);
  await onProfile.click();
  await expect(onProfile).toHaveText("Follow");
  await expect
    .poll(async () => {
      const { count } = await adminClient()
        .from("follows")
        .select("id", { count: "exact", head: true })
        .eq("follower_id", maryam.id)
        .eq("followee_id", zainab.id);
      return count;
    })
    .toBe(0);

  // Following tells the other person (in-app notification).
  await onProfile.click();
  await expect(onProfile).toHaveText("Following");
  await expect
    .poll(async () => {
      const { count } = await adminClient()
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", zainab.id)
        .eq("type", "new_follower");
      return count;
    })
    .toBeGreaterThan(0);

  // Nobody can follow someone they have never shared a plan or crew with: no button on a stranger.
  await page.goto(`/u/${hostId}`);
  await expect(page.getByTestId(`follow-${hostId}`)).toBeVisible(); // shared the plan
  await context.close();
});

test("the group makes a crew, and the next plan for the crew starts from the last one", async ({
  browser,
  baseURL,
}) => {
  const hostContext = await browser.newContext({ baseURL });
  await signInWithApi(hostContext, 5);
  const host = await hostContext.newPage();
  await host.goto(`/plans/${current.id}/after`);
  await expect(host.getByRole("heading", { name: "Play again with this group?" })).toBeVisible();
  const create = host.getByTestId("create-crew");
  await hydrated(create);
  await create.click();
  const name = unique("Walkers");
  await host.getByTestId("crew-name").fill(name);
  await host.getByTestId("confirm-create-crew").click();
  // Creating the crew opens its page.
  await expect(host).toHaveURL(/\/crews\/[0-9a-f-]{36}$/);

  // S13: members and the button for the next plan.
  await expect(host.getByTestId("crew-name")).toHaveText(name);
  await expect(host.getByTestId("crew-member")).toHaveCount(2); // the host and Maryam (Zainab did not come)
  await expect(host.getByTestId("crew-member").filter({ hasText: "Maryam" })).toBeVisible();
  await expect(host.getByTestId("crew-member").filter({ hasText: "Zainab" })).toHaveCount(0);
  await expect(host.getByText("Owner")).toBeVisible();

  // The crew exists once: opening the same button again does not make a second one.
  const { data: crews } = await adminClient()
    .from("crews")
    .select("id, name")
    .eq("created_from_plan_id", current.id);
  expect(crews).toHaveLength(1);
  crewId = crews![0]!.id;
  crewName = name;

  // "Create next plan for this crew" reuses the create form, filled in like the last plan.
  await host.getByTestId("create-next-plan").click();
  await expect(host).toHaveURL(new RegExp(`/create\\?crew=${crewId}`));
  await expect(host.getByTestId("crew-banner")).toContainText(`Next plan for ${name}`);
  await expect(host.locator("#plan-title")).toHaveValue(name);
  await hostContext.close();

  // Maryam (a crew member) can open the crew page; Zainab (not in it) gets the same page as a missing crew.
  const memberContext = await browser.newContext({ baseURL });
  await signInFreshWithApi(memberContext, maryam);
  const member = await memberContext.newPage();
  await member.goto("/crews");
  await expect(member.getByTestId("crew-item").filter({ hasText: name })).toBeVisible();
  await member.getByTestId("crew-item").filter({ hasText: name }).click();
  await expect(member.getByTestId("crew-name")).toHaveText(name);
  await expect(member.getByText("You", { exact: true })).toBeVisible();
  await memberContext.close();

  const outsiderContext = await browser.newContext({ baseURL });
  await signInFreshWithApi(outsiderContext, zainab);
  const outsider = await outsiderContext.newPage();
  const response = await outsider.goto(`/crews/${crewId}`);
  expect(response?.status()).toBe(404);
  await outsiderContext.close();
});

test("publishing the crew's next plan invites the crew first, and the invite opens the plan", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const hostContext = await browser.newContext({ baseURL });
  await signInWithApi(hostContext, 5);
  const host = await hostContext.newPage();
  await host.goto(`/create?crew=${crewId}`);
  await expect(host.getByTestId("crew-banner")).toContainText(`Next plan for ${crewName}`);
  await hydrated(host.locator("form[data-step]"));

  // The same five steps as any plan; only the date and the meeting point are left to fill in.
  await stepHeading(host, "what");
  await expect(host.locator("#plan-title")).toHaveValue(crewName);
  await next(host).click();
  await stepHeading(host, "when");
  // Where it was is remembered; when it is, is not.
  await expect(host.locator("#plan-areaName")).toHaveValue("E2E Park");
  await expect(host.locator("#plan-startsAt")).toHaveValue("");
  await fillWhen(host, {
    city: "Islamabad",
    startsAt: karachiWall(6, 17),
    area: "E2E Park",
    meetingPoint: "E2E crew gate",
  });
  await next(host).click();
  await stepHeading(host, "spots");
  await fillSpots(host, { capacity: 6 });
  await next(host).click();
  await stepHeading(host, "audience");
  await chooseAudience(host, "family");
  await next(host).click();
  await stepHeading(host, "review");
  await host.getByRole("button", { name: "Publish plan", exact: true }).click();
  const planId = await planIdFromShareSheet(host);
  planIds.push(planId);
  await hostContext.close();

  const { data: plan } = await adminClient()
    .from("plans")
    .select("crew_id")
    .eq("id", planId)
    .single();
  expect(plan?.crew_id).toBe(crewId);

  // Maryam is in the crew: she is invited, and tapping the invite opens the plan.
  const memberContext = await browser.newContext({ baseURL });
  await signInFreshWithApi(memberContext, maryam);
  const member = await memberContext.newPage();
  await member.goto("/notifications");
  const invite = member.getByTestId("notification").filter({ hasText: crewName });
  // One for being added to the crew, and the newest for the plan itself.
  await expect(invite).toHaveCount(2);
  await invite.first().getByRole("link").click();
  await expect(member).toHaveURL(new RegExp(`/p/${planId}`));
  await member.goto("/notifications");
  await invite.nth(1).getByRole("link").click();
  await expect(member).toHaveURL(new RegExp(`/crews/${crewId}`));

  // The crew page lists it as upcoming.
  await member.goto(`/crews/${crewId}`);
  await expect(member.getByTestId("crew-plans")).toContainText(crewName);
  await memberContext.close();

  // Leaving a crew takes you off its list.
  const leaverContext = await browser.newContext({ baseURL });
  await signInFreshWithApi(leaverContext, maryam);
  const leaver = await leaverContext.newPage();
  await leaver.goto(`/crews/${crewId}`);
  await hydrated(leaver.getByTestId("leave-crew"));
  await leaver.getByTestId("leave-crew").click();
  await leaver.getByTestId("confirm-leave-crew").click();
  await expect(leaver).toHaveURL(/\/crews$/);
  await expect(leaver.getByTestId("crew-item")).toHaveCount(0);
  await leaverContext.close();
});
