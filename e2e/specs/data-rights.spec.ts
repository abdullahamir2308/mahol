import { createClient } from "@supabase/supabase-js";
import { expect, test, type Browser, type BrowserContext } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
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
 * W2.8 S18 data rights, through the real UI against the local stack: "Download my data" returns the
 * person's own JSON, "Delete account" needs the typed word, then removes the auth user (service role,
 * after delete_my_account with their own session) and signs the device out; the host's chat then shows
 * that person's message as "Message deleted". Fresh accounts only.
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);
test.describe.configure({ mode: "serial" });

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
    p_last_initial: "D",
    p_gender: gender,
    p_is_adult: true,
    p_city_id: city.id,
    p_interest_ids: (interests.data ?? []).map((row) => row.id as string),
    p_locale: "en",
  });
  if (onboarded.error) throw onboarded.error;
  return { client, userId: user.id, user };
}

async function contextFor(browser: Browser, who: Person): Promise<BrowserContext> {
  const context = await browser.newContext({ ...test.info().project.use, acceptDownloads: true });
  await signInFreshWithApi(context, who.user);
  return context;
}

test.beforeAll(async () => {
  admin = await signIn("admin");
  city = await createCity(admin);
  categoryId = (await liveCategories(admin.client))[0]!.id;
});

test.afterAll(async () => {
  if (admin) await cleanup(admin, planIds);
  for (const user of freshUsers) {
    // The deleted person's auth user is already gone.
    const { data } = await adminClient().auth.admin.getUserById(user.id);
    if (data.user) await deleteFreshUser(user);
  }
  if (admin) await removeCity(admin, city?.id);
});

test("download my data, then delete the account: typed confirmation, signed out, chat shows 'Message deleted'", async ({
  browser,
}) => {
  const host = await person("female", "Durdana");
  const leaver = await person("female", "Laila");
  const planId = await createPlan({
    host,
    cityId: city.id,
    categoryId,
    title: unique("E2E Data rights plan"),
    startsAt: daysFromNow(3, 2),
    joinMode: "open",
  });
  planIds.push(planId);
  await joinAs(leaver, planId);
  const secret = unique("my private words");
  const sent = await adminClient()
    .from("messages")
    .insert({ plan_id: planId, sender_id: leaver.userId, kind: "user", body: secret });
  if (sent.error) throw sent.error;

  const context = await contextFor(browser, leaver);
  const page = await context.newPage();
  await page.goto("/settings/safety");
  await expect(page.getByRole("heading", { name: "Your data and account" })).toBeVisible();

  // Download my data: the person's own JSON (profile with phone, the message they wrote).
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("download-my-data").click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^mahol-data-\d{4}-\d{2}-\d{2}\.json$/);
  const doc = JSON.parse(await readFile((await download.path())!, "utf8"));
  expect(doc.profile.id).toBe(leaver.userId);
  expect(doc.profile.phone).toContain(leaver.user.national.slice(-7));
  expect(doc.messages.map((m: { body: string }) => m.body)).toContain(secret);

  // Delete account: the confirm button waits for the typed word.
  await page.getByTestId("delete-account").click();
  const dialog = page.getByRole("dialog", { name: "Delete your account?" });
  const confirm = dialog.getByTestId("confirm-delete-account");
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Type delete to confirm").fill("delet");
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel("Type delete to confirm").fill("DELETE");
  await confirm.click();
  await expect(page).toHaveURL(/\/auth\/account-deleted$/);
  await expect(page.getByTestId("account-deleted")).toContainText("Your account is deleted");

  // The auth user is gone, and this browser is signed out.
  const { data: gone } = await adminClient().auth.admin.getUserById(leaver.userId);
  expect(gone.user).toBeNull();
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/sign-in/);
  await context.close();

  // The host still has the chat; the message is anonymised and never shows its text.
  const hostContext = await contextFor(browser, host);
  const hostPage = await hostContext.newPage();
  await hostPage.goto(`/p/${planId}/chat`);
  await expect(hostPage.getByTestId("message-deleted")).toHaveText("Message deleted");
  await expect(hostPage.getByText(secret)).toHaveCount(0);
  await expect(hostPage.getByText("[deleted]")).toHaveCount(0);
  await hostContext.close();
});
