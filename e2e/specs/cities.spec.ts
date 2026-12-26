/**
 * All of Pakistan (Phase 2.6, R7), in English and Urdu: the city picker (typing in either script, keyboard,
 * axe), a city without plans (plans elsewhere, host the first one, a neighbour finds it), a city that isn't on
 * the list (nobody waits; an admin sees the name and adds the city), and a closed city.
 */
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  completeOnboardingViaUi,
  createFreshUser,
  deleteFreshUser,
  signInFreshWithApi,
  signInWithApi,
  type FreshUser,
} from "../fixtures/auth";
import { expectNoSeriousA11yViolations } from "../fixtures/axe";
import { adminClient, REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import { chooseAudience, deletePlansTitled, karachiWall, unique } from "./create.support";
import { person, removePersons, type Person } from "./p2.support";

test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);

type Locale = "en" | "ur";
type Text = (path: string, values?: Record<string, string>) => string;

/** The real catalog texts, so the same steps run in both languages. */
function texts(locale: Locale): Text {
  const file = resolve(
    dirname(fileURLToPath(import.meta.url)),
    `../../packages/i18n/messages/${locale}.json`,
  );
  const messages = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  return (path, values = {}) => {
    const text = path
      .split(".")
      .reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], messages) as string;
    return Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), text);
  };
}

async function useLocale(page: Page, locale: Locale) {
  const url = test.info().project.use.baseURL!;
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: locale, url }]);
}

/** A brand-new account on the sign-up form, in `locale`. */
async function startSignUp(page: Page, user: FreshUser, locale: Locale) {
  await useLocale(page, locale);
  await signInFreshWithApi(page.context(), user, { acceptTerms: false });
  await page.goto("/onboarding");
  await expect(page.locator("html")).toHaveAttribute("dir", locale === "ur" ? "rtl" : "ltr");
}

const onDiscover = (page: Page) =>
  page.waitForURL((url) => url.pathname === "/discover", { timeout: 20_000 });

// Real cities no other spec uses, one per language, so the two tests don't meet.
const EMPTY = {
  en: { slug: "quetta", search: "quet", name: "Quetta" },
  ur: { slug: "skardu", search: "سکردو", name: "سکردو" },
} as const;

for (const locale of ["en", "ur"] as const) {
  const t = texts(locale);
  const city = EMPTY[locale];

  test.describe(locale, () => {
    test("someone from an empty city sees plans elsewhere and hosts the first one; a neighbour finds it", async ({
      page,
      browser,
    }) => {
      test.setTimeout(120_000);
      const title = unique(`Chai ${locale}`);
      let host: FreshUser | undefined;
      let neighbour: FreshUser | undefined;
      try {
        host = await createFreshUser(locale);
        await startSignUp(page, host, locale);
        await completeOnboardingViaUi(page, { city: city.search, firstName: "Sana" });
        await onDiscover(page);

        await expect(
          page.getByRole("heading", { name: t("discover.empty.title", { city: city.name }) }),
        ).toBeVisible();
        const elsewhere = page.getByTestId("elsewhere");
        await expect(elsewhere.getByRole("heading", { level: 3 }).first()).toBeVisible();
        // Every plan says which city it is in, and none claims to be here.
        await expect(elsewhere).not.toContainText(city.name);
        await expectNoSeriousA11yViolations(page, `empty city, ${locale}`);

        await page
          .getByRole("link", { name: t("discover.empty.hostFirst", { city: city.name }) })
          .click();
        await page.waitForURL(`**/create?city=${city.slug}`);
        const form = page.locator("form[data-step]");
        await hydrated(form);
        const next = page.getByRole("button", { name: t("create.stepper.next"), exact: true });
        await page.locator("#plan-categoryId").getByRole("button").first().click();
        await page.locator("#plan-title").fill(title);
        await next.click();
        await expect(form).toHaveAttribute("data-step", "when");
        // The city is filled in already.
        await expect(page.locator("#plan-cityId")).toHaveText(city.name);
        await page.locator("#plan-startsAt").fill(karachiWall(6));
        await page.locator("#plan-areaName").fill("Jinnah Road");
        await page.locator("#plan-meetingPoint").fill("The cafe next to the library");
        await next.click();
        await expect(form).toHaveAttribute("data-step", "spots");
        await next.click();
        await expect(form).toHaveAttribute("data-step", "audience");
        await chooseAudience(page, "family");
        await next.click();
        await expect(form).toHaveAttribute("data-step", "review");
        await expect(form).toContainText(city.name);
        await page.getByRole("button", { name: t("create.review.publish"), exact: true }).click();
        await expect(page.getByRole("dialog", { name: t("create.share.title") })).toBeVisible();

        neighbour = await createFreshUser(locale);
        const context = await browser.newContext({
          ...test.info().project.use,
          storageState: undefined,
        });
        try {
          const second = await context.newPage();
          await startSignUp(second, neighbour, locale);
          await completeOnboardingViaUi(second, {
            city: city.search,
            firstName: "Bilal",
            gender: "male",
          });
          await onDiscover(second);
          await expect(second.getByRole("heading", { name: title })).toBeVisible();
          await expect(second.getByTestId("elsewhere")).toHaveCount(0);
        } finally {
          await context.close();
        }
      } finally {
        await deletePlansTitled(title);
        await deleteFreshUser(neighbour);
        await deleteFreshUser(host);
      }
    });

    test("someone whose city isn't listed signs up without waiting, and an admin can add it", async ({
      page,
      browser,
    }) => {
      test.setTimeout(120_000);
      // Letters only: a place name has no digits.
      const tail = Array.from({ length: 6 }, () =>
        String.fromCharCode(97 + Math.floor(Math.random() * 26)),
      ).join("");
      const missing = `Kot ${tail}`;
      const admin = adminClient();
      let user: FreshUser | undefined;
      try {
        user = await createFreshUser(locale);
        await startSignUp(page, user, locale);
        const trigger = page.locator("#onb-cityId");
        await hydrated(trigger);
        await trigger.click();
        const sheet = page.getByRole("dialog");
        await sheet.getByRole("combobox").fill(missing);
        await expect(sheet.getByRole("option")).toHaveCount(0);
        await sheet.getByRole("button", { name: t("cities.notListed") }).click();
        // What was typed in the search is kept.
        const name = sheet.getByLabel(t("cities.request.name"));
        await expect(name).toHaveValue(missing);
        await name.fill("<b>");
        await name.press("Enter");
        await expect(sheet.getByText(t("cities.request.nameError"))).toBeVisible();
        await name.fill(missing);
        await expectNoSeriousA11yViolations(page, `my city isn't listed, ${locale}`);
        await sheet.getByRole("button", { name: t("cities.request.next") }).click();
        await sheet.getByRole("combobox").fill("faisalabad");
        await sheet.getByRole("option").first().click();
        await expect(sheet).toBeHidden();
        await expect(page.getByText(missing)).toBeVisible();

        // The rest of the form: the city is answered.
        await page.locator("#onb-isAdult button").nth(0).click();
        await page.locator("#onb-firstName").fill("Hina");
        await page.locator("#onb-lastInitial").fill("R");
        await page.locator("#onb-gender button").nth(0).click();
        await page.getByTestId("pakistan-checkbox").check();
        for (let i = 0; i < 3; i++) await page.locator("#onb-interestIds button").nth(i).click();
        await page.getByTestId("terms-checkbox").check();
        await page.locator('#main form button[type="submit"]').click();
        await onDiscover(page);

        const { data: stored } = await admin
          .from("city_requests")
          .select("name")
          .eq("user_id", user.id);
        expect(stored).toEqual([{ name: missing }]);

        // The admin sees the name with its count, and adds the city from there.
        const context = await browser.newContext({
          ...test.info().project.use,
          storageState: undefined,
        });
        try {
          const console_ = await context.newPage();
          await useLocale(console_, locale);
          await signInWithApi(context, 3);
          await console_.goto("/admin/settings");
          const row = console_
            .getByTestId("city-requests")
            .getByRole("listitem")
            .filter({ hasText: missing });
          await expect(row).toContainText("1");
          const add = row.getByRole("button", {
            name: t("admin.settings.cityRequests.addNamed", { name: missing }),
          });
          await hydrated(add);
          await add.click();
          await expect(console_.locator('input[name="nameEn"]')).toHaveValue(missing);
          await console_.locator('input[name="nameUr"]').fill("کوٹ ٹیسٹ");
          await console_.locator('select[name="region"]').selectOption("punjab");
          await console_
            .getByRole("button", { name: t("admin.settings.addCity.submit"), exact: true })
            .click();
          await expect(row).toHaveCount(0);
          const { data: added } = await admin
            .from("cities")
            .select("is_live, is_focus, region")
            .eq("name_en", missing)
            .single();
          expect(added).toEqual({ is_live: true, is_focus: false, region: "punjab" });
        } finally {
          await context.close();
        }
      } finally {
        await deleteFreshUser(user);
        await admin.from("cities").delete().eq("name_en", missing);
      }
    });

    test("the picker finds a city in either script and works with the keyboard alone", async ({
      page,
    }) => {
      await useLocale(page, locale);
      await signInWithApi(page.context(), 1);
      await page.goto("/discover?city=lahore");
      const button = page.getByRole("heading", { level: 1 }).getByRole("button");
      await hydrated(button);
      await button.focus();
      await page.keyboard.press("Enter");
      const sheet = page.getByRole("dialog", { name: t("cities.title") });
      const search = sheet.getByRole("combobox", { name: t("cities.search") });
      await expect(search).toBeFocused();
      const options = sheet.getByRole("option");
      // The whole list, in groups with a heading.
      expect(await options.count()).toBeGreaterThan(200);
      await expect(sheet.getByRole("group", { name: t("cities.focus") })).toBeVisible();
      await expectNoSeriousA11yViolations(page, `city picker, ${locale}`);

      for (const typed of ["pindi", "پنڈی", "rawalpindi"]) {
        await search.fill(typed);
        await expect(options.first()).toContainText(locale === "ur" ? "راولپنڈی" : "Rawalpindi");
      }
      await search.press("ArrowDown");
      const active = await search.getAttribute("aria-activedescendant");
      expect(active).toBe(await options.first().getAttribute("id"));
      await search.press("Enter");
      await page.waitForURL("**/discover?city=rawalpindi");
      await expect(sheet).toBeHidden();
    });
  });
}

test("a closed city keeps its name, says so, and takes no new plans; its published plans stay", async ({
  page,
}) => {
  const admin = adminClient();
  const slug = `e2e-${Date.now().toString(36)}`;
  const name = `E2E ${slug}`;
  const { data: city, error } = await admin
    .from("cities")
    .insert({ slug, name_en: name, name_ur: name, is_live: true })
    .select("id")
    .single();
  if (error) throw error;
  let resident: Person | undefined;
  const title = unique("Before closing");
  try {
    resident = await person({ cityId: city.id, gender: "male", firstName: "Imran" });
    const { data: category } = await admin
      .from("categories")
      .select("id")
      .eq("slug", "travel-trips")
      .single();
    const plan = await admin.from("plans").insert({
      host_id: resident.userId,
      category_id: category!.id,
      city_id: city.id,
      title,
      starts_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
      capacity: 6,
      audience: "family",
      status: "published",
      area_name: "Main bazaar",
    });
    if (plan.error) throw plan.error;
    const closed = await admin.from("cities").update({ is_live: false }).eq("id", city.id);
    if (closed.error) throw closed.error;

    await signInFreshWithApi(page.context(), resident.user);
    await page.goto("/discover");
    await expect(page.getByRole("heading", { level: 1, name: `Plans in ${name}` })).toBeVisible();
    await expect(page.getByTestId("city-closed")).toContainText(`${name} is closed for now`);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByTestId("elsewhere")).toBeVisible();
    await expect(page.locator("main").locator('a[href*="/create"]')).toHaveCount(0);
    await page.goto("/profile");
    await expect(page.locator("main")).toContainText(name);

    // Nor through the API.
    const refused = await resident.client.from("plans").insert({
      host_id: resident.userId,
      category_id: category!.id,
      city_id: city.id,
      title: unique("After closing"),
      starts_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
      capacity: 6,
      audience: "family",
      status: "published",
      area_name: "Main bazaar",
    });
    expect(refused.error).not.toBeNull();
  } finally {
    await deletePlansTitled(title);
    await removePersons(resident);
    await admin.from("cities").delete().eq("id", city.id);
  }
});

test("a women-only plan in another city shows to a woman, not to a man", async ({ browser }) => {
  const admin = adminClient();
  const title = unique("Women elsewhere");
  // Bannu and Mardan share a province, so the plan would be among the first shown.
  const { data: cities } = await admin
    .from("cities")
    .select("id, slug")
    .in("slug", ["bannu", "mardan"]);
  const id = (slug: string) => cities!.find((c) => c.slug === slug)!.id as string;
  let woman: Person | undefined;
  let man: Person | undefined;
  try {
    woman = await person({ cityId: id("bannu"), gender: "female", firstName: "Zara" });
    man = await person({ cityId: id("bannu"), gender: "male", firstName: "Omar" });
    const { data: category } = await admin
      .from("categories")
      .select("id")
      .eq("slug", "travel-trips")
      .single();
    const plan = await admin.from("plans").insert({
      host_id: woman.userId,
      category_id: category!.id,
      city_id: id("mardan"),
      title,
      starts_at: new Date(Date.now() + 2 * 86_400_000).toISOString(),
      capacity: 6,
      audience: "women_only",
      status: "published",
      area_name: "Main bazaar",
    });
    if (plan.error) throw plan.error;
    for (const [viewer, visible] of [
      [woman, true],
      [man, false],
    ] as const) {
      const context = await browser.newContext({
        ...test.info().project.use,
        storageState: undefined,
      });
      await signInFreshWithApi(context, viewer.user);
      const page = await context.newPage();
      await page.goto("/discover");
      const elsewhere = page.getByTestId("elsewhere");
      await expect(elsewhere).toBeVisible();
      await expect(elsewhere.getByRole("heading", { name: title })).toHaveCount(visible ? 1 : 0);
      await context.close();
    }
  } finally {
    await deletePlansTitled(title);
    await removePersons(woman, man);
  }
});
