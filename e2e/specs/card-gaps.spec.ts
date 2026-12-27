import { expect, test, type Page } from "@playwright/test";
import { signInWithApi } from "../fixtures/auth";
import { REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";

/**
 * Photo cards next to each other never touch, in carousels, grids and lists, in both languages. Measured on
 * the screen, so it holds however the space is made. The landing page is also checked on staging.
 */
const MIN_GAP = 12;
/** The seeded male host (supabase/seed.sql), whose profile shows his open plans. */
const HOST = "00000000-0000-4000-8000-000000000005";

/** Per list of photo cards: how many cards, and the smallest space between two neighbours. */
async function cardLists(page: Page) {
  return page.locator("main").evaluate((main) =>
    Array.from(main.querySelectorAll("ul, ol")).flatMap((list) => {
      const cards = Array.from(list.children).filter((item) =>
        item.querySelector('article[data-variant], [class*="aspect-"][class*="rounded-card"]'),
      );
      if (cards.length < 2) return [];
      const boxes = cards.map((card) => card.getBoundingClientRect());
      const gaps = boxes.slice(1).map((box, i) => {
        const before = boxes[i]!;
        // One of the two is the space, the other is negative or the offset within the row.
        return Math.max(
          Math.max(box.left, before.left) - Math.min(box.right, before.right),
          Math.max(box.top, before.top) - Math.min(box.bottom, before.bottom),
        );
      });
      return [{ list: list.className.slice(0, 60), cards: cards.length, gap: Math.min(...gaps) }];
    }),
  );
}

async function expectGaps(page: Page, atLeast: number) {
  await expect
    .poll(async () => (await cardLists(page)).length, { message: "lists of photo cards" })
    .toBeGreaterThanOrEqual(atLeast);
  for (const { list, cards, gap } of await cardLists(page)) {
    expect(gap, `${cards} cards in "${list}"`).toBeGreaterThanOrEqual(MIN_GAP);
  }
}

for (const locale of ["en", "ur"] as const) {
  test.describe(`photo cards in ${locale}`, () => {
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseURL! }]);
    });

    test("don't touch on the landing page", async ({ page }) => {
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ur" ? "rtl" : "ltr");
      // The photo strip is always there; the plans below it only when some are open to everyone.
      await expectGaps(page, 1);
    });

    test("don't touch on Discover and on a host's profile", async ({ page, context }) => {
      test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);
      await signInWithApi(context, 1);
      await page.goto("/discover");
      await expectGaps(page, 1);
      await page.goto(`/u/${HOST}`);
      await expectGaps(page, 1);
    });
  });
}
