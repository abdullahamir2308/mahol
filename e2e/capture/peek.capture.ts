import { test } from "@playwright/test";
import { loginInBrowser, signIn, type UserKey } from "../specs/_w15/supabase";

/** Ad-hoc look at one page: PEEK_PATH, PEEK_USER, PEEK_VIEW (mobile|desktop), PEEK_OUT, PEEK_LOCALE. */
test("peek", async ({ browser, baseURL }) => {
  const desktop = process.env.PEEK_VIEW === "desktop";
  const context = await browser.newContext({
    viewport: desktop ? { width: 1440, height: 900 } : { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: !desktop,
    hasTouch: !desktop,
  });
  if (process.env.PEEK_USER) {
    await loginInBrowser(context, await signIn(process.env.PEEK_USER as UserKey), baseURL!);
  }
  if (process.env.PEEK_LOCALE) {
    await context.addCookies([
      { name: "NEXT_LOCALE", value: process.env.PEEK_LOCALE, url: baseURL! },
    ]);
  }
  const page = await context.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning")
      console.warn(`[${msg.type()}]`, msg.text().slice(0, 400));
  });
  page.on("pageerror", (err) => console.warn("[pageerror]", err.message.slice(0, 400)));
  await page.goto(process.env.PEEK_PATH ?? "/", { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  for (const name of (process.env.PEEK_CLICK ?? "").split("|").filter(Boolean)) {
    await page.getByRole("button", { name, exact: true }).first().click();
    await page.waitForTimeout(500);
  }
  await page.screenshot({
    path: process.env.PEEK_OUT ?? "peek.png",
    fullPage: process.env.PEEK_FULL === "1",
  });
  await context.close();
});
