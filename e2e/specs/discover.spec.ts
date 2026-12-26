import { expect, test, type Page } from "@playwright/test";
import { hydrated } from "./_w15/hydration";
import {
  cleanup,
  createCity,
  createPlan,
  daysFromNow,
  liveCategories,
  loginInBrowser,
  signIn,
  SKIP_REASON,
  SUPABASE_ENABLED,
  type Category,
  type Session,
  type TestCity,
} from "./_w15/supabase";

/**
 * S4 Discover: city switcher, category chips, "This weekend" / "Next week" / a day, cursor pagination,
 * empty state, audience rules and filters that live in the URL. Every spec works in a city created
 * here (admin), so the demo seed never changes the counts.
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);
test.describe.configure({ mode: "serial" });

const PAGE_SIZE = 12; // apps/web/app/(shell)/discover/_lib/data.ts

let admin: Session;
let maleHost: Session;
let femaleHost: Session;
let male: Session;
let female: Session;
let city: TestCity;
let emptyCity: TestCity;
let sports: Category;
let travel: Category;
let bikes: Category;
const created: string[] = [];

// Titles, so assertions read like the UI.
const T = {
  travel: "E2E Travel",
  far: "E2E Far",
  dated: "E2E Dated",
  otherDay: "E2E Other day",
  nextWeek: "E2E NextWeek",
  weekend: "E2E Weekend",
  women: "E2E Women",
  plan: (n: number) => `E2E Plan ${String(n).padStart(2, "0")}`,
};
const SPORTS_PLANS = 14;
let datedYmd = "";
let hasWeekendPlan = false;
/** Plans a man sees in the test city. */
let visibleToMen = 0;

const karachiYmd = (date: Date) => date.toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
const atKarachi = (ymd: string, time = "12:00") => new Date(`${ymd}T${time}:00+05:00`);
const addDays = (ymd: string, days: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const weekday = (ymd: string) => new Date(`${ymd}T00:00:00Z`).getUTCDay();

test.beforeAll(async () => {
  [admin, maleHost, femaleHost, male, female] = await Promise.all([
    signIn("admin"),
    signIn("maleHost"),
    signIn("femaleHost"),
    signIn("male"),
    signIn("female"),
  ]);
  const categories = await liveCategories(admin.client);
  sports = categories.find((c) => c.slug === "sports")!;
  travel = categories.find((c) => c.slug === "travel-trips")!;
  bikes = categories.find((c) => c.slug === "bikes-cars")!;
  [city, emptyCity] = [await createCity(admin), await createCity(admin)];

  const plan = async (title: string, startsAt: Date, category = sports, host = maleHost) => {
    const id = await createPlan({
      host,
      cityId: city.id,
      categoryId: category.id,
      title,
      startsAt,
    });
    created.push(id);
    return id;
  };

  // Far enough out (30+ days) to be outside "this weekend", "next week" and the picked day.
  for (let n = 1; n <= SPORTS_PLANS; n++) await plan(T.plan(n), daysFromNow(30, n));
  await plan(T.travel, daysFromNow(31), travel);
  await plan(T.far, daysFromNow(60));
  visibleToMen = SPORTS_PLANS + 2;

  // A specific day, and the day after it.
  datedYmd = karachiYmd(daysFromNow(10));
  await plan(T.dated, atKarachi(datedYmd));
  await plan(T.otherDay, atKarachi(addDays(datedYmd, 1)));
  visibleToMen += 2;

  // Wednesday of next week (Monday to Sunday, Karachi), whatever day the test runs on.
  const today = karachiYmd(new Date());
  const untilMonday = (8 - weekday(today)) % 7 || 7;
  await plan(T.nextWeek, atKarachi(addDays(today, untilMonday + 2)));
  visibleToMen += 1;

  // This weekend: Saturday noon (Mon-Fri), or Sunday noon when it is Saturday. On a Sunday there is no
  // safe slot left (the weekend is almost over), so that case only checks what must NOT match.
  const w = weekday(today);
  if (w >= 1 && w <= 5) await plan(T.weekend, atKarachi(addDays(today, 6 - w)));
  else if (w === 6) await plan(T.weekend, atKarachi(addDays(today, 1)));
  hasWeekendPlan = w !== 0;
  if (hasWeekendPlan) visibleToMen += 1;

  // Women only: women see it, men never do.
  created.push(
    await createPlan({
      host: femaleHost,
      cityId: city.id,
      categoryId: sports.id,
      title: T.women,
      startsAt: daysFromNow(3, 6),
      audience: "women_only",
    }),
  );
});

test.afterAll(async () => {
  if (!admin) return;
  // Plans first (the cities are referenced by them), then both cities.
  await cleanup(admin, created, city?.id);
  if (emptyCity) await cleanup(admin, [], emptyCity.id);
});

const discover = (params: Record<string, string> = {}) =>
  `/discover?${new URLSearchParams({ city: city.slug, ...params })}`;

// The feed is a region of day sections (h2 day headers); each card is an li[data-plan-card] with an
// h3 title. The "Filling fast" rail sits outside the region, so it never doubles the counts.
const feed = (page: Page) => page.getByRole("region", { name: "Plans" });
const cards = (page: Page) => feed(page).locator("li[data-plan-card]");
const titles = async (page: Page) => feed(page).getByRole("heading", { level: 3 }).allInnerTexts();
/** The city in the heading opens the city picker. */
const cityButton = (page: Page, name: string) =>
  page.getByRole("heading", { level: 1 }).getByRole("button", { name, exact: true });

test.describe("as a man", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await loginInBrowser(context, male, baseURL!);
  });

  test("signed-in Discover shows the city's plans as cards that link to the plan page", async ({
    page,
  }) => {
    await page.goto(discover());
    await expect(
      page.getByRole("heading", { level: 1, name: `Plans in ${city.name}` }),
    ).toBeVisible();
    await expect(cards(page).first()).toBeVisible();

    const first = cards(page).first().getByRole("link");
    await expect(first).toHaveAttribute("href", /^\/p\/[0-9a-f-]{36}\?src=discover$/);
    const title = await first.innerText();
    await first.click();
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  });

  test("cursor pagination: a page, then 'Show more plans' adds the rest in order", async ({
    page,
  }) => {
    await page.goto(discover());
    await hydrated(page.getByRole("button", { name: "Show more plans" }));
    await expect(cards(page)).toHaveCount(PAGE_SIZE);
    const firstPage = await titles(page);

    await page.getByRole("button", { name: "Show more plans" }).click();
    await expect(cards(page)).toHaveCount(visibleToMen);
    // Nothing left: the button is gone.
    await expect(page.getByRole("button", { name: "Show more plans" })).toHaveCount(0);

    const all = await titles(page);
    expect(all.slice(0, PAGE_SIZE)).toEqual(firstPage); // the first page was not reshuffled
    expect(new Set(all).size).toBe(all.length); // no card twice across pages
    expect(all).not.toContain(T.women); // women-only never reaches a man

    // Soonest first: the plans inside the next two weeks come before the 30-day-out ones.
    expect(all.indexOf(T.dated)).toBeLessThan(all.indexOf(T.plan(1)));
    expect(all.indexOf(T.plan(SPORTS_PLANS))).toBeGreaterThan(all.indexOf(T.plan(1)));
    expect(all.at(-1)).toBe(T.far);
  });

  test("category chips filter the list; the URL holds the filter; back and forward restore it", async ({
    page,
  }) => {
    await page.goto(discover());
    const chip = page.getByRole("button", { name: travel.name_en });
    await hydrated(chip);
    await expect(chip).toHaveAttribute("aria-pressed", "false");
    await expect(cards(page).first()).toBeVisible();
    const allCount = await cards(page).count();

    await chip.click();
    await expect(page).toHaveURL(new RegExp(`category=${travel.slug}`));
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(cards(page)).toHaveCount(1);
    expect(await titles(page)).toEqual([T.travel]);

    await page.goBack();
    await expect(page).not.toHaveURL(/category=/);
    await expect(cards(page)).toHaveCount(allCount);
    await expect(chip).toHaveAttribute("aria-pressed", "false");

    await page.goForward();
    await expect(cards(page)).toHaveCount(1);

    // The same filter opened from a pasted link.
    await page.goto(discover({ category: travel.slug }));
    await expect(page.getByRole("button", { name: travel.name_en })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(cards(page)).toHaveCount(1);

    // Tapping the active chip clears it.
    await hydrated(page.getByRole("button", { name: travel.name_en }));
    await page.getByRole("button", { name: travel.name_en }).click();
    await expect(page).not.toHaveURL(/category=/);
  });

  test("'Next week' and 'This weekend' windows; picking one clears the other", async ({ page }) => {
    await page.goto(discover());
    await hydrated(page.getByRole("button", { name: "Next week" }));

    await page.getByRole("button", { name: "Next week" }).click();
    await expect(page).toHaveURL(/when=next-week/);
    await expect(page.getByRole("button", { name: "Next week" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(feed(page).getByText(T.nextWeek)).toBeVisible();
    await expect(feed(page).getByText(T.far)).toHaveCount(0);
    await expect(feed(page).getByText(T.plan(1))).toHaveCount(0);

    await page.getByRole("button", { name: "This weekend" }).click();
    await expect(page).toHaveURL(/when=weekend/);
    await expect(page.getByRole("button", { name: "Next week" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(feed(page).getByText(T.nextWeek)).toHaveCount(0); // a different week
    await expect(feed(page).getByText(T.far)).toHaveCount(0);
    if (hasWeekendPlan) await expect(feed(page).getByText(T.weekend)).toBeVisible();
    else
      test
        .info()
        .annotations.push({ type: "note", description: "Sunday: no weekend plan created" });
  });

  test("pick a day: only plans starting that Karachi day", async ({ page }) => {
    await page.goto(discover({ when: "next-week" }));
    const pick = page.getByRole("button", { name: "Pick a day" });
    await hydrated(pick);

    // The day sheet: a date field, then "Show plans".
    await pick.click();
    const sheet = page.getByRole("dialog");
    await sheet.getByLabel("Or pick a day").fill(datedYmd);
    await sheet.getByRole("button", { name: "Show plans" }).click();
    await expect(page).toHaveURL(new RegExp(`date=${datedYmd}`));
    await expect(page).not.toHaveURL(/when=/); // a day replaces the preset
    await expect(feed(page).getByText(T.dated)).toBeVisible();
    await expect(feed(page).getByText(T.otherDay)).toHaveCount(0);
    await expect(cards(page)).toHaveCount(1);

    // Choosing a preset clears the day.
    await page.getByRole("button", { name: "This weekend" }).click();
    await expect(page).not.toHaveURL(/date=/);
    await page.getByRole("button", { name: "Pick a day" }).click();
    await expect(page.getByRole("dialog").getByLabel("Or pick a day")).toHaveValue("");
  });

  test("a day that is over shows the empty state instead of failing", async ({ page }) => {
    await page.goto(discover({ date: addDays(karachiYmd(new Date()), -3) }));
    await expect(page.getByRole("heading", { name: "No plans match these filters" })).toBeVisible();
  });

  test("empty state offers 'Host a plan' and clearing the filters", async ({ page }) => {
    await page.goto(discover({ category: bikes.slug }));
    await expect(page.getByRole("heading", { name: "No plans match these filters" })).toBeVisible();
    await expect(page.locator("main").getByRole("link", { name: "Host a plan" })).toHaveAttribute(
      "href",
      `/create?city=${city.slug}`,
    );

    const clear = page.getByRole("link", { name: "Clear filters" });
    await expect(clear).toHaveAttribute("href", `/discover?city=${city.slug}`);
    await clear.click();
    await expect(cards(page).first()).toBeVisible();
    await expect(page).not.toHaveURL(/category=/);

    // A city with no plans at all.
    await page.goto(`/discover?city=${emptyCity.slug}`);
    await expect(
      page.getByRole("heading", { name: `No plans in ${emptyCity.name} yet` }),
    ).toBeVisible();
    await expect(
      page.locator("main").getByRole("link", { name: `Host the first plan in ${emptyCity.name}` }),
    ).toHaveAttribute("href", `/create?city=${emptyCity.slug}`);
    // Not a dead end: plans in other cities, each with its city.
    await expect(page.getByRole("region", { name: "Plans in other cities" })).toBeVisible();
  });

  test("city switcher changes the URL and the list", async ({ page }) => {
    await page.goto(discover());
    const button = cityButton(page, city.name);
    await hydrated(button);

    await button.click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByRole("option", { name: city.name })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await sheet.getByRole("option", { name: "Lahore", exact: true }).click();
    await expect(page).toHaveURL(/city=lahore/);
    await expect(page.getByRole("heading", { level: 1, name: "Plans in Lahore" })).toBeVisible();
    expect(await titles(page)).not.toContain(T.plan(1));
  });

  test("Urdu: right-to-left with the Urdu heading", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "NEXT_LOCALE", value: "ur", url: baseURL! }]);
    await page.goto(discover());
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("میں پلان");
  });
});

test.describe("as a woman", () => {
  test.beforeEach(async ({ context, baseURL }) => {
    await loginInBrowser(context, female, baseURL!);
  });

  test("sees the women-only plan as well", async ({ page }) => {
    await page.goto(discover());
    await hydrated(page.getByRole("button", { name: "Show more plans" }));
    await page.getByRole("button", { name: "Show more plans" }).click();
    await expect(cards(page)).toHaveCount(visibleToMen + 1); // + the women-only plan
    expect(await titles(page)).toContain(T.women);
  });

  test("with no ?city=, Discover opens in her profile city", async ({ page }) => {
    const { data: profile } = await female.client
      .from("profiles")
      .select("city_id")
      .eq("id", female.userId)
      .single();
    const { data: home } = await female.client
      .from("cities")
      .select("slug, name_en")
      .eq("id", profile!.city_id)
      .single();

    await page.goto("/discover");
    await expect(
      page.getByRole("heading", { level: 1, name: `Plans in ${home!.name_en}` }),
    ).toBeVisible();
    await expect(cityButton(page, home!.name_en)).toBeVisible();
  });
});

test("signed out: Discover sends you to sign-in and brings you back", async ({ page }) => {
  await page.goto(discover({ category: travel.slug }));
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  const next = new URL(page.url()).searchParams.get("next");
  expect(next).toBe(`/discover?city=${city.slug}&category=${travel.slug}`);
});
