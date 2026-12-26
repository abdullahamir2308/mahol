/**
 * "Hosts need a checked ID" is on (Phase 2.6): the create page says so before anything is typed, never offers a
 * button that must fail, and keeps the draft. The switch counts for the whole database, so this runs alone.
 */
import { expect, test, type Page } from "@playwright/test";
import { signInFreshWithApi } from "../fixtures/auth";
import { expectNoSeriousA11yViolations } from "../fixtures/axe";
import { adminClient, REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";
import { texts, type Locale } from "../fixtures/texts";
import { hydrated } from "./_w15/hydration";
import { insertVerification, removeVerificationFiles } from "./admin.support";
import { chooseAudience, deletePlansTitled, karachiWall, unique } from "./create.support";
import { person, removePersons, type Person } from "./p2.support";

test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);
test.describe.configure({ mode: "serial" });

const needCheckedId = async (on: boolean) => {
  const { error } = await adminClient()
    .from("app_settings")
    .update({ hosts_need_checked_id: on })
    .eq("id", true);
  if (error) throw error;
};

let before = false;
let host: Person | undefined;
const titles: string[] = [];
const files: string[] = [];

test.beforeAll(async () => {
  const admin = adminClient();
  const { data } = await admin
    .from("app_settings")
    .select("hosts_need_checked_id")
    .eq("id", true)
    .single();
  before = data!.hosts_need_checked_id;
  const { data: city } = await admin.from("cities").select("id").eq("slug", "gwadar").single();
  host = await person({ cityId: city!.id as string, gender: "female", firstName: "Hira" });
});

test.afterAll(async () => {
  await needCheckedId(before);
  await deletePlansTitled(...titles);
  await removeVerificationFiles(files);
  await removePersons(host);
});

async function openAs(page: Page, locale: Locale, path: string) {
  const url = test.info().project.use.baseURL!;
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: locale, url }]);
  await signInFreshWithApi(page.context(), host!.user);
  await page.goto(path);
}

/** Everything up to the review step, without a cover. */
async function writePlan(page: Page, title: string, nextLabel: string) {
  const form = page.locator("form[data-step]");
  const next = page.getByRole("button", { name: nextLabel, exact: true });
  await hydrated(form);
  await page.locator("#plan-categoryId").getByRole("button").first().click();
  await page.locator("#plan-title").fill(title);
  await next.click();
  await expect(form).toHaveAttribute("data-step", "when");
  await page.locator("#plan-startsAt").fill(karachiWall(6));
  await page.locator("#plan-areaName").fill("Marine Drive");
  await page.locator("#plan-meetingPoint").fill("The first bench");
  await next.click();
  await expect(form).toHaveAttribute("data-step", "spots");
  await next.click();
  await expect(form).toHaveAttribute("data-step", "audience");
  await chooseAudience(page, "family");
  await next.click();
  await expect(form).toHaveAttribute("data-step", "review");
}

const storedPlans = async (title: string) =>
  (await adminClient().from("plans").select("id, status").eq("title", title)).data ?? [];

for (const locale of ["en", "ur"] as const) {
  const t = texts(locale);

  test(`from an empty city: told first, and the way to the ID check keeps the draft (${locale})`, async ({
    page,
  }) => {
    const title = unique(`Checked ${locale}`);
    titles.push(title);
    await needCheckedId(true);
    await openAs(page, locale, "/discover?city=gwadar");
    await page.locator('main a[href="/create?city=gwadar"]').click();
    const notice = page.getByTestId("host-check");
    await expect(notice).toContainText(t("create.hostCheck.title"));
    await expectNoSeriousA11yViolations(page, `create with the ID notice, ${locale}`);

    // With half a plan typed, the link doesn't throw it away: it says what is missing.
    const link = notice.getByRole("link", { name: t("create.hostCheck.link") });
    await hydrated(link);
    await page.locator("#plan-title").fill(title);
    await link.click();
    await expect(notice).toContainText(t("create.hostCheck.incomplete"));
    await expect(page.locator("#plan-title")).toHaveValue(title);

    await writePlan(page, title, t("create.stepper.next"));
    // No button that can only fail.
    await expect(
      page.getByRole("button", { name: t("create.review.publish"), exact: true }),
    ).toHaveCount(0);
    await link.click();
    await page.waitForURL("**/verify");
    const saved = await storedPlans(title);
    expect(saved).toEqual([{ id: expect.any(String), status: "draft" }]);

    // The draft is still there, and still says why it can't go live.
    await page.goto(`/plans/${saved[0]!.id}/edit`);
    await expect(page.locator("#plan-title")).toHaveValue(title);
    await expect(page.getByTestId("host-check")).toBeVisible();
  });
}

test("the rule was switched on while the form was open: one draft, and the reason", async ({
  page,
}) => {
  const t = texts("en");
  const title = unique("Checked meanwhile");
  titles.push(title);
  await needCheckedId(false);
  await openAs(page, "en", "/create?city=gwadar");
  await expect(page.getByTestId("host-check")).toHaveCount(0);
  await writePlan(page, title, "Next");
  await needCheckedId(true);
  await page.getByRole("button", { name: "Publish plan", exact: true }).click();
  await expect(page.getByTestId("host-check")).toContainText(t("create.hostCheck.saved"));
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(page.getByText(t("create.saved.draft"))).toBeVisible();
  expect(await storedPlans(title)).toHaveLength(1);
});

test("while the ID is being checked, the page says that instead", async ({ page }) => {
  await needCheckedId(true);
  files.push(...(await insertVerification(host!.userId)).paths);
  await openAs(page, "en", "/create");
  await expect(page.getByTestId("host-check")).toContainText("We're checking your ID");
  await expect(page.getByTestId("host-check").getByRole("link")).toHaveCount(0);
});
