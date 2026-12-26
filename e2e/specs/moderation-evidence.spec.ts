import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "../fixtures/axe";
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
import { adminClient, REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import { auditRows, deleteReports, insertReport } from "./admin.support";
import { seedPlan, unique } from "./after.support";
import {
  chooseAction,
  createMember,
  openAs,
  pathOf,
  removeMembers,
  saveDecision,
  type Member,
} from "./g4.support";

/**
 * Phase 2.5, G4: reported content outlives the account that posted it (a copy is kept for a moderator),
 * "ban" works on it, a banned number can't join again, and an admin can lift that block. Everything
 * is driven through the real console, sign-in and sign-up screens.
 */
test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);

const baseURL = () => test.info().project.use.baseURL!;
const people: Member[] = [];
const planIds: string[] = [];
const reportIds: string[] = [];

test.afterEach(async () => {
  await deleteReports(...reportIds.splice(0));
  if (planIds.length) await adminClient().from("plans").delete().in("id", planIds.splice(0));
  await removeMembers(...people.splice(0));
});

async function member(options: Parameters<typeof createMember>[0] = {}): Promise<Member> {
  const person = await createMember({ terms: "current", ...options });
  people.push(person);
  return person;
}

const evidenceViews = async (reportId: string) =>
  (await auditRows("evidence.view", reportId)).length;

test.describe("a kept copy of what an account left behind", () => {
  test("a moderator opens it on purpose (and only that report is audited), sees 'Account deleted', and can ban or dismiss only", async ({
    page,
  }) => {
    const host = await member({ firstName: "Hana" });
    const sender = await member({ firstName: "Sami", gender: "male" });
    const other = await member({ firstName: "Omar", gender: "male" });
    const reporter = await member({ firstName: "Rabia" });
    const moderator = await member({ firstName: "Mona", role: "moderator", gender: "male" });
    const plan = await seedPlan({
      hostId: host.id,
      title: unique("E2E kept copy"),
      startsInHours: 72,
      members: [{ userId: sender.id }, { userId: other.id }, { userId: reporter.id }],
    });
    planIds.push(plan.id);
    const words = unique("kept words");
    const messages = await adminClient()
      .from("messages")
      .insert([
        { plan_id: plan.id, sender_id: sender.id, kind: "user", body: words },
        { plan_id: plan.id, sender_id: other.id, kind: "user", body: unique("other words") },
      ])
      .select("id, sender_id");
    if (messages.error) throw messages.error;
    const idOf = (userId: string) => messages.data.find((m) => m.sender_id === userId)!.id;
    const reportA = await insertReport({
      reporterId: reporter.id,
      targetType: "message",
      targetId: idOf(sender.id),
    });
    const reportB = await insertReport({
      reporterId: reporter.id,
      targetType: "message",
      targetId: idOf(other.id),
    });
    reportIds.push(reportA, reportB);

    // Both senders delete their accounts: the messages are anonymised, copies are kept.
    for (const person of [sender, other]) {
      const deleted = await person.client.rpc("delete_my_account");
      expect(deleted.error).toBeNull();
    }

    await openAs(page.context(), moderator, { baseURL: baseURL(), acceptTerms: true });
    await page.goto("/admin/reports");
    const card = page.locator(`[data-testid="report-card"][data-report-id="${reportA}"]`);
    // The queue itself never shows a kept copy and never audits one.
    await expect(card).toBeVisible();
    await expect(card).not.toContainText(words);
    expect(await evidenceViews(reportA)).toBe(0);
    expect(await evidenceViews(reportB)).toBe(0);

    const open = card.getByTestId("open-evidence");
    await hydrated(open);
    await open.click();
    const evidence = card.getByTestId("evidence");
    await expect(evidence).toContainText(words);
    await expect(evidence.getByTestId("account-deleted-label")).toHaveText("Account deleted");
    await expect(evidence).toHaveAttribute("data-account-deleted", "true");
    // Its date: when the copy was taken (the account went) and the last day it is kept.
    await expect(evidence.getByTestId("evidence-saved")).toContainText("Account deleted");
    await expect(evidence.getByTestId("evidence-expires")).toContainText("Deleted by");
    // Opening it is saved: once, for this report only.
    expect(await evidenceViews(reportA)).toBe(1);
    expect(await evidenceViews(reportB)).toBe(0);

    // Only "ban" and "dismiss" make sense now: nobody is left to warn, suspend or tell.
    await card.getByRole("button", { name: "Take action" }).click();
    const dialog = page.getByRole("dialog", { name: "Take action on this report" });
    await expect(dialog.locator('input[name^="action-"]')).toHaveCount(2);
    await expect(dialog.locator('input[value="ban"]')).toHaveCount(1);
    await expect(dialog.locator('input[value="dismiss"]')).toHaveCount(1);
    const preview = await chooseAction(dialog, "ban");
    await expect(preview.getByTestId("notice-preview-item")).toHaveCount(0);
    await expect(preview).toContainText("Their account is deleted, so there is no one to tell.");
    await expect(preview).toContainText(
      "Their phone number, e-mail address and Google account are blocked from joining again until an admin lifts the block.",
    );
    // A moderator can't read the setting, so the sentence says it applies unless an admin switched it off.
    await expect(preview.getByTestId("notice-linked")).toContainText(
      "unless an admin has switched this off",
    );
    await expectNoSeriousA11yViolations(page, "ban dialog on a kept copy");
    await saveDecision(page, dialog, "private note");

    const report = await adminClient()
      .from("reports")
      .select("status, resolution_action")
      .eq("id", reportA)
      .single();
    expect(report.data).toEqual({ status: "actioned", resolution_action: "ban" });
    expect(await auditRows("report.ban", reportA)).toHaveLength(1);
  });
});

test.describe.serial("a banned number, and the admin who can lift the block", () => {
  async function tryToSignIn(page: Page, national: string, expectBlocked: boolean) {
    await openSignIn(page);
    const alert = page.locator('#main form [role="alert"]');
    const code = page.locator('input[name="code"]');
    for (let attempt = 0; attempt < 5; attempt++) {
      await openPhoneForm(page);
      await page.locator('input[name="phone"]').fill(national);
      await page.locator('#main form button[type="submit"]').click();
      await expect(code.or(alert)).toBeVisible({ timeout: 15_000 });
      if (!expectBlocked && (await code.isVisible())) return;
      if (
        expectBlocked &&
        (await alert.isVisible()) &&
        /can.t be used|استعمال نہیں/.test(await alert.innerText())
      ) {
        return;
      }
      await page.waitForTimeout(5_600); // one code per number every 5 seconds
    }
    throw new Error("sign-in never answered as expected");
  }

  test("banned from the kept copy, deleted number is refused on sign-in (en and ur), and an admin lifts it", async ({
    page,
    browser,
  }) => {
    const { phone, national } = await claimFreshSignupPhone();
    const reporter = await member({ firstName: "Rabia" });
    const admin = await member({ firstName: "Ada", role: "admin", gender: "male" });
    try {
      // A real new account signs up with the reserved test number and finishes onboarding ...
      await openSignIn(page);
      await openPhoneForm(page);
      await page.locator('input[name="phone"]').fill(national);
      await page.locator('#main form button[type="submit"]').click();
      await enterCodeViaUi(page);
      await page.waitForURL((url) => url.pathname === "/onboarding");
      await completeOnboardingViaUi(page, { firstName: "Zaid", lastInitial: "Q", gender: "male" });
      await page.waitForURL((url) => url.pathname === "/discover");
      const userId = (await findUserIdByPhone(phone))!;

      // ... is reported, then deletes the account through the real "Delete account" screen.
      reportIds.push(
        await insertReport({ reporterId: reporter.id, targetType: "user", targetId: userId }),
      );
      await page.goto("/settings/safety");
      await page.getByTestId("delete-account").click();
      const confirmation = page.getByRole("dialog", { name: "Delete your account?" });
      await confirmation.getByLabel("Type delete to confirm").fill("DELETE");
      await confirmation.getByTestId("confirm-delete-account").click();
      await expect(page).toHaveURL(/\/auth\/account-deleted$/);

      // The admin finds the report, opens the kept copy and bans the number.
      const adminContext = await browser.newContext({ ...test.info().project.use });
      const adminPage = await adminContext.newPage();
      await signInFreshWithApi(adminContext, admin);
      await adminPage.goto("/admin/reports");
      const card = adminPage.locator(
        `[data-testid="report-card"][data-report-id="${reportIds[0]}"]`,
      );
      const open = card.getByTestId("open-evidence");
      await hydrated(open);
      await open.click();
      const evidence = card.getByTestId("evidence");
      await expect(evidence).toContainText("Zaid");
      await expect(evidence.getByTestId("account-deleted-label")).toBeVisible();
      await expect(evidence).toHaveAttribute("data-can-ban", "true");
      await card.getByRole("button", { name: "Take action" }).click();
      const dialog = adminPage.getByRole("dialog", { name: "Take action on this report" });
      const preview = await chooseAction(dialog, "ban");
      // An admin reads the real setting (on by default): a linked live account is banned too.
      await expect(preview.getByTestId("notice-linked")).toContainText(
        "If they have already joined again with one of these, that account is banned too.",
      );
      await expect(preview.getByTestId("notice-linked")).not.toContainText("unless");
      await saveDecision(adminPage, dialog);
      const audit = await auditRows("report.ban", reportIds[0]!);
      expect(audit).toHaveLength(1);
      expect(JSON.stringify(audit[0]?.metadata)).not.toContain(national);

      // The number can't join again: the sign-in screen says so, in English and in Urdu.
      await page.context().clearCookies();
      await tryToSignIn(page, national, true);
      await expect(page.locator('#main form [role="alert"]')).toContainText(
        "This number can't be used to join Mahol. For help, write to",
      );
      await expect(page.getByTestId("contact-placeholder")).toBeVisible();
      await page.context().addCookies([{ name: "NEXT_LOCALE", value: "ur", url: baseURL() }]);
      await tryToSignIn(page, national, true);
      await expect(page.locator('#main form [role="alert"]')).toContainText(
        "یہ نمبر ماحول میں شامل ہونے کے لیے استعمال نہیں ہو سکتا۔ مدد کے لیے",
      );
      await page.context().clearCookies();

      // The admin lifts the block from the settings page.
      await adminPage.goto("/admin/settings");
      const form = adminPage.getByTestId("lift-block-form");
      await hydrated(form.getByRole("button", { name: "Lift block" }));
      // Mistakes are named at the field, and nothing is sent.
      await form.getByLabel("Phone number with country code").fill("0300 1234567");
      await form.getByRole("button", { name: "Lift block" }).click();
      await expect(form.getByText("Enter the number with its country code")).toBeVisible();
      await form.getByLabel("Phone number with country code").fill(phone);
      await form.getByLabel("Reason").fill("rang 03001234567");
      await form.getByRole("button", { name: "Lift block" }).click();
      // The whole sentence: the hint under the field also speaks of "a phone number or a date".
      await expect(form.getByText("The reason can't hold a phone number or a date")).toBeVisible();
      await form.getByLabel("Reason").fill("SIM reissued to a new owner");
      await form.getByRole("button", { name: "Lift block" }).click();
      await expect(adminPage.getByText("Block lifted. This number can join again.")).toBeVisible();
      // The number is not kept in the form, and the audit row has no number in it.
      await expect(form.getByLabel("Phone number with country code")).toHaveValue("");
      const lifted = await adminClient()
        .from("audit_log")
        .select("metadata")
        .eq("action", "phone_block.lift")
        .order("created_at", { ascending: false })
        .limit(1);
      expect(JSON.stringify(lifted.data)).not.toContain(national);
      expect(JSON.stringify(lifted.data)).toContain("SIM reissued");
      // Lifting a number that isn't blocked says so.
      await form.getByLabel("Phone number with country code").fill(phone);
      await form.getByRole("button", { name: "Lift block" }).click();
      await expect(form.getByTestId("lift-not-blocked")).toBeVisible();
      await expectNoSeriousA11yViolations(adminPage, "admin settings with the lift-block form");
      await adminContext.close();

      // After the lift they can join again.
      await tryToSignIn(page, national, false);
    } finally {
      await deleteUserByPhone(phone);
    }
  });

  test("the linked-ban switch is on by default, saves, and is for admins only", async ({
    page,
    browser,
  }) => {
    const admin = await member({ firstName: "Ada", role: "admin", gender: "male" });
    const moderator = await member({ firstName: "Mona", role: "moderator", gender: "male" });
    const read = async () =>
      (
        await adminClient()
          .from("app_settings")
          .select("ban_linked_accounts")
          .eq("id", true)
          .single()
      ).data?.ban_linked_accounts;
    expect(await read()).toBe(true);
    try {
      await signInFreshWithApi(page.context(), admin);
      await page.goto("/admin/settings");
      const toggle = page.getByTestId("ban-linked-toggle").getByRole("switch");
      await hydrated(toggle);
      await expect(toggle).toBeChecked();
      await page.getByTestId("ban-linked-toggle").click();
      await expect(page.getByTestId("ban-linked-state")).toHaveText("Off");
      await expect.poll(read).toBe(false);
      await page.reload();
      await expect(page.getByTestId("ban-linked-toggle").getByRole("switch")).not.toBeChecked();
    } finally {
      await adminClient().from("app_settings").update({ ban_linked_accounts: true }).eq("id", true);
    }
    expect(await read()).toBe(true);

    // A moderator never sees the settings page.
    const modContext = await browser.newContext({ ...test.info().project.use });
    await signInFreshWithApi(modContext, moderator);
    const modPage = await modContext.newPage();
    const response = await modPage.goto("/admin/settings");
    expect(response?.status()).toBe(404);
    expect(pathOf(modPage)).toBe("/admin/settings");
    await modContext.close();
  });
});
