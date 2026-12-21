/**
 * W2.8 docs/design.md §2.5 flows as whole journeys, the Phase 2 halves that no single earlier spec chains
 * together (the steps are also covered one by one; docs/qa/phase-2/flows.md is the map):
 *
 *   1. Join, after approval: meeting point -> chat -> reminder -> "I'm coming" -> attendance -> rating -> Crew
 *   4. Women's safety: hide from men + a women-only plan, in the app AND in every API a session can reach
 *   5. Family share by an approved member (not the host): link, WhatsApp, expiry, stops when she leaves
 *   6. Report -> admin queue -> action -> audit log -> reporter told, from a real report filed in the UI
 *   7. Cancellation: a freed spot promotes the waitlist; a no-show lowers reliability (late cancel: day-of.spec)
 *
 * Every test makes its own people and plans, in a city of its own, and cleans up. Setup a person could not do
 * by hand (a plan that already happened, a reminder the 5-minute job would write) goes through the local
 * admin client; everything the test is about goes through the UI or an RLS-bound session.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { signInFreshWithApi } from "../fixtures/auth";
import { adminClient } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import {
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
import { cleanup as cleanupAfter, hoursFromNow, seedNotification, seedPlan } from "./after.support";
import {
  auditRows,
  createPerson as createStaff,
  deleteReports,
  removePeople,
} from "./admin.support";
import { person, removePersons, restAs, type Person } from "./p2.support";

test.skip(!SUPABASE_ENABLED, SKIP_REASON);
test.describe.configure({ mode: "serial" });

const MEETING = "E2E-p2-meeting-gate-9";

let admin: Session;
let maleHost: Session; // seeded user 5, "Fahad F."
let city: TestCity;
let categoryId: string;
const planIds: string[] = [];
const reportIds: string[] = [];
const people: Person[] = [];
const staff: Awaited<ReturnType<typeof createStaff>>[] = [];

test.beforeAll(async () => {
  [admin, maleHost] = await Promise.all([signIn("admin"), signIn("maleHost")]);
  city = await createCity(admin);
  categoryId = (await liveCategories(admin.client))[0]!.id;
});

test.afterAll(async () => {
  await deleteReports(...reportIds);
  await cleanupAfter({ planIds }); // plans, and the crews made from them
  await removePersons(...people);
  await removePeople(...staff);
  // The city goes last: profiles.city_id is ON DELETE RESTRICT, so it can only go once nobody lives in it.
  // (Deleting it first fails silently and leaves a city behind that later breaks pgTAP on a shared stack.)
  if (admin && city) {
    const { error } = await admin.client.from("cities").delete().eq("id", city.id);
    if (error) throw new Error(`could not remove the test city: ${error.message}`);
  }
});

async function newPerson(gender: "female" | "male", firstName: string): Promise<Person> {
  const p = await person({ cityId: city.id, gender, firstName });
  people.push(p);
  return p;
}

async function newPlan(input: {
  host: Pick<Session, "client" | "userId">;
  title: string;
  startsAt?: Date;
  joinMode?: "open" | "approval";
  audience?: "family" | "women_only" | "men_only";
  capacity?: number;
}): Promise<string> {
  const id = await createPlan({
    cityId: city.id,
    categoryId,
    startsAt: daysFromNow(4, 3),
    joinMode: "approval",
    capacity: 6,
    meetingPoint: MEETING,
    ...input,
  });
  planIds.push(id);
  return id;
}

/** A browser context signed in as this fresh person (real session cookies, no UI). */
async function contextFor(browser: Browser, who: Person | null) {
  const context = await browser.newContext({ ...test.info().project.use });
  if (who) await signInFreshWithApi(context, who.user);
  return context;
}

async function hostContext(browser: Browser) {
  const use = test.info().project.use;
  const context = await browser.newContext({ ...use });
  await loginInBrowser(context, maleHost, use.baseURL!);
  return context;
}

const joinState = (page: Page) => page.locator("[data-join-state]");

// ------------------------------------------------------------------------------------------------
// Flow 1, from approval to the Crew
// ------------------------------------------------------------------------------------------------

test("flow 1: approved -> meeting point -> chat -> reminder -> confirm -> attendance -> rating -> Crew", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const sana = await newPerson("female", "Sana");
  const title = unique("E2E P2 flow1");
  // Starts in 20 hours: inside the 24-hour confirm window.
  const id = await newPlan({ host: maleHost, title, startsAt: new Date(hoursFromNow(20)) });

  // She asks; the host approves in S7.
  const memberContext = await contextFor(browser, sana);
  const member = await memberContext.newPage();
  await member.goto(`/p/${id}`);
  const request = member.getByRole("button", { name: "Request to join" });
  await hydrated(request);
  await request.click();
  await expect(joinState(member)).toHaveAttribute("data-join-state", "requested");
  await expect(member.getByText(MEETING)).toHaveCount(0);

  const hostCtx = await hostContext(browser);
  const host = await hostCtx.newPage();
  await host.goto(`/plans/${id}/requests`);
  const approve = host.getByRole("button", { name: `Approve ${sana.displayName}` });
  await hydrated(approve);
  await approve.click();
  await expect(host.getByText(`${sana.displayName} approved`)).toBeVisible();

  // Approved: the exact meeting point and the chat.
  await member.reload();
  await expect(joinState(member)).toHaveAttribute("data-join-state", "approved");
  await expect(member.getByText(MEETING)).toBeVisible();
  await hydrated(member.locator("main"));
  await member.getByRole("link", { name: "Open chat" }).click();
  const room = member.locator("[data-chat-room]");
  await expect(room).toBeVisible();
  await hydrated(room);
  await expect(room).toHaveAttribute("data-connection", "live", { timeout: 20_000 });
  await member.getByRole("textbox", { name: "Message" }).fill("Salam, I'll bring the flask");
  await member.getByRole("button", { name: "Send", exact: true }).click();

  await host.goto(`/p/${id}/chat`);
  const hostRoom = host.locator("[data-chat-room]");
  await hydrated(hostRoom);
  await expect(
    host.locator('li[data-kind="user"]', { hasText: "I'll bring the flask" }),
  ).toBeVisible({ timeout: 15_000 });

  // The reminder (the 5-minute job's output, pgTAP 190_jobs) opens the plan, where she confirms.
  await seedNotification({
    userId: sana.userId,
    type: "confirm_request",
    payload: { plan_id: id, plan_title: title, actor_id: maleHost.userId },
  });
  await member.goto("/notifications");
  const reminder = member.getByTestId("notification").filter({ hasText: "Are you still coming?" });
  await reminder.getByRole("link").click();
  await expect(member).toHaveURL(new RegExp(`/p/${id}`));
  await hydrated(member.getByTestId("confirm-coming"));
  await member.getByTestId("confirm-coming").click();
  await expect(member.getByText("Thanks, you're confirmed.")).toBeVisible();

  // The plan happens (a person can't make a plan start in the past; the admin client can).
  const moved = await adminClient()
    .from("plans")
    .update({ starts_at: hoursFromNow(-6), ends_at: hoursFromNow(-3) })
    .eq("id", id);
  expect(moved.error).toBeNull();

  // The host marks who came.
  await host.goto(`/plans/${id}/after`);
  await expect(host.getByRole("heading", { name: "Who came?" })).toBeVisible();
  await hydrated(host.getByTestId("save-attendance"));
  await host.getByTestId(`came-${sana.userId}`).click();
  await host.getByTestId("save-attendance").click();
  await expect(host.getByText("Attendance saved.")).toBeVisible();

  // She rates the plan (5 stars).
  await member.goto(`/plans/${id}/after`);
  await expect(member.getByRole("heading", { name: "Rate this plan" })).toBeVisible();
  await hydrated(member.getByTestId("send-rating"));
  await member
    .locator("label")
    .filter({ has: member.getByTestId("star-5") })
    .click();
  await member.getByTestId("send-rating").click();
  await expect(member.getByTestId("your-rating")).toHaveText("You rated this 5 out of 5.");

  // "Play again with this group?" makes a Crew with the host and Sana.
  await host.goto(`/plans/${id}/after`);
  await expect(host.getByRole("heading", { name: "Play again with this group?" })).toBeVisible();
  const createCrew = host.getByTestId("create-crew");
  await hydrated(createCrew);
  await createCrew.click();
  await host.getByTestId("crew-name").fill(unique("P2 walkers"));
  await host.getByTestId("confirm-create-crew").click();
  await expect(host).toHaveURL(/\/crews\/[0-9a-f-]{36}$/);
  await expect(host.getByTestId("crew-member")).toHaveCount(2);
  await expect(host.getByTestId("crew-member").filter({ hasText: "Sana" })).toBeVisible();

  await memberContext.close();
  await hostCtx.close();
});

// ------------------------------------------------------------------------------------------------
// Flow 4, women's safety, in the app and in the API
// ------------------------------------------------------------------------------------------------

test("flow 4: she hides from men and hosts a women-only plan; a man finds neither in the app or in any API", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const her = await newPerson("female", "Hiba");
  const friend = await newPerson("female", "Farah");
  const him = await newPerson("male", "Kamran");
  const womenTitle = unique("E2E P2 women walk");
  const familyTitle = unique("E2E P2 family picnic");
  const womenPlan = await newPlan({
    host: her,
    title: womenTitle,
    audience: "women_only",
    joinMode: "open",
  });
  const familyPlan = await newPlan({ host: her, title: familyTitle, joinMode: "open" });

  // She switches "Hide my profile from men" on in S14.
  const herContext = await contextFor(browser, her);
  const herPage = await herContext.newPage();
  await herPage.goto("/settings/safety");
  const toggle = herPage.getByRole("switch", { name: "Hide my profile from men" });
  await hydrated(toggle);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(herPage.getByText("Saved")).toBeVisible();

  // The app, as a man: the family plan is there, the women-only plan is not, and neither names her.
  const manContext = await contextFor(browser, him);
  const man = await manContext.newPage();
  await man.goto(`/discover?city=${city.slug}`);
  await expect(man.locator("li[data-plan-card]").filter({ hasText: familyTitle })).toBeVisible();
  await expect(man.locator("li[data-plan-card]").filter({ hasText: womenTitle })).toHaveCount(0);
  expect(await man.content()).not.toContain("Hiba");
  const hidden = await man.goto(`/p/${womenPlan}`);
  expect(hidden?.status()).toBe(404);
  await expect(man.getByRole("heading", { name: "This plan isn't available" })).toBeVisible();
  await expect(man.getByText(womenTitle)).toHaveCount(0);
  await man.goto(`/p/${familyPlan}`);
  await expect(man.getByRole("heading", { level: 1, name: familyTitle })).toBeVisible();
  expect(await man.content()).not.toContain("Hiba");
  await man.goto(`/u/${her.userId}`);
  await expect(man.getByRole("heading", { name: "This profile isn't available" })).toBeVisible();

  // The API, as the same man (his own JWT): nothing about the women-only plan or about her.
  const leaks: string[] = [];
  const mustBeEmpty = async (label: string, path: string) => {
    const { status, body } = await restAs(him.client, path);
    if (status !== 200 || !Array.isArray(body) || body.length !== 0) {
      leaks.push(`${label}: HTTP ${status} ${JSON.stringify(body).slice(0, 120)}`);
    }
  };
  await mustBeEmpty("plans by id", `plans?id=eq.${womenPlan}&select=id,title`);
  await mustBeEmpty(
    "plans by audience",
    `plans?audience=eq.women_only&city_id=eq.${city.id}&select=id`,
  );
  await mustBeEmpty("plan_private", `plan_private?plan_id=eq.${womenPlan}&select=*`);
  await mustBeEmpty("plan_members", `plan_members?plan_id=eq.${womenPlan}&select=*`);
  await mustBeEmpty("messages", `messages?plan_id=eq.${womenPlan}&select=*`);
  await mustBeEmpty("profiles", `profiles?id=eq.${her.userId}&select=*`);
  const profiles = await restAs(him.client, "rpc/get_public_profiles", {
    method: "POST",
    body: { p_ids: [her.userId] },
  });
  if (profiles.text.trim() !== "[]")
    leaks.push(`get_public_profiles: ${profiles.text.slice(0, 120)}`);
  const asMan = await restAs(him.client, "rpc/get_public_plan", {
    method: "POST",
    body: { p_plan_id: womenPlan },
  });
  for (const secret of [womenTitle, MEETING, "Hiba"]) {
    if (asMan.text.includes(secret)) leaks.push(`get_public_plan (man) contains "${secret}"`);
  }
  const asVisitor = await restAs(null, "rpc/get_public_plan", {
    method: "POST",
    body: { p_plan_id: womenPlan },
  });
  for (const secret of [womenTitle, MEETING, "Hiba"]) {
    if (asVisitor.text.includes(secret)) leaks.push(`get_public_plan (anon) contains "${secret}"`);
  }
  const previews = await restAs(null, "rpc/list_public_plan_previews", {
    method: "POST",
    body: { p_city_id: city.id, p_limit: 50 },
  });
  if (previews.text.includes(womenTitle))
    leaks.push("list_public_plan_previews lists the women-only plan");
  if (previews.text.includes("Hiba")) leaks.push("list_public_plan_previews names her");
  const joined = await restAs(him.client, "rpc/join_plan", {
    method: "POST",
    body: { p_plan_id: womenPlan },
  });
  if (joined.status < 400)
    leaks.push(`join_plan on the women-only plan answered HTTP ${joined.status}`);
  expect(leaks, "what a man can reach that he must not").toEqual([]);

  // Controls, so "empty" is not just a broken query: he reads the family plan and its host's card
  // without a name, and the same calls as a woman do return her and the women-only plan.
  const control = await restAs(him.client, `plans?id=eq.${familyPlan}&select=id`);
  expect(control.body).toEqual([{ id: familyPlan }]);
  const manProfiles = await restAs(him.client, "rpc/get_public_profiles", {
    method: "POST",
    body: { p_ids: [her.userId] },
  });
  expect(manProfiles.body).toEqual([]);
  const friendPlan = await restAs(friend.client, `plans?id=eq.${womenPlan}&select=id`);
  expect(friendPlan.body).toEqual([{ id: womenPlan }]);
  const friendProfiles = await restAs(friend.client, "rpc/get_public_profiles", {
    method: "POST",
    body: { p_ids: [her.userId] },
  });
  expect(JSON.stringify(friendProfiles.body)).toContain("Hiba");

  // The app, as another woman: the plan is in Discover, opens, and shows the host by name.
  const friendContext = await contextFor(browser, friend);
  const woman = await friendContext.newPage();
  await woman.goto(`/discover?city=${city.slug}`);
  await expect(woman.locator("li[data-plan-card]").filter({ hasText: womenTitle })).toBeVisible();
  await woman.goto(`/p/${womenPlan}`);
  await expect(woman.getByRole("heading", { level: 1, name: womenTitle })).toBeVisible();
  await woman.goto(`/u/${her.userId}`);
  await expect(woman.getByTestId("public-profile-name")).toHaveText("Hiba E.");

  await herContext.close();
  await manContext.close();
  await friendContext.close();
});

// ------------------------------------------------------------------------------------------------
// Flow 5, family share from a member
// ------------------------------------------------------------------------------------------------

test("flow 5: a member shares with family; the link shows safe fields, expires after the plan, and dies when she leaves", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const host = await newPerson("female", "Nimra");
  const member = await newPerson("female", "Zoya");
  const outsider = await newPerson("female", "Omaima");
  const title = unique("E2E P2 family share");
  const id = await newPlan({ host, title, audience: "women_only", joinMode: "open" });
  const { data: joined, error: joinError } = await member.client.rpc("join_plan", {
    p_plan_id: id,
  });
  expect(joinError).toBeNull();
  expect((joined as { status: string }).status).toBe("approved");

  // Zoya (not the host) taps "Share with family" and gets a link plus a WhatsApp share.
  const memberContext = await contextFor(browser, member);
  const memberPage = await memberContext.newPage();
  await memberPage.goto(`/p/${id}`);
  await hydrated(memberPage.getByTestId("family-share"));
  await memberPage.getByTestId("family-share").click();
  await memberPage.getByTestId("family-create").click();
  const url = (await memberPage.getByTestId("family-link-url").textContent())!.trim();
  expect(url).toMatch(/\/share\/[A-Za-z0-9_-]{43}$/);
  const wa = await memberPage.getByTestId("family-whatsapp").getAttribute("href");
  expect(wa).toMatch(/^https:\/\/wa\.me\/\?text=/);
  expect(decodeURIComponent(wa!)).toContain(url);

  // Expiry: 12 hours after the plan ends (DECISIONS 2026-12-19; design.md §2.5 says 24 h, see the QA report).
  const { data: plan } = await adminClient().from("plans").select("ends_at").eq("id", id).single();
  const { data: links } = await adminClient()
    .from("family_share_links")
    .select("expires_at, created_by")
    .eq("plan_id", id);
  expect(links).toHaveLength(1);
  expect(links![0]!.created_by).toBe(member.userId);
  const planEnd = new Date(plan!.ends_at as string).getTime();
  const expires = new Date(links![0]!.expires_at as string).getTime();
  expect(Math.abs(expires - (planEnd + 12 * 3_600_000))).toBeLessThan(5_000);
  expect(expires - Date.now()).toBeLessThanOrEqual(7 * 86_400_000);

  // The family opens it signed out: the plan, the venue, the host's name and the expiry. No numbers, no chat.
  const visitorContext = await contextFor(browser, null);
  const visitor = await visitorContext.newPage();
  const response = await visitor.goto(new URL(url).pathname);
  expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
  expect(response?.headers()["x-robots-tag"]).toContain("noindex");
  await expect(visitor.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(visitor.getByText(MEETING)).toBeVisible();
  await expect(visitor.getByTestId("family-expiry")).toContainText("This link works until");
  const html = await visitor.content();
  for (const who of [host, member, outsider]) {
    expect(html, `phone of ${who.firstName}`).not.toContain(who.user.national);
  }
  expect(html).not.toContain(outsider.firstName);
  expect(html).not.toContain("Open chat");

  // Someone who is not on the plan has no button and no way around it.
  const outsiderContext = await contextFor(browser, outsider);
  const outsiderPage = await outsiderContext.newPage();
  await outsiderPage.goto(`/p/${id}`);
  await expect(outsiderPage.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(outsiderPage.getByTestId("family-share")).toHaveCount(0);
  const refused = await outsider.client.rpc("create_family_link", { p_plan_id: id });
  expect(refused.error?.message).toContain("plan_not_found");

  // She leaves the plan: the link stops working for the family (it vouched for her being on it).
  const leave = await member.client.rpc("cancel_membership", {
    p_plan_id: id,
    p_reason: "Plans changed",
  });
  expect(leave.error).toBeNull();
  await visitor.reload();
  await expect(visitor.getByTestId("family-unavailable")).toBeVisible();
  expect(await visitor.content()).not.toContain(title);

  await memberContext.close();
  await visitorContext.close();
  await outsiderContext.close();
});

// ------------------------------------------------------------------------------------------------
// Flow 6, report -> admin -> action -> audit
// ------------------------------------------------------------------------------------------------

test("flow 6: a report filed in the app reaches the queue; hide, suspend and the audit log all work", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const offender = await newPerson("male", "Tahir");
  const reporter = await newPerson("female", "Rabia");
  const bystander = await newPerson("female", "Bushra");
  const moderator = await createStaff("Mona", "moderator");
  staff.push(moderator);
  const title = unique("E2E P2 reported plan");
  const id = await newPlan({ host: offender, title, joinMode: "open" });

  // 1) Rabia reports the plan from its page (reason + details), and is told when to expect an answer.
  const reporterContext = await contextFor(browser, reporter);
  const page = await reporterContext.newPage();
  await page.goto(`/p/${id}`);
  await hydrated(page.getByTestId("report-plan"));
  await page.getByTestId("report-plan").click();
  const sheet = page.getByRole("dialog", { name: "Report this plan" });
  await sheet.getByLabel("Spam or a scam").check();
  const details = unique("sells followers in the chat");
  await sheet.getByLabel(/Tell us more/).fill(details);
  await sheet.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByTestId("report-done")).toContainText("within 24 hours");
  const { data: filed } = await adminClient()
    .from("reports")
    .select("id, status")
    .eq("reporter_id", reporter.userId)
    .eq("target_id", id)
    .single();
  expect(filed?.status).toBe("open");
  reportIds.push(filed!.id as string);

  // 2) The moderator finds it in the queue, with the reason, the words and who filed it.
  const modContext = await browser.newContext({ ...test.info().project.use });
  await signInFreshWithApi(modContext, moderator);
  const mod = await modContext.newPage();
  await mod.goto("/admin/reports");
  const card = mod.locator(`[data-report-id="${filed!.id}"]`);
  await expect(card).toBeVisible();
  await expect(card).toContainText("Spam");
  await expect(card).toContainText(details);
  await expect(card).toContainText("Reported by Rabia E.");

  // 3) Hide content: the plan is cancelled and the queue entry closes.
  const open = card.getByRole("button", { name: "Take action" });
  await hydrated(open);
  await open.click();
  const dialog = mod.getByRole("dialog", { name: "Take action on this report" });
  await dialog
    .locator("label")
    .filter({ has: mod.locator('input[value="hide_content"]') })
    .click();
  await dialog.getByLabel("Note").fill("Selling followers");
  await dialog.getByRole("button", { name: "Save decision" }).click();
  await expect(mod.getByText("Decision saved.")).toBeVisible();
  await expect(card).toBeHidden();
  const { data: plan } = await adminClient().from("plans").select("status").eq("id", id).single();
  expect(plan?.status).toBe("cancelled");

  // The bystander no longer finds it in Discover or by its link.
  const bystanderContext = await contextFor(browser, bystander);
  const by = await bystanderContext.newPage();
  await by.goto(`/discover?city=${city.slug}`);
  await expect(by.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(by.locator("li[data-plan-card]").filter({ hasText: title })).toHaveCount(0);

  // 4) The audit log has the action, by whom, and the admin viewer lists it.
  const audit = await auditRows("report.hide_content", filed!.id as string);
  expect(audit).toHaveLength(1);
  expect(audit[0]).toMatchObject({ actor_id: moderator.id, target_type: "report" });
  expect(JSON.stringify(audit[0]!.metadata)).toContain(id);
  await mod.goto("/admin/audit?group=report");
  await expect(
    mod.locator('[data-testid="audit-row"][data-action="report.hide_content"]').first(),
  ).toBeVisible();

  // 5) Rabia is told it was handled (in-app notification, and a row for the push pipeline).
  await expect
    .poll(async () => {
      const { count } = await adminClient()
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", reporter.userId)
        .eq("type", "report_actioned");
      return count;
    })
    .toBe(1);
  await page.goto("/notifications");
  await expect(
    page.getByTestId("notification").filter({ hasText: "Update on your report" }),
  ).toBeVisible();

  // The same insert works for her today (control), so the refusal below is the suspension and nothing else.
  const tryPublish = () =>
    bystander.client
      .from("plans")
      .insert({
        host_id: bystander.userId,
        city_id: city.id,
        category_id: categoryId,
        title: unique("E2E P2 suspended host plan"),
        starts_at: daysFromNow(5).toISOString(),
        ends_at: daysFromNow(5, 3).toISOString(),
        area_name: "F-7 Markaz",
        capacity: 4,
        audience: "family",
        join_mode: "open",
        status: "published",
      })
      .select("id")
      .single();
  const before = await tryPublish();
  expect(before.error).toBeNull();
  planIds.push(before.data!.id as string);

  // 6) A person report ends in a suspension: the account can no longer publish, and it is audited.
  await page.goto(
    `/p/${await newPlan({ host: bystander, title: unique("E2E P2 second plan"), joinMode: "open" })}`,
  );
  await hydrated(page.getByRole("button", { name: "Safety options" }));
  await page.getByRole("button", { name: "Safety options" }).click();
  await page.getByTestId("safety-menu-reportUser").click();
  const personSheet = page.getByRole("dialog", { name: "Report this person" });
  await personSheet.getByLabel("Fake profile").check();
  await personSheet.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByTestId("report-done")).toBeVisible();
  const { data: personReport } = await adminClient()
    .from("reports")
    .select("id")
    .eq("reporter_id", reporter.userId)
    .eq("target_type", "user")
    .eq("target_id", bystander.userId)
    .single();
  reportIds.push(personReport!.id as string);

  await mod.goto("/admin/reports");
  const personCard = mod.locator(`[data-report-id="${personReport!.id}"]`);
  await expect(personCard).toContainText("Fake profile");
  const takeAction = personCard.getByRole("button", { name: "Take action" });
  await hydrated(takeAction);
  await takeAction.click();
  const personDialog = mod.getByRole("dialog", { name: "Take action on this report" });
  await personDialog
    .locator("label")
    .filter({ has: mod.locator('input[value="suspend"]') })
    .click();
  await personDialog.getByLabel("Note").fill("Fake profile confirmed");
  await personDialog.getByRole("button", { name: "Save decision" }).click();
  await expect(mod.getByText("Decision saved.")).toBeVisible();
  const { data: suspended } = await adminClient()
    .from("profiles")
    .select("status")
    .eq("id", bystander.userId)
    .single();
  expect(suspended?.status).toBe("suspended");
  const suspendAudit = await auditRows("report.suspend", personReport!.id as string);
  expect(suspendAudit).toHaveLength(1);
  const publish = await tryPublish();
  expect(publish.error, "a suspended account must not be able to publish").not.toBeNull();
  expect(publish.error?.message).toContain("row-level security");

  await reporterContext.close();
  await modContext.close();
  await bystanderContext.close();
});

// ------------------------------------------------------------------------------------------------
// Flow 7, cancellation, waitlist, reliability
// ------------------------------------------------------------------------------------------------

test("flow 7: a member cancels, the waitlist is promoted and told; a no-show costs reliability", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const first = await newPerson("female", "Amna");
  const second = await newPerson("female", "Bisma");
  const title = unique("E2E P2 one spot");
  const id = await newPlan({ host: maleHost, title, joinMode: "open", capacity: 1 });

  // Amna takes the only spot with one tap; Bisma is put on the waitlist.
  const firstContext = await contextFor(browser, first);
  const a = await firstContext.newPage();
  await a.goto(`/p/${id}`);
  const join = a.getByRole("button", { name: "Join", exact: true });
  await hydrated(join);
  await join.click();
  await expect(joinState(a)).toHaveAttribute("data-join-state", "approved");

  const secondContext = await contextFor(browser, second);
  const b = await secondContext.newPage();
  await b.goto(`/p/${id}`);
  await expect(b.getByText("This plan is full")).toBeVisible();
  const waitlist = b.getByRole("button", { name: "Join the waitlist" });
  await hydrated(waitlist);
  await waitlist.click();
  await expect(joinState(b)).toHaveAttribute("data-join-state", "waitlisted");
  await expect(b.getByText(MEETING)).toHaveCount(0);

  // Amna leaves from My plans, with a reason.
  await a.goto("/plans?tab=going");
  const card = a.getByRole("listitem").filter({ has: a.getByRole("heading", { name: title }) });
  const leave = card.getByRole("button", { name: `Leave plan: ${title}` });
  await hydrated(leave);
  await leave.click();
  const dialog = a.getByRole("dialog", { name: "Leave this plan?" });
  await dialog.getByLabel("Reason").fill("Something came up");
  await dialog.getByRole("button", { name: "Leave plan" }).click();
  await expect(a.getByText("You left the plan.")).toBeVisible();

  // The freed spot goes to Bisma without the host doing anything: she is in, sees where to meet, and is told.
  await b.reload();
  await expect(joinState(b)).toHaveAttribute("data-join-state", "approved");
  await expect(b.getByText(MEETING)).toBeVisible();
  await b.goto("/notifications");
  await expect(b.getByTestId("notification").filter({ hasText: "A spot opened up" })).toBeVisible();
  const { data: rows } = await adminClient()
    .from("plan_members")
    .select("user_id, status")
    .eq("plan_id", id)
    .in("user_id", [first.userId, second.userId]);
  expect(Object.fromEntries((rows ?? []).map((r) => [r.user_id, r.status]))).toEqual({
    [first.userId]: "cancelled",
    [second.userId]: "approved",
  });
  // Leaving on time costs nothing.
  const early = await adminClient()
    .from("profiles")
    .select("reliability_score")
    .eq("id", first.userId)
    .single();
  expect(early.data?.reliability_score).toBeNull();

  // Bisma later misses a plan: the host marks "didn't come" and her own page shows 100 - 15.
  const missed = await seedPlan({
    hostId: maleHost.userId,
    title: unique("E2E P2 missed plan"),
    startsInHours: -6,
    endsInHours: -3,
    members: [{ userId: second.userId }],
  });
  planIds.push(missed.id);
  const hostCtx = await hostContext(browser);
  const host = await hostCtx.newPage();
  await host.goto(`/plans/${missed.id}/after`);
  await hydrated(host.getByTestId("save-attendance"));
  await host.getByTestId(`noshow-${second.userId}`).click();
  await host.getByTestId("save-attendance").click();
  await expect(host.getByText("Attendance saved.")).toBeVisible();
  await b.goto("/profile");
  await expect(b.getByText("Your reliability: 85 out of 100")).toBeVisible();
  // Others never see the number.
  await host.goto(`/u/${second.userId}`);
  await expect(host.locator("main")).not.toContainText("85");
  await expect(host.locator("main")).not.toContainText("out of 100");

  await firstContext.close();
  await secondContext.close();
  await hostCtx.close();
});
