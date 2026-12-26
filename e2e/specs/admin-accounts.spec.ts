/**
 * Phase 2.6 R2: the admin console for accounts without a phone. Invites by e-mail, people found by address,
 * a ban that takes other accounts on the same mailbox along, the limits on new accounts, the switch "hosts
 * need a checked ID" and lifting an e-mail block. English and Urdu, checked with axe. People get an address
 * through the local admin client; everything else goes through the real UI.
 */
import { expect, test, type Page } from "@playwright/test";
import { signInFreshWithApi, type FreshUser } from "../fixtures/auth";
import { expectNoSeriousA11yViolations } from "../fixtures/axe";
import { adminClient, REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import {
  auditRows,
  createPerson,
  deleteReports,
  expectNotFound,
  insertReport,
  removePeople,
} from "./admin.support";

test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);

const token = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function giveEmail(person: FreshUser, email: string): Promise<void> {
  const { error } = await adminClient().auth.admin.updateUserById(person.id, {
    email,
    email_confirm: true,
  });
  if (error) throw error;
}

async function inUrdu(page: Page): Promise<void> {
  const url = test.info().project.use.baseURL!;
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: "ur", url }]);
}

const statusOf = async (id: string) =>
  (await adminClient().from("profiles").select("status").eq("id", id).single()).data?.status;

test("before the script has loaded, a search can't put an address in the web address", async ({
  page,
  browser,
}) => {
  const admin = await createPerson("Areeba", "admin");
  const id = token();
  const plain = await browser.newContext({
    javaScriptEnabled: false,
    baseURL: test.info().project.use.baseURL,
  });
  try {
    await signInFreshWithApi(page.context(), admin);
    await plain.addCookies(await page.context().cookies());
    const early = await plain.newPage();
    await early.goto("/admin/users");
    const search = early.getByRole("searchbox", { name: /e-mail address/ });
    await search.fill(`early.${id}@gmail.com`);
    await expect(early.getByRole("button", { name: "Search", exact: true })).toBeDisabled();
    await search.press("Enter");
    await early.waitForTimeout(500);
    expect(early.url()).toMatch(/\/admin\/users$/);

    await page.goto("/admin/users");
    await expect(page.getByRole("button", { name: "Search", exact: true })).toBeEnabled();
  } finally {
    await plain.close();
    await removePeople(admin);
  }
});

test("an admin invites several people at once, finds one and removes the invite", async ({
  page,
}) => {
  const admin = await createPerson("Adeel", "admin");
  const id = token();
  const first = `guest.one.${id}@gmail.com`;
  try {
    await signInFreshWithApi(page.context(), admin);
    await page.goto("/admin/invites");
    const field = page.getByLabel("E-mail addresses");
    await hydrated(field);
    await field.fill(
      `${first}, guest2.${id}@example.pk\nguestone${id}+x@googlemail.com\nno-address\nx${id}@mailinator.com`,
    );
    await page.getByRole("button", { name: "Invite 5 people" }).click();
    const outcome = page.getByTestId("invite-outcome");
    await expect(outcome).toContainText("2 people invited. 1 was invited already.");
    await expect(outcome).toContainText("no-address: this isn't a full e-mail address");
    await expect(outcome).toContainText("throw-away e-mail services can't be used");
    // Only what needs fixing stays in the field.
    await expect(field).toHaveValue(`no-address\nx${id}@mailinator.com`);

    // The list hides the address and says who added it.
    const list = page.getByTestId("invite-list");
    await expect(list).toContainText("g***");
    await expect(list).toContainText("by Adeel T.");
    await expect(list).not.toContainText(first);
    await expectNoSeriousA11yViolations(page, "invites (en)");

    // An exact address is looked up without ever being in the web address.
    const find = page.getByTestId("find-invite");
    await find.getByLabel("Full e-mail address").fill(first.toUpperCase());
    await find.getByRole("button", { name: "Check" }).click();
    const found = find.getByTestId("invite-row");
    await expect(found).toContainText("Not joined yet");
    expect(page.url()).not.toContain("guest");
    await found.getByRole("button", { name: /Remove the invite/ }).click();
    await page
      .getByRole("dialog", { name: "Remove this invite?" })
      .getByRole("button", { name: "Remove invite" })
      .click();
    await expect(page.getByText("Invite removed.")).toBeVisible();
    await find.getByRole("button", { name: "Check" }).click();
    await expect(find).toContainText("This address isn't invited.");

    const { data: audit } = await adminClient()
      .from("audit_log")
      .select("action, metadata")
      .eq("actor_id", admin.id)
      .like("action", "email_invite.%")
      .order("created_at");
    expect(audit?.map((row) => row.action)).toEqual(["email_invite.add", "email_invite.remove"]);
    expect(JSON.stringify(audit)).not.toContain("guest");

    await inUrdu(page);
    await page.goto("/admin/invites");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("ای میل سے دعوت نامے");
    await expectNoSeriousA11yViolations(page, "invites (ur)");
  } finally {
    await removePeople(admin);
  }
});

test("a moderator can't open the invites", async ({ page }) => {
  const moderator = await createPerson("Mona", "moderator");
  try {
    await signInFreshWithApi(page.context(), moderator);
    await expectNotFound(page, "/admin/invites");
  } finally {
    await removePeople(moderator);
  }
});

test("a moderator finds someone by address and bans them with the other account on the mailbox", async ({
  page,
}) => {
  const id = token();
  const [moderator, target, twin, other] = await Promise.all([
    createPerson("Mona", "moderator"),
    createPerson("Qasim"),
    createPerson("Kamran"),
    createPerson("Nadia"),
  ]);
  const reportIds: string[] = [];
  try {
    await giveEmail(target, `twin.${id}@gmail.com`);
    await giveEmail(twin, `t.win${id}@gmail.com`);
    await giveEmail(other, `other.${id}@gmail.com`);
    await signInFreshWithApi(page.context(), moderator);
    await page.goto("/admin/users");
    const search = page.getByRole("searchbox", { name: /e-mail address/ });
    await hydrated(search);
    await search.fill(`nobody.${id}@gmail.com`);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.getByText("No account has this e-mail address.")).toBeVisible();

    // Any spelling of the mailbox finds both; the address isn't in the web address, and is partly hidden.
    await search.fill(`TWIN${id}@gmail.com`);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page).toHaveURL(/\/admin\/users\?ids=[0-9a-f,-]+$/);
    await expect(page.getByTestId("user-row")).toHaveCount(2);
    const row = page.locator(`[data-testid="user-row"][data-user-id="${target.id}"]`);
    await expect(row).toContainText("t***");
    await expect(page.locator("main")).not.toContainText(`twin.${id}@`);

    await row.getByRole("button", { name: "Change status" }).click();
    const dialog = page.getByRole("dialog", { name: "Change account status" });
    await dialog
      .locator("label")
      .filter({ has: page.locator('input[value="banned"]') })
      .click();
    const linked = dialog.getByTestId("linked-account");
    await expect(linked).toHaveCount(1);
    const box = linked.getByRole("checkbox", { name: /Also ban Kamran T\./ });
    await expect(box).not.toBeChecked();
    await expectNoSeriousA11yViolations(page, "ban with linked accounts (en)");
    await box.check();
    await dialog.getByRole("button", { name: "Save status" }).click();
    await expect(page.getByText("Status updated.")).toBeVisible();
    expect(await Promise.all([target, twin, other].map((p) => statusOf(p.id)))).toEqual([
      "banned",
      "banned",
      "active",
    ]);
    expect((await auditRows("user.linked_ban", twin.id))[0]).toMatchObject({
      actor_id: moderator.id,
      metadata: { offender_id: target.id, source: "same_mailbox" },
    });

    // The same choice when the ban answers a report, in Urdu. Here nobody else has the mailbox.
    reportIds.push(
      await insertReport({ reporterId: null, targetType: "user", targetId: other.id }),
    );
    await inUrdu(page);
    await page.goto("/admin/reports");
    const act = page.locator(`[data-report-id="${reportIds[0]}"]`).getByRole("button").last();
    await hydrated(act);
    await act.click();
    const report = page.getByRole("dialog");
    await report
      .locator("label")
      .filter({ has: page.locator('input[value="ban"]') })
      .click();
    await expect(report.getByTestId("linked-none")).toHaveText(
      "کوئی اور اکاؤنٹ یہ ای میل باکس استعمال نہیں کرتا۔",
    );
    await expectNoSeriousA11yViolations(page, "ban from a report (ur)");
  } finally {
    await deleteReports(...reportIds);
    await removePeople(moderator, target, twin, other);
  }
});

test("an admin sets the limits on new accounts; the e-mail limit must stay below the total", async ({
  page,
}) => {
  const admin = await createPerson("Adeel", "admin");
  const columns = "signups_per_hour, email_signups_per_hour, signups_per_connection_per_hour";
  const read = async () =>
    (await adminClient().from("app_settings").select(columns).eq("id", true).single()).data!;
  const before = await read();
  try {
    await signInFreshWithApi(page.context(), admin);
    await page.goto("/admin/settings");
    const form = page.getByTestId("signup-limits-form");
    const total = form.getByLabel("In total");
    const email = form.getByLabel("By e-mail");
    await hydrated(total);
    await total.fill("60");
    await email.fill("60");
    await form.getByRole("button", { name: "Save account limits" }).click();
    await expect(form).toContainText("The e-mail limit must be lower than the total");
    expect(await read()).toEqual(before);
    await email.fill("30");
    await form.getByRole("button", { name: "Save account limits" }).click();
    await expect(page.getByText("Account limits saved.")).toBeVisible();
    expect(await read()).toMatchObject({ signups_per_hour: 60, email_signups_per_hour: 30 });

    // The host switch belongs to every other spec that publishes a plan, so the save is made to fail here:
    // it says so and goes back. Saving it for real is covered by pgTAP and the action's own test.
    const card = page.getByTestId("host-check-card");
    const host = card.getByRole("switch", { name: "Hosts need a checked ID" });
    await expect(host).not.toBeChecked();
    await page.route("**/admin/settings", (route) =>
      route.request().method() === "POST" ? route.abort() : route.continue(),
    );
    await host.click();
    await expect(card).toContainText("No connection.");
    await expect(host).not.toBeChecked();
    await page.unroute("**/admin/settings");
    await expectNoSeriousA11yViolations(page, "settings (en)");

    await inUrdu(page);
    await page.goto("/admin/settings");
    await expect(page.getByRole("heading", { name: "فی گھنٹہ نئے اکاؤنٹ" })).toBeVisible();
    await expectNoSeriousA11yViolations(page, "settings (ur)");
  } finally {
    await adminClient().from("app_settings").update(before).eq("id", true);
    await removePeople(admin);
  }
});

test("an admin lifts an e-mail block; the address is never kept", async ({ page }) => {
  const admin = await createPerson("Adeel", "admin");
  const target = await createPerson("Qasim");
  const email = `lifted.${token()}@gmail.com`;
  try {
    await giveEmail(target, email);
    await adminClient().from("profiles").update({ status: "banned" }).eq("id", target.id);
    await signInFreshWithApi(page.context(), admin);
    await page.goto("/admin/settings");
    const form = page.getByTestId("lift-email-block-form");
    const address = form.getByLabel("Blocked e-mail address");
    await hydrated(address);
    await address.fill(email);
    await form.getByLabel("Reason").fill(`for ${email}`);
    await form.getByRole("button", { name: "Lift e-mail block" }).click();
    await expect(form).toContainText("The reason can't hold an e-mail address");
    await form.getByLabel("Reason").fill("mix-up");
    await form.getByRole("button", { name: "Lift e-mail block" }).click();
    await expect(page.getByText("Block lifted. This address can join again.")).toBeVisible();
    await expect(address).toHaveValue("");
    await address.fill(email);
    await form.getByRole("button", { name: "Lift e-mail block" }).click();
    await expect(page.getByTestId("lift-email-not-blocked")).toBeVisible();
  } finally {
    await removePeople(admin, target);
  }
});
