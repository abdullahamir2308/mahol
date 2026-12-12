import { expect, type Locator } from "@playwright/test";

/**
 * Waits until React has attached to the element (the page is interactive). A click before that is lost
 * on a server-rendered page. Preferred over `networkidle`, which never settles while `next/link`
 * prefetches or retries a route.
 */
export async function hydrated(locator: Locator): Promise<void> {
  await expect
    .poll(
      () => locator.evaluate((el) => Object.keys(el).some((key) => key.startsWith("__reactProps"))),
      {
        message: "waiting for React to hydrate the element",
      },
    )
    .toBe(true);
}
