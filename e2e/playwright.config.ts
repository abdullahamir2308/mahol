import { defineConfig, devices } from "@playwright/test";

// Local and CI: start the production build (`next start`) and test it.
// Against a deployed URL (staging smoke, docs/ops.md §7.3): set E2E_BASE_URL and no server starts.
const port = Number(process.env.E2E_PORT ?? 3100);
const externalUrl = process.env.E2E_BASE_URL;
const baseURL = externalUrl ?? `http://localhost:${port}`;

export default defineConfig({
  testDir: "./specs",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
    // Lets staging smoke tests through Vercel Deployment Protection (secret lives in the environment).
    extraHTTPHeaders: process.env.VERCEL_AUTOMATION_BYPASS_SECRET
      ? { "x-vercel-protection-bypass": process.env.VERCEL_AUTOMATION_BYPASS_SECRET }
      : undefined,
  },
  // Mobile first (docs/00-overview.md §3.2): every spec runs on a Pixel 5 profile.
  projects: [{ name: "mobile-chrome", use: { ...devices["Pixel 5"] } }],
  webServer: externalUrl
    ? undefined
    : {
        command: `pnpm --filter @mahol/web exec next start --port ${port}`,
        url: `${baseURL}/api/health`,
        reuseExistingServer: !process.env.CI,
        timeout: 60_000,
      },
});
