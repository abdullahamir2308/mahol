import { expect, test, type Page } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CONTACT_ADDRESS, LEGAL_SLUGS, legalSet } from "../../packages/i18n/legal/index";
import { signInAs, signInWithApi } from "../fixtures/auth";
import { REMOTE_TARGET } from "../fixtures/supabase";

/**
 * Phase 2.5 G2: the legal pages (/terms, /privacy, /guidelines). Public, in English and Urdu (right to
 * left), each marked "Draft, not yet reviewed" and kept out of search results while the text is a
 * placeholder, reachable from the landing footer, sign-in and Settings, and inside the JS budget. The
 * text itself lives in packages/i18n/legal/; this spec reads the same files, so reviewed text needs no
 * change here (the draft-only checks follow the set's `draft` flag).
 */

const PATHS = { terms: "/terms", privacy: "/privacy", guidelines: "/guidelines" } as const;
const LOCALES = ["en", "ur"] as const;
/** The accessible name of the list of legal links, per language (catalog: legalLinks.navLabel). */
const NAV_LABEL = { en: "Legal pages", ur: "قانونی صفحات" } as const;
const baseUrl = () => test.info().project.use.baseURL!;

async function openIn(page: Page, locale: (typeof LOCALES)[number], path: string) {
  await page.context().addCookies([{ name: "NEXT_LOCALE", value: locale, url: baseUrl() }]);
  const response = await page.goto(path);
  expect(response?.status(), path).toBe(200);
}

for (const locale of LOCALES) {
  const set = legalSet(locale);

  test.describe(`legal pages in ${locale}`, () => {
    for (const slug of LEGAL_SLUGS) {
      const doc = set.documents[slug];

      test(`${PATHS[slug]} opens signed out with its sections${set.draft ? ", the draft banner and noindex" : ""}`, async ({
        page,
      }) => {
        await openIn(page, locale, PATHS[slug]);
        // Public: no redirect to sign-in.
        expect(new URL(page.url()).pathname).toBe(PATHS[slug]);
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expect(page.locator("html")).toHaveAttribute("dir", locale === "ur" ? "rtl" : "ltr");

        await expect(page.getByRole("heading", { level: 1 })).toHaveText(doc.title);
        const headings = page.getByRole("heading", { level: 2 });
        await expect(headings).toHaveText(doc.sections.map((section) => section.heading));

        const banner = page.getByTestId("legal-draft-banner");
        const robots = page.locator('meta[name="robots"]');
        if (set.draft) {
          await expect(banner).toBeVisible();
          await expect(banner).toContainText(set.chrome.draftTitle);
          await expect(banner).toContainText(set.chrome.draftBody);
          // One line per section on what it must cover; no invented legal text.
          await expect(page.getByTestId("legal-covers")).toHaveCount(doc.sections.length);
          await expect(robots).toHaveAttribute("content", /noindex/);
        } else {
          await expect(banner).toHaveCount(0);
          await expect(page.getByTestId("legal-covers")).toHaveCount(0);
          await expect(robots).toHaveCount(0);
        }

        // The contact address is not known yet: a marked placeholder, never a made-up address.
        await expect(page.getByTestId("legal-contact")).toBeVisible();
        if (CONTACT_ADDRESS === null) {
          await expect(page.getByTestId("contact-placeholder")).toHaveText(
            set.chrome.contactPlaceholder,
          );
          expect(await page.locator("main").innerText()).not.toMatch(/[^\s@]+@[^\s@]+\.[^\s@]+/);
        } else {
          await expect(page.getByRole("link", { name: CONTACT_ADDRESS })).toHaveAttribute(
            "href",
            `mailto:${CONTACT_ADDRESS}`,
          );
        }

        // Mobile: the column never scrolls sideways, and the page's links to the other documents are there.
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        ).toBe(true);
        const nav = page.getByRole("navigation", { name: NAV_LABEL[locale] });
        await expect(nav.getByRole("link")).toHaveCount(3);
      });
    }
  });
}

test.describe("links to the legal pages", () => {
  for (const locale of LOCALES) {
    test(`the landing footer links to all three pages (${locale})`, async ({ page }) => {
      await openIn(page, locale, "/");
      const footer = page.locator("footer").getByRole("navigation", { name: NAV_LABEL[locale] });
      const links = footer.getByRole("link");
      await expect(links).toHaveCount(3);
      expect(await links.evaluateAll((a) => a.map((el) => el.getAttribute("href")))).toEqual([
        "/terms",
        "/privacy",
        "/guidelines",
      ]);
      await links.first().click();
      await expect(page).toHaveURL(/\/terms$/);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        legalSet(locale).documents.terms.title,
      );
    });

    test(`sign-in links to all three pages (${locale})`, async ({ page }) => {
      await openIn(page, locale, "/sign-in");
      const nav = page.locator("#main").getByRole("navigation", { name: NAV_LABEL[locale] });
      const links = nav.getByRole("link");
      await expect(links).toHaveCount(3);
      expect(await links.evaluateAll((a) => a.map((el) => el.getAttribute("href")))).toEqual([
        "/terms",
        "/privacy",
        "/guidelines",
      ]);
    });
  }

  test("Settings links to all three pages, and the pages are open to signed-in people too", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    if (REMOTE_TARGET) await signInAs(page, 5);
    else await signInWithApi(page.context(), 1);
    await page.goto("/settings/safety");
    const nav = page.getByRole("navigation", { name: "Legal pages" });
    await expect(nav.getByRole("link")).toHaveCount(3);
    expect(
      await nav.getByRole("link").evaluateAll((a) => a.map((el) => el.getAttribute("href"))),
    ).toEqual(["/terms", "/privacy", "/guidelines"]);
    await nav.getByRole("link", { name: "Community guidelines" }).click();
    await expect(page).toHaveURL(/\/guidelines$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      legalSet("en").documents.guidelines.title,
    );
  });

  test("the language switch keeps the page and flips to right to left", async ({ page }) => {
    await openIn(page, "en", "/privacy");
    await page.getByRole("button", { name: /Urdu|اردو/ }).click();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    expect(new URL(page.url()).pathname).toBe("/privacy");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      legalSet("ur").documents.privacy.title,
    );
  });
});

test.describe("public at the edge", () => {
  test("the three pages answer 200 to a signed-out request, not a redirect to sign-in", async ({
    request,
  }) => {
    for (const path of Object.values(PATHS)) {
      const response = await request.get(path, { maxRedirects: 0 });
      expect(response.status(), path).toBe(200);
    }
  });
});

test.describe("initial JavaScript budget", () => {
  test.skip(REMOTE_TARGET, "measured on the local production build");

  const script = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "../../apps/web/scripts/measure-bundle.mjs",
  );

  for (const path of Object.values(PATHS)) {
    test(`${path} loads at most 150 KB of JavaScript (gzip, the shell budget)`, async ({
      baseURL,
    }) => {
      const run = spawnSync(
        process.execPath,
        [script, "--url", baseURL!, "--route", path, "--budget", "150"],
        { encoding: "utf8", timeout: 60_000 },
      );
      const output = `${run.stdout}${run.stderr}`;
      expect(run.status, output).toBe(0);
      test.info().annotations.push({
        type: "initial JS",
        description: output.split("\n").find((line) => line.startsWith("TOTAL")) ?? "",
      });
    });
  }
});
