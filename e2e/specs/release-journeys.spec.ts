import { expect, test, type Browser, type Page } from "@playwright/test";
import {
  openPhoneForm,
  claimFreshSignupPhone,
  completeOnboardingViaUi,
  deleteUserByPhone,
  enterCodeViaUi,
  findUserIdByPhone,
  openSignIn,
  signInFreshWithApi,
} from "../fixtures/auth";
import { sql } from "../fixtures/db";
import { adminClient, REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import { deleteReports, insertReport } from "./admin.support";
import { seedPlan, unique } from "./after.support";
import {
  acceptancesOf,
  acceptOldTerms,
  chooseAction,
  createMember,
  currentLegalVersion,
  notificationsOf,
  openActionDialog,
  openAs,
  pathOf,
  removeMembers,
  saveDecision,
  type Member,
} from "./g4.support";

/**
 * Phase 2.5, G5 (release gate): the whole journeys, from the first screen to what is left in the
 * database. People act through the real UI; the admin client and SQL are only used to set things up,
 * to shift times and to check what was stored. Parts of these journeys that already have their own
 * specs (notices in en and ur, the account-status screen, the consent gate) are not repeated here.
 */
test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);

const baseURL = () => test.info().project.use.baseURL!;
const people: Member[] = [];
const planIds: string[] = [];
const reportIds: string[] = [];
const phones: string[] = [];

test.afterEach(async () => {
  for (const id of reportIds) {
    await sql(
      `delete from private.moderation_evidence e using public.reports r
        where r.id = $1 and e.target_type = r.target_type and e.target_id = r.target_id`,
      [id],
    );
  }
  await deleteReports(...reportIds.splice(0));
  if (planIds.length) await adminClient().from("plans").delete().in("id", planIds.splice(0));
  await removeMembers(...people.splice(0));
  // A number left blocked would break every later sign-up test on it.
  for (const phone of phones.splice(0)) {
    await deleteUserByPhone(phone);
    await sql("delete from private.phone_blocks where phone_hash = private.phone_hash($1)", [
      phone,
    ]);
  }
});

async function member(options: Parameters<typeof createMember>[0] = {}): Promise<Member> {
  const person = await createMember({ terms: "current", ...options });
  people.push(person);
  return person;
}

/** A second browser signed in as a moderator or admin. */
async function staffPage(browser: Browser, role: "moderator" | "admin") {
  const staff = await member({ firstName: "Mona", role, gender: "male" });
  const context = await browser.newContext({ ...test.info().project.use });
  await signInFreshWithApi(context, staff);
  return { page: await context.newPage(), context, staff };
}

/**
 * A reserved sign-up number for this test. The sign-in route allows five codes an hour per number and
 * several specs share the three numbers, so the local counters are cleared (keys are hashed, so all
 * per-phone counters of this test database go).
 */
async function freshNumber() {
  const claimed = await claimFreshSignupPhone();
  phones.push(claimed.phone);
  await sql("delete from private.rate_limits where key like 'otp_phone%'");
  await sql("delete from private.phone_blocks where phone_hash = private.phone_hash($1)", [
    claimed.phone,
  ]);
  return claimed;
}

/** Sends the number from the sign-in screen until it shows the code box or the expected message. */
async function askForCode(page: Page, national: string, expected: "code" | "blocked") {
  await openSignIn(page);
  const alert = page.locator('#main form [role="alert"]');
  const code = page.locator('input[name="code"]');
  const phone = page.locator('input[name="phone"]');
  await openPhoneForm(page);
  await hydrated(phone);
  for (let attempt = 0; attempt < 5; attempt++) {
    await phone.fill(national);
    await page.locator('#main form button[type="submit"]').click();
    await expect(code.or(alert)).toBeVisible({ timeout: 15_000 });
    if (expected === "code" && (await code.isVisible())) return;
    if (expected === "blocked") {
      // A blocked number never gets a code step.
      expect(await code.isVisible()).toBe(false);
      if (/can.t be used/.test(await alert.innerText())) return;
    }
    await page.waitForTimeout(5_600); // Auth sends one code per number every 5 seconds
  }
  throw new Error(`sign-in never showed: ${expected}`);
}

async function signUp(page: Page, national: string, firstName: string) {
  await askForCode(page, national, "code");
  await enterCodeViaUi(page);
  await page.waitForURL((url) => url.pathname === "/onboarding");
  await completeOnboardingViaUi(page, { firstName, lastInitial: "Q", gender: "male" });
  await page.waitForURL((url) => url.pathname === "/discover", { timeout: 20_000 });
}

async function deleteAccountViaUi(page: Page) {
  const open = page.getByTestId("delete-account");
  await hydrated(open);
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Delete your account?" });
  await dialog.getByLabel("Type delete to confirm").fill("DELETE");
  await dialog.getByTestId("confirm-delete-account").click();
  await expect(page).toHaveURL(/\/auth\/account-deleted$/);
}

/** A member reports somebody's chat message, from the chat. Returns the report id. */
async function reportMessageInChat(page: Page, reporter: Member, planId: string, words: string) {
  await openAs(page.context(), reporter, { baseURL: baseURL(), acceptTerms: true });
  await page.goto(`/p/${planId}/chat`);
  const room = page.locator("[data-chat-room]");
  await hydrated(room);
  await page
    .locator('li[data-kind="user"]', { hasText: words })
    .getByRole("button", { name: /More options for the message from/ })
    .click();
  await page
    .getByRole("dialog", { name: "Message options" })
    .getByRole("button", { name: "Report message" })
    .click();
  const form = page.getByRole("dialog", { name: "Report this message" });
  await form.getByRole("radio", { name: "Harassment or bullying" }).check();
  await form.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByRole("dialog", { name: "Thanks, we got your report" })).toBeVisible();
  const { data, error } = await adminClient()
    .from("reports")
    .select("id")
    .eq("reporter_id", reporter.id)
    .eq("target_type", "message")
    .eq("status", "open")
    .single();
  if (error) throw error;
  reportIds.push(data.id as string);
  return data.id as string;
}

async function chatMessage(planId: string, senderId: string, words: string) {
  const { error } = await adminClient()
    .from("messages")
    .insert({ plan_id: planId, sender_id: senderId, kind: "user", body: words });
  if (error) throw error;
}

/** Opens the kept copy of a report in the console, the way a moderator does. */
async function openKeptCopy(page: Page, reportId: string) {
  await page.goto("/admin/reports");
  const card = page.locator(`[data-testid="report-card"][data-report-id="${reportId}"]`);
  const open = card.getByTestId("open-evidence");
  await hydrated(open);
  await open.click();
  return { card, evidence: card.getByTestId("evidence") };
}

const keptCopies = async (reportId: string) =>
  sql(
    `select e.message_body, e.captured_at, e.expires_at from private.moderation_evidence e
       join public.reports r on r.target_type = e.target_type and r.target_id = e.target_id
      where r.id = $1`,
    [reportId],
  );

/** Everything the ban list, the send gate and the audit log hold, as one text. */
async function storedText(): Promise<string> {
  const rows = await sql<{ t: string }>(
    `select row_to_json(b)::text as t from private.phone_blocks b
     union all select row_to_json(a)::text from private.otp_send_allowances a
     union all select row_to_json(d)::text from private.sms_hook_decisions d
     union all select row_to_json(l)::text from public.audit_log l
     union all select row_to_json(e)::text from private.moderation_evidence e`,
  );
  return rows.map((row) => row.t).join("\n");
}

test("ban, delete the account, sign up again is refused, an admin lifts the block, sign-up works", async ({
  page,
  browser,
}) => {
  test.slow();
  const { phone, national } = await freshNumber();
  const reporter = await member({ firstName: "Rabia" });
  const { page: adminPage, context: adminContext } = await staffPage(browser, "admin");

  await signUp(page, national, "Zaid");
  const offenderId = (await findUserIdByPhone(phone))!;
  const reportId = await insertReport({
    reporterId: reporter.id,
    targetType: "user",
    targetId: offenderId,
  });
  reportIds.push(reportId);

  const { dialog } = await openActionDialog(adminPage, reportId);
  await chooseAction(dialog, "ban");
  await saveDecision(adminPage, dialog);

  // The banned person is told, and deletes the account from that screen.
  await page.context().clearCookies({ name: "mahol-gate" });
  await page.goto("/discover");
  await expect(page.getByTestId("account-status")).toHaveAttribute("data-status", "banned");
  await deleteAccountViaUi(page);
  expect(await findUserIdByPhone(phone)).toBeUndefined();

  // Same number again: the message, no code step, no new account.
  await page.context().clearCookies();
  await askForCode(page, national, "blocked");
  await expect(page.locator('#main form [role="alert"]')).toContainText(
    "This number can't be used to join Mahol. For help, write to",
  );
  expect(await findUserIdByPhone(phone)).toBeUndefined();

  // The number is listed, but only as a hash: it is nowhere in the block tables or the audit log.
  const listed = await sql(
    "select reason from private.phone_blocks where phone_hash = private.phone_hash($1)",
    [phone],
  );
  expect(listed).toEqual([{ reason: "banned" }]);
  const stored = await storedText();
  expect(stored).toContain("report.ban");
  expect(stored).not.toContain(national);
  expect(stored).not.toContain(Buffer.from(national).toString("hex"));

  await adminPage.goto("/admin/settings");
  const form = adminPage.getByTestId("lift-block-form");
  await hydrated(form.getByRole("button", { name: "Lift block" }));
  await form.getByLabel("Phone number with country code").fill(phone);
  await form.getByLabel("Reason").fill("SIM reissued to a new owner");
  await form.getByRole("button", { name: "Lift block" }).click();
  await expect(adminPage.getByText("Block lifted. This number can join again.")).toBeVisible();
  expect(await storedText()).not.toContain(national);
  await adminContext.close();

  await signUp(page, national, "Naya");
  const newId = await findUserIdByPhone(phone);
  expect(newId).toBeTruthy();
  expect(newId).not.toBe(offenderId);
});

test("a reported message outlives its sender's account; the copy goes when the report closes, and after 30 days at the latest", async ({
  page,
  browser,
}) => {
  test.slow();
  const host = await member({ firstName: "Hana" });
  const first = await member({ firstName: "Sami", gender: "male" });
  const second = await member({ firstName: "Omar", gender: "male" });
  const reporterA = await member({ firstName: "Rabia" });
  const reporterB = await member({ firstName: "Rida" });
  const plan = await seedPlan({
    hostId: host.id,
    title: unique("E2E journey sender"),
    startsInHours: 72,
    members: [first, second, reporterA, reporterB].map((p) => ({ userId: p.id })),
  });
  planIds.push(plan.id);
  const wordsA = unique("first rude words");
  const wordsB = unique("second rude words");
  await chatMessage(plan.id, first.id, wordsA);
  await chatMessage(plan.id, second.id, wordsB);
  const reportA = await reportMessageInChat(page, reporterA, plan.id, wordsA);
  await page.context().clearCookies();
  const reportB = await reportMessageInChat(page, reporterB, plan.id, wordsB);

  for (const sender of [first, second]) {
    await page.context().clearCookies();
    await openAs(page.context(), sender, { baseURL: baseURL(), acceptTerms: true });
    await page.goto("/settings/safety");
    await deleteAccountViaUi(page);
  }
  // The messages themselves are gone from the chat.
  const left = await adminClient().from("messages").select("body").eq("plan_id", plan.id);
  expect(left.data?.map((m) => m.body)).not.toContain(wordsA);

  const { page: modPage, context: modContext } = await staffPage(browser, "moderator");
  const { card, evidence } = await openKeptCopy(modPage, reportA);
  await expect(evidence).toContainText(wordsA);
  await card.getByRole("button", { name: "Take action" }).click();
  const dialog = modPage.getByRole("dialog", { name: "Take action on this report" });
  await chooseAction(dialog, "ban");
  await saveDecision(modPage, dialog);

  // The hourly job: the closed report's copy goes, the open one stays.
  expect(await keptCopies(reportA)).toHaveLength(1);
  await sql("select private.purge_evidence()");
  expect(await keptCopies(reportA)).toEqual([]);
  expect(await keptCopies(reportB)).toHaveLength(1);

  // Case 2: 31 days later the report is still open. Both times move together, as if time had passed.
  await sql(
    `update private.moderation_evidence e
        set captured_at = e.captured_at - interval '31 days', expires_at = e.expires_at - interval '31 days'
       from public.reports r
      where r.id = $1 and e.target_type = r.target_type and e.target_id = r.target_id`,
    [reportB],
  );
  await sql("select private.purge_evidence()");
  expect(await keptCopies(reportB)).toEqual([]);
  const still = await adminClient().from("reports").select("status").eq("id", reportB).single();
  expect(still.data?.status).toBe("open");
  await modPage.goto("/admin/reports");
  const late = modPage.locator(`[data-testid="report-card"][data-report-id="${reportB}"]`);
  await expect(late.getByTestId("evidence-removed")).toContainText(
    "The kept copy has been removed.",
  );
  await expect(late.getByTestId("open-evidence")).toHaveCount(0);
  await expect(late).not.toContainText(wordsB);
  // Nothing is left to judge: the report can only be dismissed.
  const act = late.getByRole("button", { name: "Take action" });
  await hydrated(act);
  await act.click();
  const lateDialog = modPage.getByRole("dialog", { name: "Take action on this report" });
  await expect(lateDialog.locator('input[name^="action-"]')).toHaveCount(1);
  await expect(lateDialog.locator('input[value="dismiss"]')).toHaveCount(1);
  await modContext.close();

  // The first person's number was listed by the ban: don't leave it behind.
  await sql("delete from private.phone_blocks where phone_hash = private.phone_hash($1)", [
    first.phone,
  ]);
});

test("a reported message outlives the HOST's account (plan and chat go) and the moderator still acts", async ({
  page,
  browser,
}) => {
  test.slow();
  const host = await member({ firstName: "Hana" });
  const sender = await member({ firstName: "Sami", gender: "male" });
  const reporter = await member({ firstName: "Rabia" });
  const reporter2 = await member({ firstName: "Rida" });
  const plan = await seedPlan({
    hostId: host.id,
    title: unique("E2E journey host"),
    startsInHours: 72,
    members: [sender, reporter, reporter2].map((p) => ({ userId: p.id })),
  });
  planIds.push(plan.id);
  const words = unique("rude words in the host's chat");
  await chatMessage(plan.id, sender.id, words);
  const reportId = await reportMessageInChat(page, reporter, plan.id, words);
  const moreWords = unique("more rude words");
  await chatMessage(plan.id, sender.id, moreWords);
  await page.context().clearCookies();
  const hideId = await reportMessageInChat(page, reporter2, plan.id, moreWords);

  await page.context().clearCookies();
  await openAs(page.context(), host, { baseURL: baseURL(), acceptTerms: true });
  await page.goto("/settings/safety");
  await deleteAccountViaUi(page);
  const gone = await adminClient().from("plans").select("id").eq("id", plan.id);
  expect(gone.data).toEqual([]);
  const chat = await adminClient().from("messages").select("id").eq("plan_id", plan.id);
  expect(chat.data).toEqual([]);

  const { page: modPage, context: modContext } = await staffPage(browser, "moderator");
  const { card, evidence } = await openKeptCopy(modPage, reportId);
  await expect(evidence).toContainText(words);
  await card.getByRole("button", { name: "Take action" }).click();
  const dialog = modPage.getByRole("dialog", { name: "Take action on this report" });
  await chooseAction(dialog, "warn");
  await saveDecision(modPage, dialog);

  // "Hide content" on the other message: the preview names the plan from the kept copy.
  const other = await openKeptCopy(modPage, hideId);
  await expect(other.evidence).toContainText(moreWords);
  await other.card.getByRole("button", { name: "Take action" }).click();
  const hideDialog = modPage.getByRole("dialog", { name: "Take action on this report" });
  const preview = await chooseAction(hideDialog, "hide_content");
  await expect(preview).toContainText("Your message was removed.");
  await expect(preview).toContainText(plan.title);
  await saveDecision(modPage, hideDialog);
  await modContext.close();

  const report = await adminClient()
    .from("reports")
    .select("status, resolution_action")
    .eq("id", reportId)
    .single();
  expect(report.data).toEqual({ status: "actioned", resolution_action: "warn" });
  expect((await notificationsOf(sender.id)).map(([type]) => type)).toContain("moderation_warning");

  // The sender is told, by the plan's name, and the notice leads to no missing page.
  await page.context().clearCookies();
  await openAs(page.context(), sender, { baseURL: baseURL(), acceptTerms: true });
  await page.goto("/notifications");
  const notice = page
    .locator("#main a, #main button")
    .filter({ hasText: "Your message was removed." });
  await expect(notice.first()).toContainText(plan.title);
  await notice.first().click();
  await expect(page).toHaveURL((url) => url.pathname === "/notifications");
});

test("first sign-up records the accepted version and time; newer terms ask the same person again", async ({
  page,
}) => {
  const { phone, national } = await freshNumber();
  const version = await currentLegalVersion();
  const before = Date.now();
  await signUp(page, national, "Zaid");
  const userId = (await findUserIdByPhone(phone))!;

  const rows = await adminClient()
    .from("legal_acceptances")
    .select("version, accepted_at")
    .eq("user_id", userId);
  expect(rows.data?.map((r) => r.version)).toEqual([version]);
  const at = Date.parse(rows.data![0]!.accepted_at as string);
  // A few seconds of slack: the database runs in a VM whose clock can drift from this one.
  expect(at).toBeGreaterThan(before - 5_000);
  expect(at).toBeLessThan(Date.now() + 5_000);

  // "The terms changed since": the database's version is shared by every spec and the app only accepts
  // its compiled text, so this person's acceptance is made to be for an older version instead.
  // Acceptances are append-only for every role, so triggers are off for this one statement.
  await acceptOldTerms(userId);
  await sql(
    `begin; set local session_replication_role = replica;
     delete from public.legal_acceptances where user_id = '${userId}' and version <> 'e2e-old';
     commit;`,
  );
  expect((await acceptancesOf(userId)).map(([v]) => v)).toEqual(["e2e-old"]);
  await page.context().clearCookies({ name: "mahol-gate" });

  await page.goto("/plans");
  await expect(page).toHaveURL((url) => url.pathname === "/consent");
  await page.getByTestId("terms-checkbox").check();
  await page.getByTestId("consent-form").locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname === "/plans");
  expect(pathOf(page)).toBe("/plans");
  expect((await acceptancesOf(userId)).map(([v]) => v).sort()).toEqual(["e2e-old", version].sort());
});
