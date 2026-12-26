import { createClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import {
  openPhoneForm,
  createFreshUser,
  deleteFreshUser,
  signInFreshWithApi,
  type FreshUser,
} from "../fixtures/auth";
import { adminClient, localSupabase } from "../fixtures/supabase";
import {
  cleanup,
  removeCity,
  createCity,
  createPlan,
  daysFromNow,
  joinAs,
  liveCategories,
  signIn,
  SKIP_REASON,
  SUPABASE_ENABLED,
  unique,
  type Actor,
  type Session,
  type TestCity,
} from "./_w15/supabase";

/**
 * W2.5 Safety, privacy and verification, driven through the real UI against the local stack:
 *   hide from men (S14) · block hides content both ways · report creates a report row (flow 6) ·
 *   verification upload -> pending (S16) · family link opens logged out, then revoke/expiry (S15) ·
 *   a failed Turnstile check blocks the OTP request.
 * Every person is a fresh account, so nothing here disturbs the seeded users other specs share.
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);
test.describe.configure({ mode: "serial" });

// 1x1 PNG: decodable by createImageBitmap, so the real compression path runs.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

let admin: Session;
let city: TestCity;
let categoryId: string;
const planIds: string[] = [];
const freshUsers: FreshUser[] = [];

interface Person extends Actor {
  user: FreshUser;
}

async function person(gender: "female" | "male", firstName: string): Promise<Person> {
  const user = await createFreshUser();
  freshUsers.push(user);
  const { url, publishableKey } = localSupabase();
  const client = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const signedIn = await client.auth.signInWithPassword({
    phone: user.phone,
    password: user.password,
  });
  if (signedIn.error) throw signedIn.error;
  const interests = await adminClient().from("interests").select("id").limit(3);
  if (interests.error) throw interests.error;
  const onboarded = await client.rpc("complete_onboarding", {
    p_first_name: firstName,
    p_last_initial: "E",
    p_gender: gender,
    p_is_adult: true,
    p_city_id: city.id,
    p_interest_ids: (interests.data ?? []).map((row) => row.id as string),
    p_locale: "en",
  });
  if (onboarded.error) throw onboarded.error;
  return { client, userId: user.id, user };
}

async function plan(host: Actor, title: string, extra: { meetingPoint?: string } = {}) {
  const id = await createPlan({
    host,
    cityId: city.id,
    categoryId,
    title,
    startsAt: daysFromNow(3, 2),
    joinMode: "open",
    ...extra,
  });
  planIds.push(id);
  return id;
}

async function contextFor(browser: Browser, who: Person | null): Promise<BrowserContext> {
  const context = await browser.newContext({ ...test.info().project.use });
  if (who) await signInFreshWithApi(context, who.user);
  return context;
}

test.beforeAll(async () => {
  admin = await signIn("admin");
  city = await createCity(admin);
  categoryId = (await liveCategories(admin.client))[0]!.id;
});

test.afterAll(async () => {
  if (admin) await cleanup(admin, planIds);
  for (const user of freshUsers) await deleteFreshUser(user);
  if (admin) await removeCity(admin, city?.id);
});

test("hide from men: after she switches it on, a man can't see her profile or name", async ({
  browser,
}) => {
  const her = await person("female", "Zarmeena");
  const him = await person("male", "Bilawal");
  const planId = await plan(her, unique("E2E Hidden host plan"));
  await joinAs(him, planId); // he is now connected to her (her plan's member)

  const man = await (await contextFor(browser, him)).newPage();
  await man.goto(`/u/${her.userId}`);
  await expect(man.getByTestId("public-profile-name")).toHaveText("Zarmeena E.");

  // She turns it on in S14.
  const woman = await (await contextFor(browser, her)).newPage();
  await woman.goto("/settings/safety");
  const toggle = woman.getByRole("switch", { name: "Hide my profile from men" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(woman.getByText("Saved")).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  const row = await adminClient()
    .from("profiles")
    .select("hide_from_men")
    .eq("id", her.userId)
    .single();
  expect(row.data?.hide_from_men).toBe(true);

  // He no longer sees her profile, nor her name as the host of the plan he's in.
  await man.goto(`/u/${her.userId}`);
  await expect(man.getByRole("heading", { name: "This profile isn't available" })).toBeVisible();
  await man.goto(`/p/${planId}`);
  await expect(man.getByRole("heading", { level: 1 })).toBeVisible();
  expect(await man.content()).not.toContain("Zarmeena");

  // Men don't get the switch at all.
  await man.goto("/settings/safety");
  await expect(man.getByRole("heading", { level: 1, name: "Safety and privacy" })).toBeVisible();
  await expect(man.getByRole("switch")).toHaveCount(0);
});

test("block hides content both ways", async ({ browser }) => {
  const a = await person("female", "Ayesha");
  const b = await person("female", "Bushra");
  const planA = await plan(a, unique("E2E Plan of A"));
  const planB = await plan(b, unique("E2E Plan of B"));
  await joinAs(b, planA); // A (host) can now see B's profile

  const pageA = await (await contextFor(browser, a)).newPage();
  const pageB = await (await contextFor(browser, b)).newPage();
  await pageA.goto(`/p/${planB}`);
  await expect(pageA.getByRole("heading", { level: 1 })).toContainText("E2E Plan of B");

  // A blocks B from B's profile.
  await pageA.goto(`/u/${b.userId}`);
  await pageA.getByTestId("block-user").click();
  const dialog = pageA.getByRole("dialog", { name: "Block this person?" });
  await dialog.getByRole("button", { name: "Block" }).click();
  await pageA.getByTestId("block-done").click();
  await pageA.waitForURL("**/discover");

  // A can't see B's plan or profile; B can't see A's plan or profile. (Family plans keep their
  // logged-out link preview in <head>, as for any visitor; the page itself is "not available".)
  for (const [page, path] of [
    [pageA, `/p/${planB}`],
    [pageB, `/p/${planA}`],
    [pageA, `/u/${b.userId}`],
    [pageB, `/u/${a.userId}`],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).not.toContainText(
      /E2E Plan of|Ayesha|Bushra/,
    );
    await expect(page.locator("main")).not.toContainText(/E2E Plan of [AB]|Ayesha|Bushra/);
  }
  // B was removed from A's plan.
  const member = await adminClient()
    .from("plan_members")
    .select("status")
    .eq("plan_id", planA)
    .eq("user_id", b.userId)
    .single();
  expect(member.data?.status).toBe("removed");

  // A sees the block in S14 and can undo it.
  await pageA.goto("/settings/safety");
  await expect(pageA.getByTestId("blocked-list").getByRole("listitem")).toHaveCount(1);
  // list_my_blocks: the blocker sees who it is (first name + last initial).
  await expect(pageA.getByTestId("blocked-list")).toContainText("Bushra E.");
  await pageA.getByRole("button", { name: "Unblock" }).first().click();
  await pageA.getByRole("dialog").getByRole("button", { name: "Unblock" }).click();
  await expect(pageA.getByText("You haven't blocked anyone.")).toBeVisible();
});

test("report creates a report row", async ({ browser }) => {
  const host = await person("male", "Hamza");
  const reporter = await person("male", "Rehan");
  const planId = await plan(host, unique("E2E Reported plan"));

  const page = await (await contextFor(browser, reporter)).newPage();
  await page.goto(`/p/${planId}`);
  await page.getByTestId("report-plan").click();
  const sheet = page.getByRole("dialog", { name: "Report this plan" });
  await sheet.getByRole("button", { name: "Send report" }).click();
  await expect(sheet.getByRole("alert")).toHaveText("Choose a reason.");
  await sheet.getByLabel("Spam or a scam").check();
  await sheet.getByLabel(/Tell us more/).fill("E2E: selling followers in the plan");
  await sheet.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByTestId("report-done")).toContainText("within 24 hours");
  await expect(page.getByTestId("report-done")).toContainText("1122");

  const rows = await adminClient()
    .from("reports")
    .select("reason, details, status, target_type")
    .eq("reporter_id", reporter.userId)
    .eq("target_id", planId);
  expect(rows.error).toBeNull();
  expect(rows.data).toEqual([
    {
      reason: "spam",
      details: "E2E: selling followers in the plan",
      status: "open",
      target_type: "plan",
    },
  ]);

  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("report-done")).toHaveCount(0);

  // The host card menu reports and blocks people too.
  await page.getByRole("button", { name: "Safety options" }).click();
  await page.getByTestId("safety-menu-reportUser").click();
  const userSheet = page.getByRole("dialog", { name: "Report this person" });
  await userSheet.getByLabel("Fake profile").check();
  await userSheet.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByTestId("report-done")).toBeVisible();
  const userRows = await adminClient()
    .from("reports")
    .select("id")
    .eq("reporter_id", reporter.userId)
    .eq("target_type", "user")
    .eq("target_id", host.userId);
  expect(userRows.data).toHaveLength(1);
});

test("verification upload -> pending status", async ({ browser }) => {
  const host = await person("female", "Saima");
  const page = await (await contextFor(browser, host)).newPage();
  await page.goto("/verify");
  await expect(page.getByTestId("verify-status-none")).toBeVisible();
  for (const kind of ["front", "back", "selfie"]) {
    await page.getByTestId(`verify-${kind}`).setInputFiles({
      name: `${kind}.png`,
      mimeType: "image/png",
      buffer: PNG,
    });
    await expect(
      page
        .getByRole("img", { name: new RegExp(`^Preview: `) })
        .nth(["front", "back", "selfie"].indexOf(kind)),
    ).toBeVisible();
  }
  await page.getByRole("button", { name: "Send for review" }).click();
  await expect(page.getByTestId("verify-status-pending")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("We're checking your documents")).toBeVisible();

  const row = await adminClient()
    .from("host_verifications")
    .select("status, cnic_front_path, cnic_back_path, selfie_path")
    .eq("user_id", host.userId)
    .single();
  expect(row.data?.status).toBe("pending");
  for (const path of [row.data?.cnic_front_path, row.data?.cnic_back_path, row.data?.selfie_path]) {
    expect(path).toMatch(
      new RegExp(`^${host.userId}/[A-Za-z0-9_-]{22}-(front|back|selfie)\\.jpg$`),
    );
  }
  // The files are private: no public URL serves them.
  const { url } = localSupabase();
  const publicRes = await page.request.get(
    `${url}/storage/v1/object/public/host-verifications/${row.data!.selfie_path}`,
  );
  expect(publicRes.status()).toBeGreaterThanOrEqual(400);
  // Clean up the objects (the user row cascades; storage doesn't).
  await adminClient()
    .storage.from("host-verifications")
    .remove([row.data!.cnic_front_path!, row.data!.cnic_back_path!, row.data!.selfie_path!]);
});

test("family link opens logged out, then stops when revoked or expired", async ({ browser }) => {
  const host = await person("female", "Nimra");
  const title = unique("E2E Family plan");
  const planId = await plan(host, title, { meetingPoint: "E2E gate 7, Jinnah Park" });

  const hostPage = await (await contextFor(browser, host)).newPage();
  await hostPage.goto(`/p/${planId}`);
  await hostPage.getByTestId("family-share").click();
  await hostPage.getByTestId("family-create").click();
  const url = (await hostPage.getByTestId("family-link-url").textContent())!.trim();
  expect(url).toMatch(/\/share\/[A-Za-z0-9_-]{43}$/);
  const wa = await hostPage.getByTestId("family-whatsapp").getAttribute("href");
  expect(wa).toMatch(/^https:\/\/wa\.me\/\?text=/);
  expect(decodeURIComponent(wa!)).toContain(url);

  // Logged out: safe fields, the expiry, no index, no referrer, nothing private in the preview tags.
  const visitor = await (await contextFor(browser, null)).newPage();
  const response = await visitor.goto(new URL(url).pathname);
  expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
  expect(response?.headers()["x-robots-tag"]).toContain("noindex");
  const cacheControl = response?.headers()["cache-control"] ?? "";
  expect(cacheControl).toContain("private");
  expect(cacheControl).toContain("no-store");
  await expect(visitor.getByRole("heading", { level: 1, name: title })).toBeVisible();
  await expect(visitor.getByText("E2E gate 7, Jinnah Park")).toBeVisible();
  await expect(visitor.getByTestId("family-expiry")).toContainText("This link works until");
  await expect(visitor.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(visitor.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
  const head = await visitor.locator("head").innerHTML();
  expect(head).not.toContain(title);
  expect(head).not.toContain("Jinnah Park");

  // The host turns it off; the page becomes the calm "isn't available" state.
  await hostPage
    .getByTestId("family-links")
    .getByRole("button", { name: /Turn off/ })
    .first()
    .click();
  await expect(hostPage.getByText("No family links yet.")).toBeVisible();
  await visitor.reload();
  await expect(visitor.getByTestId("family-unavailable")).toBeVisible();
  expect(await visitor.content()).not.toContain(title);

  // A second link that has expired is unavailable too.
  const { data: created, error } = await host.client.rpc("create_family_link", {
    p_plan_id: planId,
  });
  expect(error).toBeNull();
  const link = (created as { id: string; token: string }[])[0]!;
  const expired = await adminClient()
    .from("family_share_links")
    .update({
      created_at: new Date(Date.now() - 7_200_000).toISOString(),
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    })
    .eq("id", link.id);
  expect(expired.error).toBeNull();
  await visitor.goto(`/share/${link.token}`);
  await expect(visitor.getByTestId("family-unavailable")).toBeVisible();

  // Garbage tokens look the same.
  await visitor.goto("/share/not-a-token");
  await expect(visitor.getByTestId("family-unavailable")).toBeVisible();
});

test.describe("Turnstile on OTP requests", () => {
  test("a failed check blocks the request and says why", async ({ page }) => {
    // A stand-in for Cloudflare's script whose challenge always fails.
    await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js*", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `window.turnstile = {
          render: function (el, opts) { setTimeout(function () { opts["error-callback"] && opts["error-callback"]("600010"); }, 50); return "w1"; },
          reset: function () {}, remove: function () {}
        };`,
      }),
    );
    const otpCalls: string[] = [];
    page.on("request", (req) => {
      if (new URL(req.url()).pathname === "/auth/otp") otpCalls.push(req.method());
    });
    await page.goto("/sign-in");
    await openPhoneForm(page);
    await page.locator('input[name="phone"]').fill("3000000001");
    await page.locator('#main form button[type="submit"]').click();
    await expect(page.locator('#main form [role="alert"]')).toContainText(
      "We couldn't confirm you're a person",
    );
    await expect(page.locator('input[name="code"]')).toHaveCount(0);
    expect(otpCalls).toEqual([]);
  });

  test("the server refuses a code request without a valid token", async ({ request, baseURL }) => {
    const missing = await request.post("/auth/otp", {
      data: { phone: "+923000000001", turnstileToken: "" },
      headers: { origin: baseURL! },
    });
    expect(missing.status()).toBe(400);
    expect(await missing.json()).toEqual({ ok: false, error: "captcha_failed" });

    const noField = await request.post("/auth/otp", {
      data: { phone: "+923000000001" },
      headers: { origin: baseURL! },
    });
    expect(noField.status()).toBe(400);

    const crossSite = await request.post("/auth/otp", {
      data: { phone: "+923000000001", turnstileToken: "x" },
      headers: { origin: "https://evil.example" },
    });
    expect(crossSite.status()).toBe(403);
  });
});
