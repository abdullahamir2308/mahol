import { expect, test, type Page } from "@playwright/test";
import { signInWithApi } from "../fixtures/auth";
import { hydrated } from "./_w15/hydration";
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
  type Session,
} from "./_w15/supabase";
import { unique } from "./create.support";

/**
 * S7 requests and S8 My plans (W1.6): approve and decline, the capacity warning, the waitlist, leaving
 * a plan. Plans are set up through the API as real users (RLS applies); everything the host and the
 * members do is done in the real UI.
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);
test.describe.configure({ mode: "serial" });

let admin: Session;
let host: Session;
let bilal: Session; // user 1, male
let zainab: Session; // user 2, female
let usman: Session; // user 3, male (admin account, used as a third person)
let base: { cityId: string; categoryId: string };
const planIds: string[] = [];

const TITLES = {
  last: unique("E2E Last spot"),
  decline: unique("E2E Decline"),
  promote: unique("E2E Promote"),
};

test.beforeAll(async () => {
  [admin, host, bilal, zainab, usman] = await Promise.all([
    signIn("admin"),
    signIn("maleHost"),
    signIn("male"),
    signIn("female"),
    signIn("admin"),
  ]);
  const city = await cityBySlug(admin.client, "islamabad");
  const [category] = await liveCategories(admin.client);
  base = { cityId: city.id, categoryId: category!.id };
});

test.afterAll(async () => {
  if (admin) await cleanup(admin, planIds);
});

const newPlan = async (
  over: Parameters<typeof createPlan>[0] extends infer P ? Partial<P> : never,
) => {
  const id = await createPlan({
    host,
    ...base,
    title: "unset",
    startsAt: daysFromNow(4, 2),
    meetingPoint: "E2E private gate 12",
    ...over,
  });
  planIds.push(id);
  return id;
};

const summary = (page: Page) => page.getByTestId("roster-summary");

test("the capacity warning appears on the last spot, and approving fills the plan", async ({
  browser,
}) => {
  const id = await newPlan({ title: TITLES.last, joinMode: "approval", capacity: 2 });
  await joinAs(bilal, id);
  await joinAs(zainab, id);
  await joinAs(usman, id); // the plan is "full" of pending requests: this one waits on the waitlist

  const context = await browser.newContext({ ...test.info().project.use });
  const page = await context.newPage();
  await signInWithApi(context, 5);
  await page.goto(`/plans/${id}/requests`);

  await expect(page.getByRole("heading", { level: 1, name: TITLES.last })).toBeVisible();
  await expect(summary(page)).toHaveText("0 going, 2 waiting for your answer, 1 on the waitlist");
  await expect(page.getByTestId("pending-request")).toHaveCount(2);
  await expect(page.getByTestId("waitlisted-member")).toHaveCount(1);

  // The first approval leaves a spot: no warning, it just happens.
  const first = page.getByRole("button", { name: "Approve Bilal B." });
  await hydrated(first);
  await first.click();
  await expect(page.getByText("Bilal B. approved")).toBeVisible();
  await expect(summary(page)).toHaveText("1 going, 1 waiting for your answer, 1 on the waitlist");

  // The second takes the last spot: the host is asked first.
  const last = page.getByRole("button", { name: "Approve Zainab C." });
  await last.click();
  const dialog = page.getByRole("dialog", { name: "Approve your last spot?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Not yet" }).click();
  await expect(summary(page)).toHaveText("1 going, 1 waiting for your answer, 1 on the waitlist");

  await last.click();
  await page
    .getByRole("dialog", { name: "Approve your last spot?" })
    .getByRole("button", { name: "Approve", exact: true })
    .click();
  await expect(summary(page)).toHaveText("2 going, 0 waiting for your answer, 1 on the waitlist");
  await expect(page.getByTestId("going-member")).toHaveCount(2);
  await expect(
    page.getByText("Your plan is full. People who ask now join the waitlist."),
  ).toBeVisible();

  await context.close();
});

test("declining moves the waitlist up", async ({ browser }) => {
  const id = await newPlan({ title: TITLES.decline, joinMode: "approval", capacity: 1 });
  await joinAs(bilal, id);
  await joinAs(zainab, id); // waitlisted: the one spot is held by Bilal's pending request

  const context = await browser.newContext({ ...test.info().project.use });
  const page = await context.newPage();
  await signInWithApi(context, 5);
  await page.goto(`/plans/${id}/requests`);
  await expect(summary(page)).toHaveText("0 going, 1 waiting for your answer, 1 on the waitlist");
  await expect(
    page.getByText("Declining a request moves the next person on the waitlist up."),
  ).toBeVisible();

  const decline = page.getByRole("button", { name: "Decline Bilal B." });
  await hydrated(decline);
  await decline.click();
  await expect(page.getByText("Request declined")).toBeVisible();
  await expect(summary(page)).toHaveText("0 going, 1 waiting for your answer, 0 on the waitlist");
  await expect(page.getByTestId("pending-request")).toContainText("Zainab C.");

  await context.close();
});

test("after raising the capacity the host moves people up from the waitlist", async ({
  browser,
}) => {
  const id = await newPlan({ title: TITLES.promote, joinMode: "open", capacity: 1 });
  await joinAs(bilal, id); // open plan: approved at once
  await joinAs(zainab, id); // full: waitlisted

  const context = await browser.newContext({ ...test.info().project.use });
  const page = await context.newPage();
  await signInWithApi(context, 5);
  await page.goto(`/plans/${id}/requests`);
  await expect(summary(page)).toHaveText("1 going, 0 waiting for your answer, 1 on the waitlist");
  // No free spot yet: nothing to move up.
  await expect(page.getByRole("button", { name: /^Move .* up$/ })).toHaveCount(0);

  const { error } = await host.client.from("plans").update({ capacity: 3 }).eq("id", id);
  expect(error).toBeNull();
  await page.reload();
  const promote = page.getByRole("button", { name: "Move 1 person up" });
  await expect(
    page.getByText("You have free spots. Move people up from the waitlist to fill them."),
  ).toBeVisible();
  await hydrated(promote);
  await promote.click();
  await expect(page.getByText("1 person moved up")).toBeVisible();
  await expect(summary(page)).toHaveText("2 going, 0 waiting for your answer, 0 on the waitlist");

  await context.close();
});

test("My plans: hosting, going, and leaving a plan (the host sees the spot open up)", async ({
  browser,
}) => {
  const id = await newPlan({ title: TITLES.last + " b", joinMode: "open", capacity: 3 });
  await joinAs(bilal, id);
  await joinAs(zainab, id);

  // The host's Hosting tab lists the plan, with a way to manage requests.
  const hostContext = await browser.newContext({ ...test.info().project.use });
  const hostPage = await hostContext.newPage();
  await signInWithApi(hostContext, 5);
  await hostPage.goto("/plans?tab=hosting");
  await expect(hostPage.getByRole("tab", { name: /^Hosting/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  const hosted = hostPage
    .getByRole("listitem")
    .filter({ has: hostPage.getByRole("heading", { name: TITLES.last + " b" }) });
  await expect(hosted).toBeVisible();
  await expect(hosted.getByRole("link", { name: "Manage requests" })).toBeVisible();
  await expect(hosted.getByRole("link", { name: "Edit", exact: true })).toBeVisible();

  // Bilal sees it under Going and leaves with a reason.
  const context = await browser.newContext({ ...test.info().project.use });
  const page = await context.newPage();
  await signInWithApi(context, 1);
  await page.goto("/plans?tab=going");
  await expect(page.getByRole("tab", { name: /^Going/ })).toHaveAttribute("aria-selected", "true");
  const card = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: TITLES.last + " b" }) });
  await expect(card).toBeVisible();
  await expect(card.getByText("You're going")).toBeVisible();
  const leave = card.getByRole("button", { name: `Leave plan: ${TITLES.last} b` });
  await hydrated(leave);
  await leave.click();
  const dialog = page.getByRole("dialog", { name: "Leave this plan?" });
  await expect(
    dialog.getByText("Your spot goes to the next person on the waitlist."),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Stay" }).click();
  await expect(card).toBeVisible();

  await leave.click();
  await page
    .getByRole("dialog", { name: "Leave this plan?" })
    .getByLabel("Reason")
    .fill("Something came up");
  await page
    .getByRole("dialog", { name: "Leave this plan?" })
    .getByRole("button", { name: "Leave plan" })
    .click();
  await expect(page.getByText("You left the plan.")).toBeVisible();
  await expect(card).toHaveCount(0);

  // The host's roster shrinks, and the plan page lets Bilal ask again.
  await hostPage.goto(`/plans/${id}/requests`);
  await expect(summary(hostPage)).toHaveText(
    "1 going, 0 waiting for your answer, 0 on the waitlist",
  );
  await expect(hostPage.getByTestId("going-member")).not.toContainText("Bilal B.");

  const { data } = await host.client
    .from("plan_members")
    .select("status, cancel_reason")
    .eq("plan_id", id)
    .eq("status", "cancelled");
  expect(data).toEqual([{ status: "cancelled", cancel_reason: "Something came up" }]);

  await hostContext.close();
  await context.close();
});

test("a person who hosts nothing sees a helpful empty state with a way to start", async ({
  page,
  context,
}) => {
  // User 3 hosts nothing in the seed and has joined nothing: Hosting and Going are empty.
  const { data } = await usman.client
    .from("plans")
    .select("id")
    .eq("host_id", usman.userId)
    .limit(1);
  test.skip((data ?? []).length > 0, "this account already hosts a plan");
  await signInWithApi(context, 3);
  await page.goto("/plans?tab=hosting");
  await expect(page.getByRole("heading", { level: 1, name: "My plans" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "You aren't hosting anything yet" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Host a plan" }).first()).toHaveAttribute(
    "href",
    "/create",
  );
});
