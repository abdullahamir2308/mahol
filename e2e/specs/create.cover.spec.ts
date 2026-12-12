import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { adminClient } from "../fixtures/supabase";
import { loginInBrowser, signIn, SKIP_REASON, SUPABASE_ENABLED } from "./_w15/supabase";
import {
  chooseAudience,
  deletePlansTitled,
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
 * S6 "Cover and title" (design.md 2.7.6): the host picks a curated photo or uploads their own; the
 * choice is stored on the plan and shown on the live preview and the plan page. Uploads go from the
 * browser to the plan-covers bucket with the host's own session (storage RLS), as WebP variants.
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);
test.describe.configure({ mode: "serial" });

const here = dirname(fileURLToPath(import.meta.url));
/** Any real photo will do: a curated library JPEG from the app's public folder. */
const PHOTO = join(here, "../../apps/web/public/covers/travel-trips/1-og.jpg");

const titles: string[] = [];
test.afterAll(async () => {
  const admin = adminClient();
  const { data } = await admin.from("plans").select("id").in("title", titles);
  for (const { id } of data ?? []) {
    const { data: objects } = await admin.storage.from("plan-covers").list(id);
    if (objects?.length) {
      await admin.storage.from("plan-covers").remove(objects.map((o) => `${id}/${o.name}`));
    }
  }
  await deletePlansTitled(...titles);
});

async function toReview(page: Page) {
  await next(page).click();
  await stepHeading(page, "when");
  await fillWhen(page, {
    city: "Islamabad",
    startsAt: karachiWall(5, 17),
    area: "F-9 Park",
    meetingPoint: "E2E cover gate",
  });
  await next(page).click();
  await stepHeading(page, "spots");
  await fillSpots(page, { capacity: 5 });
  await next(page).click();
  await stepHeading(page, "audience");
  await chooseAudience(page, "family");
  await next(page).click();
  await stepHeading(page, "review");
}

test("a curated photo is stored as the plan's cover and shown on the preview and plan page", async ({
  page,
  context,
  baseURL,
}) => {
  await loginInBrowser(context, await signIn("maleHost"), baseURL!);
  const title = unique("E2E Cover preset");
  titles.push(title);

  await openCreate(page);
  await stepHeading(page, "what");
  await fillWhat(page, { category: "Sports", title });
  const photos = page.getByRole("radiogroup", { name: "Photos" });
  // "Choose for me" is selected until the host picks a photo.
  await expect(photos.getByRole("radio", { name: /^Choose for me/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  const second = photos.getByRole("radio", { name: /^Photo 2:/ });
  await second.click();
  await expect(second).toHaveAttribute("aria-checked", "true");

  await toReview(page);
  const preview = page.getByRole("group", { name: "Live preview" });
  await expect(preview.getByRole("heading", { name: title })).toBeVisible();
  await expect(preview.locator("img").first()).toHaveAttribute(
    "src",
    /covers%2Fsports%2F2-|\/covers\/sports\/2-/,
  );

  await page.getByRole("button", { name: "Publish plan", exact: true }).click();
  const planId = await planIdFromShareSheet(page);

  const { data: stored } = await adminClient()
    .from("plans")
    .select("cover_preset, cover_path")
    .eq("id", planId)
    .single();
  expect(stored).toEqual({ cover_preset: "sports/2", cover_path: null });

  await page.goto(`/p/${planId}`);
  await expect(page.locator("main img").first()).toHaveAttribute(
    "src",
    /covers%2Fsports%2F2-|\/covers\/sports\/2-/,
  );
});

test("an uploaded photo goes to the plan's folder in storage and becomes the cover", async ({
  page,
  context,
  baseURL,
}) => {
  await loginInBrowser(context, await signIn("maleHost"), baseURL!);
  const title = unique("E2E Cover upload");
  titles.push(title);

  await openCreate(page);
  await stepHeading(page, "what");
  await fillWhat(page, { category: "Travel & trips", title });
  await page.getByRole("tab", { name: "Upload" }).click();
  await page.getByLabel("Choose a photo").setInputFiles(PHOTO);
  // Decoded in the browser and shown in the 4:3 crop frame before anything is uploaded.
  await expect(page.getByRole("img", { name: "Cover preview" })).toBeVisible();

  await toReview(page);
  await page.getByRole("button", { name: "Publish plan", exact: true }).click();
  const planId = await planIdFromShareSheet(page);

  const admin = adminClient();
  const { data: stored } = await admin
    .from("plans")
    .select("cover_preset, cover_path, cover_color")
    .eq("id", planId)
    .single();
  expect(stored?.cover_preset).toBeNull();
  expect(stored?.cover_path).toMatch(new RegExp(`^${planId}/[A-Za-z0-9_-]+$`));
  expect(stored?.cover_color).toMatch(/^#[0-9A-F]{6}$/i);

  const { data: objects } = await admin.storage.from("plan-covers").list(planId);
  const names = (objects ?? []).map((o) => o.name).sort();
  const key = stored!.cover_path!.split("/")[1];
  expect(names).toEqual([`${key}-1600.webp`, `${key}-800.webp`]);

  await page.goto(`/p/${planId}`);
  await expect(page.locator("main img").first()).toHaveAttribute(
    "src",
    new RegExp(`/storage/v1/object/public/plan-covers/${planId}/${key}-800\\.webp$`),
  );
});

test("WebKit fallback: without a WebP encoder the upload is stored as JPEG and still shown", async ({
  page,
  context,
  baseURL,
}) => {
  // Safari (and every iPhone browser) returns a PNG from toBlob('image/webp'). Simulate that.
  await context.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (cb, type, quality) {
      return original.call(this, cb, type === "image/webp" ? "image/png" : type, quality);
    };
  });
  await loginInBrowser(context, await signIn("maleHost"), baseURL!);
  const title = unique("E2E Cover JPEG");
  titles.push(title);

  await openCreate(page);
  await stepHeading(page, "what");
  await fillWhat(page, { category: "Travel & trips", title });
  await page.getByRole("tab", { name: "Upload" }).click();
  await page.getByLabel("Choose a photo").setInputFiles(PHOTO);
  await expect(page.getByRole("img", { name: "Cover preview" })).toBeVisible();

  await toReview(page);
  await page.getByRole("button", { name: "Publish plan", exact: true }).click();
  const planId = await planIdFromShareSheet(page);

  const admin = adminClient();
  const { data: stored } = await admin.from("plans").select("cover_path").eq("id", planId).single();
  expect(stored?.cover_path).toMatch(new RegExp(`^${planId}/[A-Za-z0-9_-]+\\.jpg$`));
  const key = stored!.cover_path!.split("/")[1]!.replace(/\.jpg$/, "");

  const { data: objects } = await admin.storage.from("plan-covers").list(planId);
  expect((objects ?? []).map((o) => [o.name, o.metadata?.mimetype]).sort()).toEqual([
    [`${key}-1600.jpg`, "image/jpeg"],
    [`${key}-800.jpg`, "image/jpeg"],
  ]);

  await page.goto(`/p/${planId}`);
  await expect(page.locator("main img").first()).toHaveAttribute(
    "src",
    new RegExp(`/storage/v1/object/public/plan-covers/${planId}/${key}-800\\.jpg$`),
  );
  // The link preview converts the JPEG too: with the photo it is far heavier than the same card
  // without one (the fallback when the cover can't be read).
  const og = await page.request.get(`/api/og?plan=${planId}`);
  expect(og.ok()).toBe(true);
  await admin
    .from("plans")
    .update({ cover_path: `${planId}/missing-key-01.jpg` })
    .eq("id", planId);
  const plain = await page.request.get(`/api/og?plan=${planId}&v=missing`);
  expect((await og.body()).length).toBeGreaterThan((await plain.body()).length * 2);
});
