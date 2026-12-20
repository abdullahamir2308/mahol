/**
 * W2.4 day-of and notifications, in the real app: the notifications list (S11) with its read state and
 * nav badge, notification settings (S18), "Are you still coming?" with "Can't make it" and the late
 * warning, and the entry points to the after-the-plan page. Skipped unless the local Supabase stack is
 * up (E2E_SUPABASE=1).
 */
import { expect, test } from "@playwright/test";
import { signInFreshWithApi, signInWithApi } from "../fixtures/auth";
import { adminClient } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import { SKIP_REASON, SUPABASE_ENABLED } from "./_w15/supabase";
import {
  cleanup,
  createPerson,
  seededUserId,
  seedNotification,
  seedPlan,
  unique,
  type Person,
} from "./after.support";

test.skip(!SUPABASE_ENABLED, SKIP_REASON);

let hostId: string;
const planIds: string[] = [];
const people: Person[] = [];

test.beforeAll(async () => {
  hostId = await seededUserId(5);
});

test.afterAll(async () => {
  await cleanup({ planIds, people });
});

async function unreadInDb(userId: string): Promise<number> {
  const { count, error } = await adminClient()
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("read_at", null);
  if (error) throw error;
  return count ?? 0;
}

test("the notifications list pages, opens the right screen and keeps track of what is read", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const aisha = await createPerson("Aisha");
  people.push(aisha);
  const plan = await seedPlan({
    hostId,
    title: unique("E2E Notify walk"),
    startsInHours: 72,
    members: [{ userId: aisha.id }],
  });
  planIds.push(plan.id);

  // Anything the plan's own triggers wrote is out of the way; the list below is what the spec seeds.
  await adminClient().from("notifications").delete().eq("user_id", aisha.id);
  const payload = {
    plan_id: plan.id,
    plan_title: plan.title,
    actor_id: hostId,
    actor_name: "Fahad F.",
  };
  const now = Date.now();
  // 23 notifications, newest first: a request answer on top, then 22 plan updates, one already read.
  await seedNotification({
    userId: aisha.id,
    type: "request_approved",
    payload,
    createdAt: new Date(now - 1_000).toISOString(),
  });
  for (let i = 0; i < 22; i++) {
    await seedNotification({
      userId: aisha.id,
      type: "plan_updated",
      payload,
      readAt: i === 21 ? new Date().toISOString() : null,
      createdAt: new Date(now - 60_000 * (i + 2)).toISOString(),
    });
  }
  expect(await unreadInDb(aisha.id)).toBe(22);

  const context = await browser.newContext({ baseURL });
  await signInFreshWithApi(context, aisha);
  const page = await context.newPage();
  await page.goto("/notifications");
  await expect(page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible();

  // First page of 20, unread ones marked, and the nav says how many.
  await expect(page.getByTestId("notification")).toHaveCount(20);
  await expect(page.getByTestId("unread-summary")).toHaveText("22 unread notifications");
  await expect(page.locator('[data-testid="notification"][data-unread]')).toHaveCount(20);
  await expect(page.getByRole("link", { name: "Notifications 22 unread" })).toBeVisible();

  // The rest comes on request, once.
  const more = page.getByTestId("load-more");
  await hydrated(more);
  await more.click();
  await expect(page.getByTestId("notification")).toHaveCount(23);
  await expect(more).toHaveCount(0);
  // Never the same notification twice.
  const hrefs = await page
    .getByTestId("notification")
    .getByRole("link")
    .evaluateAll((links) => links.map((a) => a.getAttribute("href")));
  expect(hrefs).toHaveLength(23);

  // Opening one goes to its screen and marks it read.
  await page.getByTestId("notification").first().getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/p/${plan.id}`));
  await expect.poll(() => unreadInDb(aisha.id)).toBe(21);

  // Back on the list the count has gone down by one.
  await page.goto("/notifications");
  await expect(page.getByTestId("unread-summary")).toHaveText("21 unread notifications");

  // Mark all as read: the dots, the count and the badge go.
  const markAll = page.getByTestId("mark-all-read");
  await hydrated(markAll);
  await markAll.click();
  await expect(page.getByTestId("unread-summary")).toBeEmpty();
  await expect(page.locator('[data-testid="notification"][data-unread]')).toHaveCount(0);
  await expect(markAll).toHaveCount(0);
  expect(await unreadInDb(aisha.id)).toBe(0);
  await expect(page.getByRole("link", { name: /^Notifications$/ }).first()).toBeVisible();

  // A person with nothing sees the empty state.
  const blank = await createPerson("Blank");
  people.push(blank);
  await adminClient().from("notifications").delete().eq("user_id", blank.id);
  const blankContext = await browser.newContext({ baseURL });
  await signInFreshWithApi(blankContext, blank);
  const blankPage = await blankContext.newPage();
  await blankPage.goto("/notifications");
  await expect(blankPage.getByText("Nothing new")).toBeVisible();
  await blankContext.close();
  await context.close();
});

test("notification settings save per-category choices and never ask for permission on load", async ({
  browser,
  baseURL,
}) => {
  const kamran = await createPerson("Kamran", "male");
  people.push(kamran);
  const context = await browser.newContext({ baseURL });
  // The permission prompt may only come from tapping the switch: count every call.
  await context.addInitScript(() => {
    (window as unknown as { __asked: number }).__asked = 0;
    if (typeof Notification !== "undefined") {
      const original = Notification.requestPermission.bind(Notification);
      Notification.requestPermission = ((...args: unknown[]) => {
        (window as unknown as { __asked: number }).__asked += 1;
        return (original as (...a: unknown[]) => Promise<NotificationPermission>)(...args);
      }) as typeof Notification.requestPermission;
    }
  });
  await signInFreshWithApi(context, kamran);
  const page = await context.newPage();

  await page.goto("/settings/notifications");
  await expect(
    page.getByRole("heading", { level: 1, name: "Notification settings" }),
  ).toBeVisible();
  await expect(page.getByTestId("push-switch")).toBeVisible();
  // Everything is on until the person says otherwise.
  for (const category of ["chat", "reminders", "requests", "social"]) {
    await expect(page.getByTestId(`pref-${category}`)).toHaveAttribute("aria-checked", "true");
  }
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __asked: number }).__asked))
    .toBe(0);

  const chat = page.getByTestId("pref-chat");
  await hydrated(chat);
  await chat.click();
  await expect(chat).toHaveAttribute("aria-checked", "false");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  const read = async () => {
    const { data } = await adminClient()
      .from("profiles")
      .select("notification_prefs")
      .eq("id", kamran.id)
      .single();
    return data?.notification_prefs as Record<string, boolean> | null;
  };
  await expect.poll(read).toMatchObject({ chat: false });

  // It sticks across a reload, and the other categories are untouched.
  await page.reload();
  await expect(page.getByTestId("pref-chat")).toHaveAttribute("aria-checked", "false");
  await expect(page.getByTestId("pref-reminders")).toHaveAttribute("aria-checked", "true");
  await hydrated(page.getByTestId("pref-chat"));
  await page.getByTestId("pref-chat").click();
  await expect(page.getByTestId("pref-chat")).toHaveAttribute("aria-checked", "true");
  await expect.poll(read).toMatchObject({ chat: true });
  expect(await page.evaluate(() => (window as unknown as { __asked: number }).__asked)).toBe(0);
  await context.close();
});

test("a member confirms they are coming, or says they can't make it", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const sana = await createPerson("Sana");
  people.push(sana);
  // Starts in 20 hours: inside the 24-hour confirm window, and well over 2 hours away.
  const soon = await seedPlan({
    hostId,
    title: unique("E2E Confirm soon"),
    startsInHours: 20,
    members: [{ userId: sana.id }],
  });
  // Starts in 90 minutes: cancelling now is a late cancellation.
  const veryClose = await seedPlan({
    hostId,
    title: unique("E2E Confirm close"),
    startsInHours: 1.5,
    members: [{ userId: sana.id }],
  });
  // Starts in 3 days: too early to ask.
  const later = await seedPlan({
    hostId,
    title: unique("E2E Confirm later"),
    startsInHours: 72,
    members: [{ userId: sana.id }],
  });
  planIds.push(soon.id, veryClose.id, later.id);
  await adminClient().from("notifications").delete().eq("user_id", sana.id);
  await seedNotification({
    userId: sana.id,
    type: "confirm_request",
    payload: { plan_id: soon.id, plan_title: soon.title, actor_id: hostId },
  });

  const context = await browser.newContext({ baseURL });
  await signInFreshWithApi(context, sana);
  const page = await context.newPage();

  // Too early: nothing to confirm yet.
  await page.goto(`/p/${later.id}`);
  await expect(page.getByRole("heading", { level: 1, name: later.title })).toBeVisible();
  await expect(page.getByTestId("confirm-panel")).toHaveCount(0);

  // The confirm_request notification opens the plan, where the question is.
  await page.goto("/notifications");
  await page.getByTestId("notification").first().getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/p/${soon.id}`));
  const panel = page.getByTestId("confirm-panel");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Are you still coming?");
  await hydrated(page.getByTestId("confirm-coming"));
  await page.getByTestId("confirm-coming").click();
  await expect(page.getByText("Thanks, you're confirmed.")).toBeVisible();
  await expect(panel).toContainText("You're confirmed");
  const { data: confirmed } = await adminClient()
    .from("plan_members")
    .select("confirmed_at")
    .eq("plan_id", soon.id)
    .eq("user_id", sana.id)
    .single();
  expect(confirmed?.confirmed_at).not.toBeNull();

  // Changing her mind with plenty of notice: no warning, and the reason reaches the host.
  await page.getByTestId("cant-make-it").click();
  await expect(page.getByRole("dialog", { name: "Can't make it?" })).toBeVisible();
  await expect(page.getByTestId("late-warning")).toHaveCount(0);
  await page.getByLabel("Reason").fill("Family event");
  await page.getByTestId("confirm-cant-make-it").click();
  await expect(page.getByText("The host knows. Thanks for telling them.")).toBeVisible();
  const { data: left } = await adminClient()
    .from("plan_members")
    .select("status, late_cancel, cancel_reason")
    .eq("plan_id", soon.id)
    .eq("user_id", sana.id)
    .single();
  expect(left).toEqual({ status: "cancelled", late_cancel: false, cancel_reason: "Family event" });
  // An on-time cancellation leaves her reliability alone.
  expect(
    (await adminClient().from("profiles").select("reliability_score").eq("id", sana.id).single())
      .data?.reliability_score,
  ).toBeNull();

  // Cancelling under 2 hours before the start warns first, and then counts.
  await page.goto(`/p/${veryClose.id}`);
  await expect(page.getByTestId("confirm-panel")).toBeVisible();
  await hydrated(page.getByTestId("cant-make-it"));
  await page.getByTestId("cant-make-it").click();
  await expect(page.getByTestId("late-warning")).toContainText(
    "This plan starts in less than 2 hours. Cancelling this late lowers your reliability a little.",
  );
  await page.getByTestId("confirm-cant-make-it").click();
  await expect(
    page.getByText("The host knows. This counted as a late cancellation."),
  ).toBeVisible();
  const { data: late } = await adminClient()
    .from("plan_members")
    .select("status, late_cancel")
    .eq("plan_id", veryClose.id)
    .eq("user_id", sana.id)
    .single();
  expect(late).toEqual({ status: "cancelled", late_cancel: true });

  // Her own page shows the effect (100 - 5); nobody else would see a number.
  await page.goto("/profile");
  await expect(page.getByText("Your reliability: 95 out of 100")).toBeVisible();
  await context.close();
});

test("the plan page and My plans lead to the after-the-plan page", async ({ browser, baseURL }) => {
  const leila = await createPerson("Leila");
  people.push(leila);
  const finished = await seedPlan({
    hostId,
    title: unique("E2E Finished"),
    startsInHours: -30,
    endsInHours: -27,
    members: [{ userId: leila.id }],
  });
  // Started an hour ago and still going.
  const running = await seedPlan({
    hostId,
    title: unique("E2E Running"),
    startsInHours: -1,
    members: [{ userId: leila.id }],
  });
  planIds.push(finished.id, running.id);

  // A member who was there is asked to rate it.
  const memberContext = await browser.newContext({ baseURL });
  await signInFreshWithApi(memberContext, leila);
  const member = await memberContext.newPage();
  await member.goto(`/p/${finished.id}`);
  const entry = member.getByTestId("after-entry");
  await expect(entry).toContainText("How was it?");
  await member.getByTestId("after-entry-link").click();
  await expect(member).toHaveURL(new RegExp(`/plans/${finished.id}/after`));
  await expect(member.getByRole("heading", { name: "Rate this plan" })).toBeVisible();

  // Still running: members are not asked yet.
  await member.goto(`/p/${running.id}`);
  await expect(member.getByRole("heading", { level: 1, name: running.title })).toBeVisible();
  await expect(member.getByTestId("after-entry")).toHaveCount(0);

  // My plans > Past links to it as well.
  await member.goto("/plans?tab=past");
  await expect(member.getByTestId("after-link").first()).toBeVisible();
  await memberContext.close();

  // The host is asked to mark attendance once it has started.
  const hostContext = await browser.newContext({ baseURL });
  await signInWithApi(hostContext, 5);
  const host = await hostContext.newPage();
  await host.goto(`/p/${running.id}`);
  await expect(host.getByTestId("after-entry")).toContainText("Mark who came");
  await host.getByTestId("after-entry-link").click();
  await expect(host).toHaveURL(new RegExp(`/plans/${running.id}/after`));
  await expect(host.getByRole("heading", { name: "Who came?" })).toBeVisible();

  // A stranger who is not on the plan gets the same page as for a plan that does not exist.
  const strangerContext = await browser.newContext({ baseURL });
  await signInWithApi(strangerContext, 1);
  const stranger = await strangerContext.newPage();
  const response = await stranger.goto(`/plans/${finished.id}/after`);
  expect(response?.status()).toBe(404);
  await strangerContext.close();
  await hostContext.close();
});
