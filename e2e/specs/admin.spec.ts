/**
 * W2.6 admin console (docs/phases/phase-2.md): who gets in, the reports queue and its audit trail, the
 * SLA numbers, verification previews, users and settings, and the ambassador tools (create for a host,
 * bulk CSV, seed-weekend checklist). Every spec drives the real UI against the local stack; staff
 * accounts, reports and verification photos are made through the admin client and removed afterwards.
 */
import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { findUserIdByPhone, signInFreshWithApi, signInWithApi } from "../fixtures/auth";
import { adminClient, REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import {
  auditRows,
  createPerson,
  deletePlansByTitle,
  deleteReports,
  expectNotFound,
  insertReport,
  insertVerification,
  liveCityAndCategory,
  removePeople,
  removeVerificationFiles,
  seededHost,
  unique,
  weekendSlot,
} from "./admin.support";
import { karachiWall } from "./create.support";

test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);

const SECTION_PATHS = [
  "/admin",
  "/admin/reports",
  "/admin/audit",
  "/admin/verifications",
  "/admin/users",
  "/admin/invites",
  "/admin/plans",
  "/admin/words",
  "/admin/settings",
  "/admin/ambassador",
  "/admin/ambassador/bulk",
  "/admin/ambassador/weekend",
];

const sectionNav = (page: Page) => page.getByRole("navigation", { name: "Admin sections" });

// ---------------------------------------------------------------------------------------------
// Who gets in
// ---------------------------------------------------------------------------------------------
test.describe("access", () => {
  test("a signed-out visitor is sent to sign in", async ({ page }) => {
    await page.goto("/admin/reports");
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fadmin%2Freports/);
  });

  test("a staff member whose session ended is sent to sign in, then back; a signed-in non-staff user still gets a 404", async ({
    page,
  }) => {
    const moderator = await createPerson("Mona", "moderator");
    try {
      await signInFreshWithApi(page.context(), moderator);
      await page.goto("/admin/reports");
      await expect(page.getByRole("heading", { name: "Reports", level: 1 })).toBeVisible();
      // The session ends (cookies gone): the next page is the sign-in page, with the way back.
      await page.context().clearCookies();
      await page.goto("/admin/audit");
      await expect(page).toHaveURL(/\/sign-in\?next=%2Fadmin%2Faudit/);
    } finally {
      await removePeople(moderator);
    }
  });

  test("a regular user gets a 404 on every admin page", async ({ page }) => {
    await signInWithApi(page.context(), 1);
    for (const path of SECTION_PATHS) await expectNotFound(page, path);
    // And the console does not show up in their own navigation.
    await page.goto("/discover");
    await expect(page.getByRole("link", { name: /admin/i })).toHaveCount(0);
  });

  test("an ambassador gets the ambassador tools and nothing else", async ({ page }) => {
    const ambassador = await createPerson("Amna", "ambassador");
    try {
      await signInFreshWithApi(page.context(), ambassador);
      await page.goto("/admin");
      await expect(page).toHaveURL(/\/admin\/ambassador$/);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Create a plan for a host");
      await expect(page.getByTestId("admin-role")).toHaveText("Signed in as Ambassador");
      await expect(sectionNav(page).getByRole("link")).toHaveText(["Ambassador tools"]);
      for (const path of [
        "/admin/reports",
        "/admin/audit",
        "/admin/verifications",
        "/admin/users",
        "/admin/plans",
        "/admin/settings",
      ]) {
        await expectNotFound(page, path);
      }
      for (const path of [
        "/admin/ambassador",
        "/admin/ambassador/bulk",
        "/admin/ambassador/weekend",
      ]) {
        const response = await page.goto(path);
        expect(response?.status(), path).toBe(200);
      }
    } finally {
      await removePeople(ambassador);
    }
  });

  test("a moderator gets the moderation pages, not settings or ambassador tools", async ({
    page,
  }) => {
    const moderator = await createPerson("Mona", "moderator");
    try {
      await signInFreshWithApi(page.context(), moderator);
      await page.goto("/admin");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Moderation overview");
      await expect(page.getByTestId("admin-role")).toHaveText("Signed in as Moderator");
      await expect(sectionNav(page).getByRole("link")).toHaveText([
        "Overview",
        "Reports",
        "Audit log",
        "Verifications",
        "Users",
        "Plans",
        "Chat filter",
      ]);
      for (const path of [
        "/admin/reports",
        "/admin/audit",
        "/admin/verifications",
        "/admin/users",
        "/admin/plans",
      ]) {
        const response = await page.goto(path);
        expect(response?.status(), path).toBe(200);
      }
      for (const path of [
        "/admin/invites",
        "/admin/settings",
        "/admin/ambassador",
        "/admin/ambassador/bulk",
      ]) {
        await expectNotFound(page, path);
      }
    } finally {
      await removePeople(moderator);
    }
  });

  test("an admin gets every section", async ({ page }) => {
    await signInWithApi(page.context(), 3);
    await page.goto("/admin");
    await expect(page.getByTestId("admin-role")).toHaveText("Signed in as Admin");
    await expect(sectionNav(page).getByRole("link", { name: "Settings" })).toBeVisible();
    await expect(sectionNav(page).getByRole("link", { name: "Ambassador tools" })).toBeVisible();
    for (const path of SECTION_PATHS) {
      const response = await page.goto(path);
      expect(response?.status(), path).toBe(200);
    }
  });

  test("a suspended moderator is turned away", async ({ page }) => {
    const moderator = await createPerson("Sami", "moderator");
    try {
      await signInFreshWithApi(page.context(), moderator);
      await page.goto("/admin");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Moderation overview");
      await adminClient().from("profiles").update({ status: "suspended" }).eq("id", moderator.id);
      await expectNotFound(page, "/admin/reports");
    } finally {
      await removePeople(moderator);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Reports: queue, action, audit row, SLA numbers
// ---------------------------------------------------------------------------------------------
test.describe("reports", () => {
  test("a moderator warns on a report and the audit log records it", async ({ page }) => {
    const moderator = await createPerson("Mona", "moderator");
    const reporter = await createPerson("Rida");
    const target = await createPerson("Tariq");
    const details = unique("keeps sending rude messages");
    const reportId = await insertReport({
      reporterId: reporter.id,
      targetType: "user",
      targetId: target.id,
      reason: "harassment",
      details,
    });
    try {
      await signInFreshWithApi(page.context(), moderator);
      await page.goto("/admin/reports");
      const card = page.locator(`[data-report-id="${reportId}"]`);
      await expect(card).toBeVisible();
      await expect(card).toContainText("Harassment");
      await expect(card).toContainText(details);
      await expect(card).toContainText("Reported by Rida T.");
      await expect(card).toContainText("Tariq T.");

      const open = card.getByRole("button", { name: "Take action" });
      await hydrated(open);
      await open.click();
      const dialog = page.getByRole("dialog", { name: "Take action on this report" });
      // A person report offers person actions only (a message could also be hidden).
      await expect(dialog.locator('input[name^="action-"]')).toHaveCount(4);
      await dialog
        .locator("label")
        .filter({ has: page.locator('input[value="warn"]') })
        .click();
      await dialog.getByLabel("Note").fill("First warning");
      await dialog.getByRole("button", { name: "Save decision" }).click();
      await expect(page.getByText("Decision saved.")).toBeVisible();
      await expect(card).toBeHidden();

      const { data: report } = await adminClient()
        .from("reports")
        .select("status, resolution_action, resolution_note, handled_by")
        .eq("id", reportId)
        .single();
      expect(report).toMatchObject({
        status: "actioned",
        resolution_action: "warn",
        resolution_note: "First warning",
        handled_by: moderator.id,
      });
      const audit = await auditRows("report.warn", reportId);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actor_id: moderator.id, target_type: "report" });

      // The handled report moves to the "Actioned" tab, and the audit log viewer lists the action.
      await page
        .getByRole("navigation", { name: "Report status" })
        .getByRole("link", { name: "Actioned" })
        .click();
      const handled = page.locator(`[data-report-id="${reportId}"]`);
      await expect(handled).toContainText("Decision: Warn");
      await expect(handled).toContainText("Note: First warning");
      await page.goto("/admin/audit?group=report");
      const row = page.locator('[data-testid="audit-row"][data-action="report.warn"]').first();
      await expect(row).toBeVisible();
      await expect(row).toContainText("By Mona T.");
    } finally {
      await deleteReports(reportId);
      await removePeople(moderator, reporter, target);
    }
  });

  test("a report someone else already handled says so", async ({ page }) => {
    const moderator = await createPerson("Mona", "moderator");
    const reporter = await createPerson("Rida");
    const target = await createPerson("Tariq");
    const reportId = await insertReport({
      reporterId: reporter.id,
      targetType: "user",
      targetId: target.id,
      reason: "spam",
    });
    try {
      await signInFreshWithApi(page.context(), moderator);
      await page.goto("/admin/reports");
      const card = page.locator(`[data-report-id="${reportId}"]`);
      await hydrated(card.getByRole("button", { name: "Take action" }));
      // Someone else handles it first.
      await adminClient()
        .from("reports")
        .update({
          status: "dismissed",
          resolution_action: "dismiss",
          handled_by: moderator.id,
          handled_at: new Date().toISOString(),
        })
        .eq("id", reportId);
      await card.getByRole("button", { name: "Take action" }).click();
      const dialog = page.getByRole("dialog");
      await dialog
        .locator("label")
        .filter({ has: page.locator('input[value="dismiss"]') })
        .click();
      await dialog.getByRole("button", { name: "Save decision" }).click();
      await expect(dialog.getByRole("alert")).toContainText("Someone already handled this");
    } finally {
      await deleteReports(reportId);
      await removePeople(moderator, reporter, target);
    }
  });

  test("the overview shows open reports and highlights one past 24 hours", async ({ page }) => {
    const moderator = await createPerson("Mona", "moderator");
    const reporter = await createPerson("Rida");
    const target = await createPerson("Tariq");
    const reportId = await insertReport({
      reporterId: reporter.id,
      targetType: "user",
      targetId: target.id,
      reason: "spam",
      ageHours: 30,
    });
    try {
      await signInFreshWithApi(page.context(), moderator);
      await page.goto("/admin");
      const count = async (id: string) =>
        Number(((await page.getByTestId(id).innerText()).match(/\d+/) ?? ["0"])[0]);
      expect(await count("sla-open")).toBeGreaterThanOrEqual(1);
      expect(await count("sla-over")).toBeGreaterThanOrEqual(1);
      await expect(page.getByTestId("sla-oldest")).toContainText(/\d+ d \d+ h|\d+ h \d+ min/);
      await expect(page.getByTestId("sla-window-7")).toBeVisible();
      await expect(page.getByTestId("sla-window-30")).toBeVisible();
      await expect(
        page.getByRole("status").filter({ hasText: "past the 24-hour target" }),
      ).toBeVisible();

      await page.goto("/admin/reports");
      const card = page.locator(`[data-report-id="${reportId}"]`);
      await expect(card.locator('[data-sla="breached"]')).toHaveText("Overdue");
    } finally {
      await deleteReports(reportId);
      await removePeople(moderator, reporter, target);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Verifications
// ---------------------------------------------------------------------------------------------
test.describe("verifications", () => {
  test("documents open one request at a time (audited, short-lived links); a rejection needs a reason, an approval verifies the host", async ({
    page,
  }) => {
    const moderator = await createPerson("Mona", "moderator");
    const rejected = await createPerson("Rabia");
    const approved = await createPerson("Aamir");
    const a = await insertVerification(rejected.id);
    const b = await insertVerification(approved.id);
    try {
      await signInFreshWithApi(page.context(), moderator);
      await page.goto("/admin/verifications");
      const cardA = page.locator(`[data-verification-id="${a.id}"]`);
      await expect(cardA).toBeVisible();
      // The queue itself shows no ID document and has made no link to one.
      await expect(page.locator("img")).toHaveCount(0);
      expect(await auditRows("verification.view", a.id)).toHaveLength(0);
      const showA = cardA.getByTestId("show-documents");
      await hydrated(showA);
      await showA.click();
      const images = cardA.locator("img");
      await expect(images).toHaveCount(3);
      // Only the request that was opened: the other card still shows nothing, and one audit row exists.
      await expect(page.locator(`[data-verification-id="${b.id}"] img`)).toHaveCount(0);
      const viewed = await auditRows("verification.view", a.id);
      expect(viewed).toHaveLength(1);
      expect(viewed[0]).toMatchObject({ actor_id: moderator.id });
      expect(await auditRows("verification.view", b.id)).toHaveLength(0);
      for (const image of await images.all()) {
        const src = (await image.getAttribute("src")) ?? "";
        expect(src).toContain("/object/sign/host-verifications/");
        const token = new URL(src).searchParams.get("token") ?? "";
        const payload = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()) as {
          exp: number;
        };
        const secondsLeft = payload.exp - Date.now() / 1000;
        expect(secondsLeft, "a signed URL lives five minutes at most").toBeLessThanOrEqual(305);
        expect(secondsLeft).toBeGreaterThan(200);
        const fetched = await page.request.get(src);
        expect(fetched.status()).toBe(200);
        expect(fetched.headers()["content-type"]).toContain("image/jpeg");
      }

      // Reject: the reason is required.
      await hydrated(cardA.getByRole("button", { name: "Reject" }));
      await cardA.getByRole("button", { name: "Reject" }).click();
      const dialog = page.getByRole("dialog", { name: "Reject this verification" });
      await dialog.getByRole("button", { name: "Reject verification" }).click();
      await expect(dialog).toContainText("Write a reason so the person knows what to fix.");
      await dialog.getByLabel("Reason").fill("The ID photo is blurry.");
      await dialog.getByRole("button", { name: "Reject verification" }).click();
      await expect(page.getByText("Rejected.")).toBeVisible();
      await expect(cardA).toBeHidden();
      const { data: rowA } = await adminClient()
        .from("host_verifications")
        .select("status, reject_reason, reviewed_by")
        .eq("id", a.id)
        .single();
      expect(rowA).toMatchObject({
        status: "rejected",
        reject_reason: "The ID photo is blurry.",
        reviewed_by: moderator.id,
      });
      expect(await auditRows("verification.reject", a.id)).toHaveLength(1);

      // Approve.
      const cardB = page.locator(`[data-verification-id="${b.id}"]`);
      await hydrated(cardB.getByRole("button", { name: "Approve" }));
      await cardB.getByRole("button", { name: "Approve" }).click();
      await expect(page.getByText("Approved.")).toBeVisible();
      await expect(cardB).toBeHidden();
      const { data: profile } = await adminClient()
        .from("profiles")
        .select("is_verified_host")
        .eq("id", approved.id)
        .single();
      expect(profile?.is_verified_host).toBe(true);
      expect(await auditRows("verification.approve", b.id)).toHaveLength(1);

      // The decided ones are in the other tabs (without photos, and nothing to open).
      await page
        .getByRole("navigation", { name: "Verification status" })
        .getByRole("link", { name: "Rejected" })
        .click();
      const done = page.locator(`[data-verification-id="${a.id}"]`);
      await expect(done).toContainText("Reason: The ID photo is blurry.");
      await expect(done.locator("img")).toHaveCount(0);
      await expect(done.getByTestId("show-documents")).toHaveCount(0);
    } finally {
      await removeVerificationFiles([...a.paths, ...b.paths]);
      await removePeople(moderator, rejected, approved);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Users and plans
// ---------------------------------------------------------------------------------------------
test.describe("users", () => {
  test("search by phone ending; a moderator suspends someone and cannot touch staff", async ({
    page,
  }) => {
    const moderator = await createPerson("Mona", "moderator");
    const staff = await createPerson("Zeenat", "moderator");
    const target = await createPerson("Qasim");
    try {
      await signInFreshWithApi(page.context(), moderator);
      await page.goto("/admin/users");
      const search = page.getByRole("searchbox", { name: /Name, last 4 digits/ });
      await hydrated(search);

      await search.fill(target.phone.slice(-4));
      await page.getByRole("button", { name: "Search", exact: true }).click();
      const row = page.locator(`[data-user-id="${target.id}"]`);
      await expect(row).toBeVisible();
      await expect(row).toContainText(`Phone ending ${target.phone.slice(-4)}`);
      // The full phone number is never shown.
      await expect(page.locator("main")).not.toContainText(target.phone);

      // Suspend with a reason.
      await hydrated(row.getByRole("button", { name: "Change status" }));
      await row.getByRole("button", { name: "Change status" }).click();
      const dialog = page.getByRole("dialog", { name: "Change account status" });
      await dialog
        .locator("label")
        .filter({ has: page.locator('input[value="suspended"]') })
        .click();
      await dialog.getByLabel("Reason").fill("Repeated spam.");
      await dialog.getByRole("button", { name: "Save status" }).click();
      await expect(page.getByText("Status updated.")).toBeVisible();
      await expect(row).toContainText("Suspended");
      const { data: profile } = await adminClient()
        .from("profiles")
        .select("status")
        .eq("id", target.id)
        .single();
      expect(profile?.status).toBe("suspended");
      const audit = await auditRows("user.set_status", target.id);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actor_id: moderator.id });

      // Staff accounts: no controls for a moderator.
      await page.goto(`/admin/users?q=${encodeURIComponent(staff.phone.slice(-4))}`);
      const staffRow = page.locator(`[data-user-id="${staff.id}"]`);
      await expect(staffRow).toContainText("Staff accounts can only be changed by an admin.");
      await expect(staffRow.getByRole("button")).toHaveCount(0);
    } finally {
      await removePeople(moderator, staff, target);
    }
  });

  test("an admin makes someone a moderator and the change is audited", async ({ page }) => {
    const person = await createPerson("Nadia");
    try {
      await signInWithApi(page.context(), 3);
      await page.goto(`/admin/users?q=${encodeURIComponent(person.phone.slice(-4))}`);
      const row = page.locator(`[data-user-id="${person.id}"]`);
      await expect(row).toBeVisible();
      await hydrated(row.getByRole("button", { name: "Change role" }));
      await row.getByRole("button", { name: "Change role" }).click();
      const dialog = page.getByRole("dialog", { name: "Change role" });
      await dialog
        .locator("label")
        .filter({ has: page.locator('input[value="moderator"]') })
        .click();
      await dialog.getByRole("button", { name: "Save role" }).click();
      await expect(page.getByText("Role updated.")).toBeVisible();
      await expect(row).toContainText("Moderator");
      const { data } = await adminClient()
        .from("profiles")
        .select("role")
        .eq("id", person.id)
        .single();
      expect(data?.role).toBe("moderator");
      expect(await auditRows("user.set_role", person.id)).toHaveLength(1);
    } finally {
      await removePeople(person);
    }
  });

  test("a moderator sees no role control, and plans search covers every audience", async ({
    page,
  }) => {
    const moderator = await createPerson("Mona", "moderator");
    const target = await createPerson("Hina");
    try {
      await signInFreshWithApi(page.context(), moderator);
      await page.goto(`/admin/users?q=${encodeURIComponent(target.phone.slice(-4))}`);
      const row = page.locator(`[data-user-id="${target.id}"]`);
      await expect(row.getByRole("button", { name: "Change status" })).toBeVisible();
      await expect(row.getByRole("button", { name: "Change role" })).toHaveCount(0);

      // A women-only plan is visible here although a male moderator could not open it in the app.
      const host = await seededHost(4);
      const { city, category } = await liveCityAndCategory();
      const title = unique("Moderation search plan");
      const { data: plan, error } = await adminClient()
        .from("plans")
        .insert({
          host_id: host.id,
          category_id: category.id,
          city_id: city.id,
          title,
          starts_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
          capacity: 6,
          audience: "women_only",
          status: "published",
          area_name: "F-7",
        })
        .select("id")
        .single();
      if (error) throw error;
      try {
        await page.goto(`/admin/plans?q=${encodeURIComponent(title)}`);
        const planRow = page.locator(`[data-plan-id="${plan.id}"]`);
        await expect(planRow).toBeVisible();
        await expect(planRow).toContainText("Women only");
        await expect(planRow).toContainText("Published");
      } finally {
        await adminClient().from("plans").delete().eq("id", plan.id);
      }
    } finally {
      await removePeople(moderator, target);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Settings (admin only)
// ---------------------------------------------------------------------------------------------
test.describe("settings", () => {
  test("an admin switches a city live and edits a rate limit; both are audited", async ({
    page,
  }) => {
    const admin = adminClient();
    const slug = `e2e-${Date.now().toString(36)}`;
    const { data: city, error } = await admin
      .from("cities")
      .insert({ slug, name_en: `E2E City ${slug}`, name_ur: "ای ٹو ای", is_live: false })
      .select("id")
      .single();
    if (error) throw error;
    const adminId = await findUserIdByPhone("+923000000003");
    // seed.sql raises every limit for local and CI, because the other specs reuse a few seeded users.
    // This test changes only host_lookup (the seed does not set it, and 5,000 is more generous than the
    // default), so nobody is throttled meanwhile, and puts the stored object back exactly as it was.
    const { data: before } = await admin
      .from("app_settings")
      .select("rate_limits")
      .eq("id", true)
      .single();
    const originalLimits = (before?.rate_limits ?? {}) as Record<string, number>;
    const storedLimits = async () =>
      (await admin.from("app_settings").select("rate_limits").eq("id", true).single()).data
        ?.rate_limits;
    try {
      await signInWithApi(page.context(), 3);
      await page.goto("/admin/settings");
      const toggle = page.getByRole("switch", { name: `Show E2E City ${slug} in the app` });
      await hydrated(toggle);
      await toggle.click();
      await expect(page.getByText("Updated.")).toBeVisible();
      await expect(page.getByTestId(`live-city-${city.id}`)).toContainText("Live");
      const { data: row } = await admin.from("cities").select("is_live").eq("id", city.id).single();
      expect(row?.is_live).toBe(true);
      expect((await auditRows("cities.update", city.id)).length).toBeGreaterThanOrEqual(1);

      // Rate limits: each field has its own maximum, and only changed fields are saved.
      const save = page.getByRole("button", { name: "Save limits" });
      const input = page.getByLabel("Host phone lookups per ambassador per day");
      await expect(input).toHaveAttribute("placeholder", "2000");
      await expect(page.getByText("Highest you can set: 10,000.")).toBeVisible();
      await save.click();
      await expect(page.getByText("Nothing changed yet. Edit a field first.")).toBeVisible();
      await input.fill("10001");
      await save.click();
      await expect(
        page.getByText("Enter a whole number from 1 to 10,000, or leave it empty."),
      ).toBeVisible();
      expect(await storedLimits()).toEqual(originalLimits);
      await input.fill("5000");
      await save.click();
      await expect(page.getByText("Limits saved.")).toBeVisible();
      // The database merged the patch: the seed's other limits are untouched.
      expect(await storedLimits()).toEqual({ ...originalLimits, host_lookup: 5000 });
      const { data: logged } = await admin
        .from("audit_log")
        .select("metadata")
        .eq("action", "settings.rate_limits")
        .eq("actor_id", adminId!)
        .order("created_at", { ascending: false })
        .limit(1);
      expect(logged?.[0]?.metadata).toMatchObject({ patch: { host_lookup: 5000 } });

      // An emptied field removes that override (and only that one).
      await input.fill("");
      await save.click();
      await expect(page.getByText("Limits saved.").first()).toBeVisible();
      await expect.poll(storedLimits).toEqual(originalLimits);
    } finally {
      await admin.from("app_settings").update({ rate_limits: originalLimits }).eq("id", true);
      await admin.from("cities").delete().eq("id", city.id);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Ambassador tools
// ---------------------------------------------------------------------------------------------
test.describe("ambassador tools", () => {
  test("creates a plan on behalf of a verified host", async ({ page }) => {
    const ambassador = await createPerson("Amna", "ambassador");
    const host = await seededHost(4);
    const { city, category } = await liveCityAndCategory();
    const title = unique("Host plan by ambassador");
    let planId: string | null = null;
    try {
      await signInFreshWithApi(page.context(), ambassador);
      await page.goto("/admin/ambassador");
      const search = page.getByRole("searchbox", { name: /Find a verified host/ });
      await hydrated(search);
      await search.fill(host.firstName);
      await page.getByRole("button", { name: "Find host" }).click();
      const result = page
        .getByTestId("host-results")
        .getByRole("button", { name: /Phone ending 0004/ });
      await result.click();
      await expect(page.getByTestId("selected-host")).toContainText(host.firstName);
      // The audience follows the host (a woman): men-only is not offered.
      await expect(page.locator('input[name="audience"][value="men_only"]')).toBeDisabled();

      await page.locator('select[name="categoryId"]').selectOption(category.id);
      await page.locator('select[name="cityId"]').selectOption(city.id);
      await page.locator('input[name="title"]').fill(title);
      await page.locator('input[name="startsAt"]').fill(karachiWall(9, 17, 30));
      await page.locator('input[name="areaName"]').fill("F-7 Markaz");
      await page.locator('textarea[name="meetingPoint"]').fill("Outside the main gate");

      // Nothing chosen for "who can join": the rules say so, in the form.
      await page.getByRole("button", { name: "Publish plan" }).click();
      await expect(page.getByText("Choose who can join.")).toBeVisible();
      await page
        .locator("label")
        .filter({ has: page.locator('input[name="audience"][value="family"]') })
        .click();
      await page.getByRole("button", { name: "Publish plan" }).click();

      const success = page.getByTestId("create-success");
      await expect(success).toContainText(`Plan published for ${host.firstName}`);
      const href = await success
        .getByRole("link", { name: "Open the plan page" })
        .getAttribute("href");
      planId = href!.split("/").pop()!;

      const { data: plan } = await adminClient()
        .from("plans")
        .select("host_id, status, title, audience")
        .eq("id", planId)
        .single();
      expect(plan).toMatchObject({
        host_id: host.id,
        status: "published",
        title,
        audience: "family",
      });
      const audit = await auditRows("plan.create_on_behalf", planId);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actor_id: ambassador.id });
      // The host is told that a plan was posted in their name.
      const { data: told } = await adminClient()
        .from("notifications")
        .select("payload")
        .eq("user_id", host.id)
        .eq("type", "plan_created_on_behalf");
      const toldAbout = (told ?? []).filter(
        (n) => (n.payload as { plan_id?: string } | null)?.plan_id === planId,
      );
      expect(toldAbout).toHaveLength(1);
      expect(toldAbout[0]?.payload).toMatchObject({ plan_title: title });
      const { data: secret } = await adminClient()
        .from("plan_private")
        .select("meeting_point_text")
        .eq("plan_id", planId)
        .single();
      expect(secret?.meeting_point_text).toBe("Outside the main gate");
    } finally {
      if (planId) await adminClient().from("plans").delete().eq("id", planId);
      await adminClient()
        .from("notifications")
        .delete()
        .eq("user_id", host.id)
        .eq("type", "plan_created_on_behalf");
      await removePeople(ambassador);
    }
  });

  test("a host who hides from men is a private profile to a man (found by phone, family plans only) and a named host to a woman", async ({
    page,
  }) => {
    const man = await createPerson("Amna", "ambassador");
    const woman = await createPerson("Aliya", "ambassador");
    const host = await createPerson("Hidaya");
    const admin = adminClient();
    const { city, category } = await liveCityAndCategory();
    const tag = unique("Hidden bulk");
    const digits = host.phone.replace(/\D/g, "");
    const last4 = digits.slice(-4);
    const plansOf = async () =>
      (await admin.from("plans").select("title").like("title", `${tag}%`)).data ?? [];
    try {
      await admin.from("profiles").update({ gender: "female" }).eq("id", woman.id);
      const { error } = await admin
        .from("profiles")
        .update({ gender: "female", hide_from_men: true, is_verified_host: true })
        .eq("id", host.id);
      if (error) throw error;

      // A man: never found by name, found by phone as a private profile, family plans only.
      await signInFreshWithApi(page.context(), man);
      await page.goto("/admin/ambassador");
      const search = page.getByRole("searchbox", { name: /Find a verified host/ });
      await hydrated(search);
      await search.fill("Hidaya");
      await page.getByRole("button", { name: "Find host" }).click();
      await expect(page.getByText("No verified host found.")).toBeVisible();
      await search.fill(host.national);
      await page.getByRole("button", { name: "Find host" }).click();
      const result = page.getByTestId("host-results").getByRole("button");
      await expect(result).toContainText("Private profile");
      await expect(result).toContainText(`Phone ending ${last4}`);
      await result.click();
      const selected = page.getByTestId("selected-host");
      await expect(selected).toContainText("Private profile");
      await expect(selected).toContainText("Only family plans can be created for them here.");
      await expect(page.locator('input[name="audience"][value="women_only"]')).toBeDisabled();
      await expect(page.locator('input[name="audience"][value="men_only"]')).toBeDisabled();
      await expect(page.locator('input[name="audience"][value="family"]')).toBeEnabled();
      // Nothing on the page says who she is.
      const html = await page.content();
      expect(html).not.toContain("Hidaya");

      // Bulk: the preview says "Private profile" and the last 4 digits; a women-only row is turned back.
      await page.goto("/admin/ambassador/bulk");
      const paste = page.getByLabel("CSV text");
      await hydrated(paste);
      const start = weekendSlot();
      const header = "host,city,category,title,starts_at,area,meeting_point,capacity,audience";
      await paste.fill(
        [
          header,
          `${host.phone},${city.slug},${category.slug},${tag} family,${start},Gulberg,Gate 1,8,family`,
          `${host.phone},${city.slug},${category.slug},${tag} women,${start},Gulberg,Gate 2,8,women_only`,
        ].join("\n"),
      );
      await page.getByRole("button", { name: "Check file" }).click();
      await expect(page.getByTestId("bulk-summary")).toHaveText(
        "1 row is ready, 1 row has problems.",
      );
      const list = page.getByTestId("bulk-rows");
      await expect(list.locator('[data-row="2"]')).toContainText(
        `Private profile, phone ending ${last4}`,
      );
      await expect(list.locator('[data-row="3"]')).toContainText(
        "This host can't host a plan for that group.",
      );
      expect(await page.content()).not.toContain("Hidaya");
      expect(await plansOf()).toHaveLength(0);
      await page.getByRole("button", { name: "Create 1 plan" }).click();
      await expect(page.getByTestId("bulk-summary")).toHaveText("1 plan created.");
      expect(await plansOf()).toEqual([{ title: `${tag} family` }]);

      // A woman sees her name and can find her by it.
      await page.context().clearCookies();
      await signInFreshWithApi(page.context(), woman);
      await page.goto("/admin/ambassador");
      const search2 = page.getByRole("searchbox", { name: /Find a verified host/ });
      await hydrated(search2);
      await search2.fill("Hidaya");
      await page.getByRole("button", { name: "Find host" }).click();
      await expect(page.getByTestId("host-results")).toContainText("Hidaya T.");
    } finally {
      await deletePlansByTitle(tag);
      await removePeople(man, woman, host);
    }
  });

  test("bulk CSV: a dry run lists the bad rows, creates only the good ones, and is safe to repeat", async ({
    page,
  }) => {
    const ambassador = await createPerson("Amna", "ambassador");
    const hostF = await seededHost(4);
    const hostM = await seededHost(5);
    const { city, category } = await liveCityAndCategory();
    const tag = unique("Bulk");
    const start = weekendSlot();
    const header = "host,city,category,title,starts_at,area,meeting_point,capacity,audience";
    const rows = [
      `${hostF.phone},${city.slug},${category.slug},${tag} good one,${start},Gulberg,Gate 1,8,family`,
      `${hostM.phone},${city.slug},${category.slug},${tag} good two,${start},DHA,Gate 2,10,family`,
      `+923999999999,${city.slug},${category.slug},${tag} unknown host,${start},Gulberg,Gate 3,8,family`,
      `${hostF.phone},atlantis,${category.slug},${tag} unknown city,${start},Gulberg,Gate 4,8,family`,
      `${hostF.phone},${city.slug},${category.slug},${tag} in the past,2020-01-01 10:00,Gulberg,Gate 5,8,family`,
      `${hostM.phone},${city.slug},${category.slug},${tag} one spot,${start},Gulberg,Gate 6,1,family`,
    ];
    const csv = [header, ...rows].join("\n");
    const titlesInDb = async () =>
      (
        await adminClient()
          .from("plans")
          .select("title, status")
          .like("title", `${tag}%`)
          .order("title")
      ).data ?? [];
    try {
      await signInFreshWithApi(page.context(), ambassador);
      await page.goto("/admin/ambassador/bulk");
      const paste = page.getByLabel("CSV text");
      await hydrated(paste);
      await paste.fill(csv);
      await page.getByRole("button", { name: "Check file" }).click();

      const summary = page.getByTestId("bulk-summary");
      await expect(summary).toHaveText("2 rows are ready, 4 rows have problems.");
      const list = page.getByTestId("bulk-rows");
      await expect(list.locator('[data-ok="true"]')).toHaveCount(2);
      await expect(list.locator('[data-row="4"]')).toContainText(
        "No verified, active host has that number or address.",
      );
      await expect(list.locator('[data-row="5"]')).toContainText("That city isn't live");
      await expect(list.locator('[data-row="6"]')).toContainText("Choose a time in the future.");
      await expect(list.locator('[data-row="7"]')).toContainText("Offer at least 2 spots.");
      // A dry run creates nothing.
      expect(await titlesInDb()).toHaveLength(0);

      // The rows with problems come back as a CSV to fix and upload again.
      const downloadPromise = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download rows with problems" }).click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe("mahol-plans-problems.csv");
      const text = await readFile((await download.path())!, "utf8");
      expect(text).toContain("problems");
      expect(text).toContain(`${tag} unknown host`);
      expect(text).toContain(`${tag} in the past`);
      expect(text).not.toContain(`${tag} good one`);

      // Create: the two good rows only.
      await page.getByRole("button", { name: "Create 2 plans" }).click();
      await expect(summary).toHaveText("2 plans created.");
      expect(await titlesInDb()).toEqual([
        { title: `${tag} good one`, status: "published" },
        { title: `${tag} good two`, status: "published" },
      ]);
      await expect(list.locator('[data-row="2"]')).toContainText("Created");
      await expect(list.locator('[data-row="4"]')).toContainText("Needs a fix");

      // Sending the same file again creates nothing new.
      await page.getByRole("button", { name: "Start over" }).click();
      await paste.fill(csv);
      await page.getByRole("button", { name: "Check file" }).click();
      await page.getByRole("button", { name: "Create 2 plans" }).click();
      await expect(summary).toHaveText("No plans were created.");
      await expect(list.locator('[data-row="2"]')).toContainText("Not created");
      await expect(list.locator('[data-row="2"]')).toContainText(
        "A plan with the same host, title and start time already exists.",
      );
      expect(await titlesInDb()).toHaveLength(2);

      // Seed weekend: the two plans count towards their city and category.
      await page.goto("/admin/ambassador/weekend");
      await expect(page.getByTestId("weekend-window")).toContainText("Weekend of");
      const cell = page
        .locator(`[data-testid="weekend-city"][data-city="${city.slug}"]`)
        .locator(`[data-testid="weekend-cell"][data-category="${category.slug}"]`);
      await expect(cell).toBeVisible();
      expect(Number(await cell.getAttribute("data-count"))).toBeGreaterThanOrEqual(2);
      await expect(cell).toContainText("Target: 15 to 20 plans");
    } finally {
      await deletePlansByTitle(tag);
      await removePeople(ambassador);
    }
  });

  test("bulk CSV: a file of 60 rows is created in chunks of 25 and every row is accounted for", async ({
    page,
  }) => {
    const ambassador = await createPerson("Amna", "ambassador");
    const host = await seededHost(4);
    const { city, category } = await liveCityAndCategory();
    const tag = unique("Chunk");
    const start = weekendSlot();
    const header = "host,city,category,title,starts_at,area,meeting_point,capacity,audience";
    const rows = Array.from(
      { length: 60 },
      (_, i) =>
        `${host.phone},${city.slug},${category.slug},${tag} ${String(i + 1).padStart(2, "0")},${start},Gulberg,Gate 1,8,family`,
    );
    const created = async () =>
      (
        await adminClient()
          .from("plans")
          .select("id", { count: "exact", head: true })
          .like("title", `${tag}%`)
      ).count;
    const calls: string[] = [];
    try {
      await signInFreshWithApi(page.context(), ambassador);
      await page.goto("/admin/ambassador/bulk");
      // 60 rows are created as 25 + 25 + 10: one server call per chunk.
      page.on("request", (request) => {
        // A server action call is a POST that carries the Next-Action header.
        if (request.method() === "POST" && request.headers()["next-action"] !== undefined) {
          calls.push(request.url());
        }
      });
      const paste = page.getByLabel("CSV text");
      await hydrated(paste);
      await paste.fill([header, ...rows].join("\n"));
      await page.getByRole("button", { name: "Check file" }).click();
      await expect(page.getByTestId("bulk-summary")).toHaveText(
        "60 rows are ready, none has problems.",
      );
      expect(await created()).toBe(0);
      calls.length = 0;
      await page.getByRole("button", { name: "Create 60 plans" }).click();
      await expect(page.getByTestId("bulk-summary")).toHaveText("60 plans created.");
      expect(calls).toHaveLength(3);
      expect(await created()).toBe(60);
      await expect(page.getByTestId("bulk-rows").locator('[data-row="61"]')).toContainText(
        "Created",
      );
    } finally {
      await deletePlansByTitle(tag);
      await adminClient()
        .from("notifications")
        .delete()
        .eq("user_id", host.id)
        .eq("type", "plan_created_on_behalf");
      await removePeople(ambassador);
    }
  });

  test("a CSV with the wrong columns is explained, not guessed at", async ({ page }) => {
    const ambassador = await createPerson("Amna", "ambassador");
    try {
      await signInFreshWithApi(page.context(), ambassador);
      await page.goto("/admin/ambassador/bulk");
      const paste = page.getByLabel("CSV text");
      await hydrated(paste);
      await paste.fill("title,city\nHello,lahore");
      await page.getByRole("button", { name: "Check file" }).click();
      await expect(page.getByTestId("bulk-parse-error")).toContainText(
        "The header is missing these columns:",
      );
      await expect(page.getByRole("button", { name: /Create \d+ plans?/ })).toHaveCount(0);
    } finally {
      await removePeople(ambassador);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Language, direction and bundles
// ---------------------------------------------------------------------------------------------
test("the console follows the language: Urdu is right to left", async ({ page }) => {
  const moderator = await createPerson("Mona", "moderator");
  try {
    await signInFreshWithApi(page.context(), moderator);
    const base = test.info().project.use.baseURL!;
    await page.context().addCookies([{ name: "NEXT_LOCALE", value: "ur", url: base }]);
    await page.goto("/admin/reports");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("html")).toHaveAttribute("lang", "ur");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("رپورٹیں");
    await expect(page.getByRole("navigation", { name: "ایڈمن کے حصے" })).toBeVisible();
  } finally {
    await removePeople(moderator);
  }
});

/** The text of every script a set of pages loads from /_next/static. */
async function scriptsOf(page: Page, paths: string[]): Promise<string[]> {
  const urls = new Set<string>();
  page.on("response", (response) => {
    const url = response.url();
    if (url.includes("/_next/static/") && url.endsWith(".js")) urls.add(url);
  });
  for (const path of paths) {
    await page.goto(path);
    await page.waitForLoadState("load");
  }
  return Promise.all([...urls].map(async (url) => (await page.request.get(url)).text()));
}

const ADMIN_MARKERS = [
  "moderateReportAction",
  "decideVerificationAction",
  "createBulkPlansAction",
  "saveRateLimitsAction",
  "toggleLiveAction",
  "mahol-plans-template",
];

test("admin JavaScript is not in the consumer routes", async ({ page }) => {
  await signInWithApi(page.context(), 1);
  const scripts = await scriptsOf(page, ["/discover", "/create", "/plans", "/profile"]);
  expect(scripts.length).toBeGreaterThan(0);
  for (const marker of ADMIN_MARKERS) {
    expect(
      scripts.some((code) => code.includes(marker)),
      `consumer scripts must not contain ${marker}`,
    ).toBe(false);
  }
});

test("admin pages do ship the admin code (guards the check above)", async ({ page }) => {
  const admin = await createPerson("Adnan", "admin");
  try {
    await signInFreshWithApi(page.context(), admin);
    const scripts = await scriptsOf(page, [
      "/admin/reports",
      "/admin/ambassador/bulk",
      "/admin/settings",
      "/admin/verifications",
    ]);
    for (const marker of [
      "moderateReportAction",
      "createBulkPlansAction",
      "saveRateLimitsAction",
    ]) {
      expect(
        scripts.some((code) => code.includes(marker)),
        marker,
      ).toBe(true);
    }
  } finally {
    await removePeople(admin);
  }
});
