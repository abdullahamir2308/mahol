import { expect, test } from "@playwright/test";
import {
  completeOnboardingViaUi,
  createFreshUser,
  deleteFreshUser,
  findUserIdByPhone,
  signInFreshWithApi,
  signInWithApi,
  type FreshUser,
} from "../fixtures/auth";
import { adminClient } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import { SKIP_REASON, SUPABASE_ENABLED } from "./_w15/supabase";

/**
 * S9 profile (W1.6): editing your own, the locked gender, and other people's profiles at /u/<id>,
 * which follow each person's privacy setting for the viewer.
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);

const NOT_AVAILABLE = "This profile isn't available";

test.describe("your own profile", () => {
  let user: FreshUser | undefined;

  test.afterEach(async () => {
    await deleteFreshUser(user);
    user = undefined;
  });

  test("edit the basics and a bio; gender is shown locked; the language follows", async ({
    page,
    context,
  }) => {
    user = await createFreshUser();
    await signInFreshWithApi(context, user);
    await page.goto("/discover");
    await page.waitForURL((url) => url.pathname === "/onboarding");
    await completeOnboardingViaUi(page, { firstName: "Sana", lastInitial: "K", gender: "female" });
    await page.waitForURL((url) => url.pathname === "/discover", { timeout: 20_000 });

    await page.goto("/profile");
    await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
    await expect(page.getByTestId("profile-name")).toHaveText("Sana K.");
    await hydrated(page.locator("#profile-firstName"));

    // Gender is not an input: it is shown, with the reason it cannot change.
    const gender = page.getByTestId("gender-locked");
    await expect(gender).toContainText("Woman");
    await expect(gender).toContainText("Your gender is already set and cannot be changed.");
    await expect(page.locator('[name="gender"]')).toHaveCount(0);

    // Validation first: an empty name is refused with a message, nothing is saved.
    await page.locator("#profile-firstName").fill("");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Enter your first name.")).toBeVisible();

    await page.locator("#profile-firstName").fill("Sanam");
    await page.locator("#profile-lastInitial").fill("r");
    await page.locator("#profile-bio").fill("I like cricket and long walks.");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Profile saved.")).toBeVisible();
    await expect(page.getByTestId("profile-name")).toHaveText("Sanam R.");

    const { data } = await adminClient()
      .from("profiles")
      .select("first_name, last_initial, bio, gender, locale")
      .eq("id", user.id)
      .single();
    expect(data).toEqual({
      first_name: "Sanam",
      last_initial: "R",
      bio: "I like cricket and long walks.",
      gender: "female",
      locale: "en",
    });

    // Switch the language to Urdu: the page comes back right-to-left and the choice is remembered.
    await page.locator("#profile-locale").getByRole("button").nth(1).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("html")).toHaveAttribute("lang", "ur");
    const after = await adminClient().from("profiles").select("locale").eq("id", user.id).single();
    expect(after.data?.locale).toBe("ur");
  });
});

test.describe("other people's profiles", () => {
  let hiddenId: string; // user 8 has "hide from men" on
  let hostId: string; // user 5, a verified host

  test.beforeAll(async () => {
    const [hidden, host] = await Promise.all([
      findUserIdByPhone("+923000000008"),
      findUserIdByPhone("+923000000005"),
    ]);
    if (!hidden || !host) throw new Error("seed users 5 and 8 are missing; run `pnpm db:reset`");
    hiddenId = hidden;
    hostId = host;
  });

  test("a profile that hides from men says so neutrally to a man, and shows to a woman", async ({
    browser,
  }) => {
    const manContext = await browser.newContext({ ...test.info().project.use });
    const man = await manContext.newPage();
    await signInWithApi(manContext, 1);
    await man.goto(`/u/${hiddenId}`);
    await expect(man.getByRole("heading", { name: NOT_AVAILABLE })).toBeVisible();
    // Nothing about the person leaks: not the name, not the page title.
    await expect(man.getByText("Amna")).toHaveCount(0);
    await expect(man).toHaveTitle(/^Profile/);

    // Same page for an id that does not exist, or is not an id at all.
    await man.goto("/u/00000000-0000-4000-8000-00000000dead");
    await expect(man.getByRole("heading", { name: NOT_AVAILABLE })).toBeVisible();
    await man.goto("/u/not-an-id");
    await expect(man.getByRole("heading", { name: NOT_AVAILABLE })).toBeVisible();

    const womanContext = await browser.newContext({ ...test.info().project.use });
    const woman = await womanContext.newPage();
    await signInWithApi(womanContext, 2);
    await woman.goto(`/u/${hiddenId}`);
    await expect(woman.getByTestId("public-profile-name")).toHaveText("Amna I.");
    await expect(woman.getByRole("heading", { name: NOT_AVAILABLE })).toHaveCount(0);

    await manContext.close();
    await womanContext.close();
  });

  test("a verified host's profile shows the badge, and your own id goes to your profile", async ({
    page,
    context,
  }) => {
    await signInWithApi(context, 1);
    await page.goto(`/u/${hostId}`);
    await expect(page.getByTestId("public-profile-name")).toHaveText("Fahad F.");
    await expect(page.getByText("Verified", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Plans hosted by Fahad F." })).toBeVisible();

    const ownId = await findUserIdByPhone("+923000000001");
    await page.goto(`/u/${ownId}`);
    await expect(page).toHaveURL(/\/profile$/);
  });

  test("signed-out visitors are sent to sign in and come back", async ({ page }) => {
    await page.goto(`/u/${hostId}`);
    await expect(page).toHaveURL(new RegExp(`/sign-in\\?next=%2Fu%2F${hostId}`));
  });
});
