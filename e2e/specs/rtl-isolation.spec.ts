import { expect, test, type Locator, type Page } from "@playwright/test";
import { REMOTE_SKIP_REASON, REMOTE_TARGET } from "../fixtures/supabase";
import { hydrated } from "./_w15/hydration";
import { deleteReports, insertReport } from "./admin.support";
import { chooseCard, createMember, openAs, removeMembers, type Member } from "./g4.support";

/**
 * Latin text inside Urdu (right-to-left) pages: a name's full stop and a phone number's parts must be
 * drawn in their own order. Measured on the screen, so it holds for <bdi>, dir or isolate characters.
 */
test.skip(REMOTE_TARGET, REMOTE_SKIP_REASON);

const people: Member[] = [];
const reportIds: string[] = [];

test.afterEach(async () => {
  await deleteReports(...reportIds.splice(0));
  await removeMembers(...people.splice(0));
});

async function member(options: Parameters<typeof createMember>[0]): Promise<Member> {
  const person = await createMember({ terms: "current", ...options });
  people.push(person);
  return person;
}

/**
 * Every place on screen (inside `scope`) where `text` is drawn, and whether `later` is to the right of
 * `earlier` there, as left-to-right text must be.
 */
async function drawnOrder(scope: Locator, text: string, earlier: number, later: number) {
  return scope.evaluate(
    (root, args) => {
      const results: { inOrder: boolean; around: string }[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const value = node.textContent ?? "";
        for (let at = value.indexOf(args.text); at >= 0; at = value.indexOf(args.text, at + 1)) {
          const box = (offset: number) => {
            const range = document.createRange();
            range.setStart(node, at + offset);
            range.setEnd(node, at + offset + 1);
            return range.getBoundingClientRect();
          };
          const a = box(args.earlier);
          const b = box(args.later);
          // Screen-reader-only and hidden text takes no room worth measuring.
          if (a.width < 2 || (node.parentElement?.closest(".sr-only") ?? null)) continue;
          if (Math.abs(a.top - b.top) > 2) continue; // wrapped onto two lines
          results.push({ inOrder: b.left > a.left, around: value.trim().slice(0, 80) });
        }
      }
      return results;
    },
    { text, earlier, later },
  );
}

async function expectInOrder(scope: Locator, text: string, earlier: number, later: number) {
  const found = await drawnOrder(scope, text, earlier, later);
  expect(found.length, `"${text}" is on screen`).toBeGreaterThan(0);
  expect(found.filter((f) => !f.inOrder)).toEqual([]);
}

/** "Hana T.": the full stop stays at the end of the name. */
const nameInOrder = (scope: Page | Locator, name: string) =>
  expectInOrder("goto" in scope ? scope.locator("body") : scope, name, 0, name.length - 1);

test("in Urdu, names keep their full stop on the report queue, the action dialog and the people list", async ({
  page,
}) => {
  const offender = await member({ firstName: "Hana" });
  const reporter = await member({ firstName: "Rabia" });
  const moderator = await member({ firstName: "Mona", role: "moderator", gender: "male" });
  reportIds.push(
    await insertReport({ reporterId: reporter.id, targetType: "user", targetId: offender.id }),
  );
  await openAs(page.context(), moderator, {
    baseURL: test.info().project.use.baseURL!,
    locale: "ur",
    acceptTerms: true,
  });

  await page.goto("/admin/reports");
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  const card = page.locator(`[data-testid="report-card"][data-report-id="${reportIds[0]}"]`);
  await nameInOrder(card, "Hana T.");
  await nameInOrder(card, "Rabia T.");

  const open = card.getByRole("button").last();
  await hydrated(open);
  await open.click();
  const dialog = page.getByRole("dialog");
  await chooseCard(dialog, "warn");
  await expect(dialog.getByTestId("notice-preview")).toBeVisible();
  await nameInOrder(dialog, "Hana T.");

  await page.goto(`/admin/users?q=${offender.id}`);
  await nameInOrder(page.getByTestId("user-list"), "Hana T.");
  const change = page.getByTestId("user-list").getByRole("button").first();
  await hydrated(change);
  await change.click();
  await chooseCard(page.getByRole("dialog"), "suspended");
  await nameInOrder(page.getByRole("dialog"), "Hana T.");
});

test("in Urdu, the phone example on admin settings reads +92 first", async ({ page }) => {
  const admin = await member({ firstName: "Ada", role: "admin", gender: "male" });
  await openAs(page.context(), admin, {
    baseURL: test.info().project.use.baseURL!,
    locale: "ur",
    acceptTerms: true,
  });
  await page.goto("/admin/settings");
  const form = page.getByTestId("lift-block-form");
  const example = "+92 300 1234567";
  await expectInOrder(form, example, 0, example.indexOf("1234567"));
});
