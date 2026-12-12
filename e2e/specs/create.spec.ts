import { expect, test } from "@playwright/test";
import { signInWithApi } from "../fixtures/auth";
import { adminClient } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import { signIn, SKIP_REASON, SUPABASE_ENABLED } from "./_w15/supabase";
import {
  chooseAudience,
  deletePlansTitled,
  fillPlanToReview,
  fillSpots,
  fillWhat,
  fillWhen,
  karachiWall,
  next,
  openCreate,
  planIdFromShareSheet,
  stepHeading,
  unique,
} from "./create.support";

/**
 * S6 create and edit (W1.6): per-step validation, audience rules, drafts, publishing and the audience
 * lock. Real UI, real users, local Supabase. Women-only and men-only rules are checked in the UI and
 * (where the UI cannot be asked) straight against the database, which is the source of truth.
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);
test.describe.configure({ mode: "serial" });

const titles: string[] = [];
const title = (prefix: string) => {
  const t = unique(prefix);
  titles.push(t);
  return t;
};

test.afterAll(async () => {
  await deletePlansTitled(...titles);
});

const base = {
  city: "Islamabad",
  area: "F-7 Markaz",
  meetingPoint: "E2E gate 4, next to the tea stall",
  capacity: 6,
  costTotal: 1200,
};

test.describe("steps validate before moving on", () => {
  test("empty steps show errors in the host's language and focus the first problem", async ({
    page,
    context,
  }) => {
    await signInWithApi(context, 4);
    await openCreate(page);

    // Step 1: nothing chosen yet.
    await stepHeading(page, "what");
    await next(page).click();
    await expect(page.getByText("Choose what kind of plan this is.")).toBeVisible();
    await expect(page.getByText("Give your plan a title.")).toBeVisible();
    await expect(page.locator("#plan-categoryId")).toBeFocused();
    await stepHeading(page, "what"); // did not move on

    await fillWhat(page, { category: "Sports", title: "Hi" });
    await next(page).click();
    await expect(page.getByText("Use at least 3 characters.")).toBeVisible();
    await page.locator("#plan-title").fill("Sunday cricket");
    await next(page).click();

    // Step 2: time and place. A past time is refused, then fixed.
    await stepHeading(page, "when");
    await next(page).click();
    await expect(page.getByText("Choose when it starts.")).toBeVisible();
    await expect(page.getByText("Add the area, for example F-7 Markaz.")).toBeVisible();
    await expect(
      page.getByText("Add the exact meeting point. Only people you approve can see it."),
    ).toBeVisible();
    await page.locator("#plan-startsAt").fill(karachiWall(-2, 18));
    await page.locator("#plan-areaName").fill("F-7 Markaz");
    await page.locator("#plan-meetingPoint").fill("Gate 4");
    await next(page).click();
    await expect(page.getByText("Choose a time in the future.")).toBeVisible();
    await page.locator("#plan-startsAt").fill(karachiWall(5, 18));
    await next(page).click();

    // Step 3: spots. 2 to 50, whole numbers.
    await stepHeading(page, "spots");
    await page.locator("#plan-capacity").fill("1");
    await next(page).click();
    await expect(page.getByText("Offer at least 2 spots.")).toBeVisible();
    await page.locator("#plan-capacity").fill("51");
    await next(page).click();
    await expect(page.getByText("Offer at most 50 spots.")).toBeVisible();
    await fillSpots(page, { capacity: 4 });
    await next(page).click();

    // Step 4: nothing is preselected, because the choice is final once published.
    await stepHeading(page, "audience");
    await expect(page.locator('input[name="audience"]:checked')).toHaveCount(0);
    await next(page).click();
    await expect(page.getByText("Choose who can join.")).toBeVisible();

    // Back keeps what was typed.
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await stepHeading(page, "spots");
    await expect(page.locator("#plan-capacity")).toHaveValue("4");
  });
});

test.describe("who can host which audience", () => {
  test("a man cannot pick women-only, and Women's circles are for women", async ({
    page,
    context,
  }) => {
    await signInWithApi(context, 5);
    await openCreate(page);
    await fillWhat(page, { category: "Sports", title: title("E2E Audience male") });
    await next(page).click();
    await fillWhen(page, { ...base, startsAt: karachiWall(5, 17) });
    await next(page).click();
    await fillSpots(page, { capacity: 4 });
    await next(page).click();

    await stepHeading(page, "audience");
    await expect(page.locator('input[name="audience"][value="women_only"]')).toBeDisabled();
    await expect(page.getByText("Only women can host women-only plans.")).toBeVisible();
    await expect(page.locator('input[name="audience"][value="men_only"]')).toBeEnabled();
    await expect(page.locator('input[name="audience"][value="family"]')).toBeEnabled();

    // Women's circles: a man is told on the first step.
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await stepHeading(page, "what");
    await page.locator("#plan-categoryId").getByRole("button", { name: "Women's circles" }).click();
    await next(page).click();
    await expect(page.getByText("Women's circles are hosted by women.")).toBeVisible();
    await stepHeading(page, "what");
  });

  test("a woman cannot pick men-only; Women's circles force women-only and publish that way", async ({
    page,
    context,
  }) => {
    const circle = title("E2E Circle");
    await signInWithApi(context, 4);
    await openCreate(page);
    await fillWhat(page, { category: "Women's circles", title: circle });
    await next(page).click();
    await fillWhen(page, { ...base, startsAt: karachiWall(6, 17) });
    await next(page).click();
    await fillSpots(page, { capacity: 5, joinMode: "Open" });
    await next(page).click();

    await stepHeading(page, "audience");
    await expect(page.locator('input[name="audience"][value="men_only"]')).toBeDisabled();
    await expect(page.locator('input[name="audience"][value="family"]')).toBeDisabled();
    await expect(page.getByText("Women's circles are always women only.").first()).toBeVisible();
    await expect(page.locator('input[name="audience"][value="women_only"]')).toBeEnabled();
    await chooseAudience(page, "women_only");
    await next(page).click();

    await stepHeading(page, "review");
    await page.getByRole("button", { name: "Publish plan", exact: true }).click();
    const planId = await planIdFromShareSheet(page);

    const { data } = await adminClient()
      .from("plans")
      .select("audience, status, join_mode, host_id")
      .eq("id", planId)
      .single();
    expect(data).toMatchObject({ audience: "women_only", status: "published", join_mode: "open" });
  });

  test("the database refuses what the form would never send (it is the source of truth)", async () => {
    const maleHost = await signIn("maleHost");
    const femaleHost = await signIn("femaleHost");
    const admin = adminClient();
    const { data: city } = await admin.from("cities").select("id").eq("slug", "islamabad").single();
    const { data: sports } = await admin
      .from("categories")
      .select("id")
      .eq("slug", "sports")
      .single();
    const { data: circles } = await admin
      .from("categories")
      .select("id")
      .eq("slug", "womens-circles")
      .single();
    const row = (host: typeof maleHost, over: Record<string, unknown>) => ({
      host_id: host.userId,
      city_id: city!.id,
      category_id: sports!.id,
      title: title("E2E DB rule"),
      starts_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      area_name: "F-7 Markaz",
      capacity: 4,
      cost_per_person_pkr: 0,
      join_mode: "open",
      status: "draft",
      ...over,
    });

    const menWomenOnly = await maleHost.client
      .from("plans")
      .insert(row(maleHost, { audience: "women_only" }));
    expect(menWomenOnly.error).not.toBeNull();
    const womenMenOnly = await femaleHost.client
      .from("plans")
      .insert(row(femaleHost, { audience: "men_only" }));
    expect(womenMenOnly.error).not.toBeNull();
    const circleFamily = await femaleHost.client
      .from("plans")
      .insert(row(femaleHost, { audience: "family", category_id: circles!.id }));
    expect(circleFamily.error?.message).toContain("category_requires_women_only");
  });
});

test.describe("drafts, editing and the audience lock", () => {
  test("a draft is saved once, shows under My plans, and publishing it keeps one plan", async ({
    page,
    context,
  }) => {
    const draftTitle = title("E2E Draft");
    await signInWithApi(context, 4);
    await openCreate(page);
    await fillPlanToReview(page, {
      ...base,
      category: "Tech & startups",
      title: draftTitle,
      startsAt: karachiWall(8, 16),
      audience: "family",
    });

    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(page.getByText("Draft saved. Find it under My plans.")).toBeVisible();

    // The draft is listed under Hosting with a Draft badge, and has no public page yet.
    await page.goto("/plans");
    const card = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { name: draftTitle }) });
    await expect(card).toBeVisible();
    await expect(card.getByText("Draft", { exact: true })).toBeVisible();

    // Continue it: the form comes back filled in. Change the title, publish.
    await card.getByRole("link", { name: "Edit", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Edit your plan" })).toBeVisible();
    await hydrated(page.locator("form[data-step]"));
    await expect(page.locator("#plan-title")).toHaveValue(draftTitle);
    const published = title("E2E Published");
    await page.locator("#plan-title").fill(published);
    for (let i = 0; i < 4; i++) await next(page).click();
    await stepHeading(page, "review");
    await page.getByRole("button", { name: "Publish plan", exact: true }).click();
    const planId = await planIdFromShareSheet(page);

    // One plan, not two: the draft became the published plan.
    const { data } = await adminClient()
      .from("plans")
      .select("id, status, title")
      .in("title", [draftTitle, published]);
    expect(data).toEqual([{ id: planId, status: "published", title: published }]);

    // The share sheet leads to the plan page and back to My plans.
    const dialog = page.getByRole("dialog", { name: "Your plan is live" });
    await dialog.getByRole("link", { name: "Go to My plans" }).click();
    await expect(page).toHaveURL(/\/plans$/);
    await expect(page.getByRole("heading", { name: published })).toBeVisible();

    // Edit the live plan: the audience can no longer be changed, in the UI...
    await page.goto(`/plans/${planId}/edit`);
    await hydrated(page.locator("form[data-step]"));
    for (let i = 0; i < 3; i++) await next(page).click();
    await stepHeading(page, "audience");
    await expect(page.locator('input[name="audience"][value="family"]')).toBeChecked();
    await expect(page.locator('input[name="audience"][value="women_only"]')).toBeDisabled();
    await expect(page.locator('input[name="audience"][value="men_only"]')).toBeDisabled();
    await expect(
      page.getByText("This plan is already published, so this can't be changed.").first(),
    ).toBeVisible();

    // ...and in the database, whatever the UI does.
    const femaleHost = await signIn("femaleHost");
    const change = await femaleHost.client
      .from("plans")
      .update({ audience: "women_only" })
      .eq("id", planId);
    expect(change.error?.message).toContain("audience_locked");

    // Saving other changes to the live plan works and does not open the share sheet again.
    await next(page).click();
    await stepHeading(page, "review");
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/p/${planId}$`));
  });

  test("a draft can be deleted from My plans after a confirmation", async ({ page, context }) => {
    const draftTitle = title("E2E Delete me");
    await signInWithApi(context, 4);
    await openCreate(page);
    await fillPlanToReview(page, {
      ...base,
      category: "Gaming & esports",
      title: draftTitle,
      startsAt: karachiWall(9, 15),
      audience: "family",
    });
    await page.getByRole("button", { name: "Save draft", exact: true }).click();
    await expect(page.getByText("Draft saved. Find it under My plans.")).toBeVisible();

    await page.goto("/plans");
    const card = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { name: draftTitle }) });
    const remove = card.getByRole("button", { name: `Delete draft: ${draftTitle}` });
    await hydrated(remove);
    await remove.click();
    const dialog = page.getByRole("dialog", { name: "Delete this draft?" });
    await dialog.getByRole("button", { name: "Keep it" }).click();
    await expect(card).toBeVisible();

    await remove.click();
    await page
      .getByRole("dialog", { name: "Delete this draft?" })
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(page.getByText("Draft deleted.")).toBeVisible();
    await expect(card).toHaveCount(0);
    const { data } = await adminClient().from("plans").select("id").eq("title", draftTitle);
    expect(data).toEqual([]);
  });

  test("somebody else's plan cannot be edited or managed", async ({ page, context }) => {
    const mine = title("E2E Not yours");
    const host = await signIn("femaleHost");
    const admin = adminClient();
    const { data: city } = await admin.from("cities").select("id").eq("slug", "islamabad").single();
    const { data: sports } = await admin
      .from("categories")
      .select("id")
      .eq("slug", "sports")
      .single();
    const { data: plan, error } = await host.client
      .from("plans")
      .insert({
        host_id: host.userId,
        city_id: city!.id,
        category_id: sports!.id,
        title: mine,
        starts_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        area_name: "F-7 Markaz",
        capacity: 4,
        audience: "family",
        join_mode: "open",
        status: "published",
      })
      .select("id")
      .single();
    expect(error).toBeNull();

    await signInWithApi(context, 1);
    for (const path of [`/plans/${plan!.id}/edit`, `/plans/${plan!.id}/requests`]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "This plan isn't available" })).toBeVisible();
      await expect(page.getByText(mine)).toHaveCount(0);
    }
  });
});
