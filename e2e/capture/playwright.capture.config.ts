import { defineConfig } from "@playwright/test";

/**
 * Screenshot capture for design reviews (docs/design-refs/after/). Not part of the e2e suite:
 *   E2E_SUPABASE=1 CAPTURE_URL=http://localhost:3120 pnpm --filter @mahol/e2e exec \
 *     playwright test -c capture/playwright.capture.config.ts
 * Needs a running app (CAPTURE_URL) against the local stack with the demo seed.
 */
export default defineConfig({
  testDir: ".",
  testMatch: /.*\.capture\.ts$/,
  timeout: 120_000,
  workers: 1,
  reporter: "list",
  use: { baseURL: process.env.CAPTURE_URL ?? "http://localhost:3120" },
});
