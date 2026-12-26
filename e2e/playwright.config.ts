import { defineConfig, devices } from "@playwright/test";

// Local and CI: start the production build (`next start`) and test it.
// Against a deployed URL (staging smoke, docs/ops.md §7.3): set E2E_BASE_URL and no server starts.
const port = Number(process.env.E2E_PORT ?? 3100);
const externalUrl = process.env.E2E_BASE_URL;
const baseURL = externalUrl ?? `http://localhost:${port}`;

// A second server of the same build with sign-up closed (public_signup off), for the
// invite-only specs (`*.signup-closed.spec.ts`). Local runs only, not against a deployed URL.
const closedPort = port + 1;
const closedURL = `http://localhost:${closedPort}`;
const CLOSED_SPECS = /\.signup-closed\.spec\.ts$/;

// A third one with the Google button (a client id Google doesn't know; the spec plays Google's script).
const googlePort = port + 2;
const googleURL = `http://localhost:${googlePort}`;
const GOOGLE_SPECS = /\.google\.spec\.ts$/;
const GOOGLE_CLIENT_ID = "mahol-local-test.apps.googleusercontent.com";

// Specs that change settings of the whole database (sign-up closed, the day's limit). They run alone, after
// everything else.
const SETTINGS_SPECS = /\.settings\.spec\.ts$/;

const server = (serverPort: number, env?: Record<string, string>) => ({
  command: `pnpm --filter @mahol/web exec next start --port ${serverPort}`,
  url: `http://localhost:${serverPort}/api/health`,
  reuseExistingServer: !process.env.CI,
  timeout: 60_000,
  ...(env ? { env } : {}),
});

export default defineConfig({
  testDir: "./specs",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // Server actions hit a real database and the machine is often busy (shared runner, other agents'
  // builds): a 5 s assertion budget was the main source of local flakes. Failures still surface in 10 s.
  expect: { timeout: 10_000 },
  // CI picks its own count; set E2E_WORKERS=2 on a loaded laptop.
  workers: process.env.E2E_WORKERS ? Number(process.env.E2E_WORKERS) : undefined,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
    // Lets staging smoke tests through Vercel Deployment Protection (secret lives in the environment).
    extraHTTPHeaders: process.env.VERCEL_AUTOMATION_BYPASS_SECRET
      ? { "x-vercel-protection-bypass": process.env.VERCEL_AUTOMATION_BYPASS_SECRET }
      : undefined,
    // Staging smoke with the Turnstile bypass (fixtures/auth.ts allowSmokeSignIn): the header is added
    // by page.route, which can't see requests a service worker handles, so the PWA worker is blocked.
    serviceWorkers: externalUrl && process.env.SMOKE_BYPASS_SECRET ? "block" : "allow",
  },
  // Mobile first (docs/00-overview.md §3.2): every spec runs on a Pixel 5 profile.
  projects: [
    {
      name: "mobile-chrome",
      use: { ...devices["Pixel 5"] },
      testIgnore: [CLOSED_SPECS, GOOGLE_SPECS, SETTINGS_SPECS],
    },
    ...(externalUrl
      ? []
      : [
          {
            name: "mobile-chrome-signup-closed",
            use: { ...devices["Pixel 5"], baseURL: closedURL },
            testMatch: CLOSED_SPECS,
          },
          {
            name: "mobile-chrome-google",
            use: { ...devices["Pixel 5"], baseURL: googleURL },
            testMatch: GOOGLE_SPECS,
          },
          {
            name: "mobile-chrome-settings",
            use: { ...devices["Pixel 5"], baseURL: googleURL },
            testMatch: SETTINGS_SPECS,
            fullyParallel: false,
            dependencies: ["mobile-chrome", "mobile-chrome-signup-closed", "mobile-chrome-google"],
          },
        ]),
  ],
  webServer: externalUrl
    ? undefined
    : [
        server(port),
        server(closedPort, { FLAG_OVERRIDES: '{"public_signup":false}' }),
        server(googlePort, { NEXT_PUBLIC_GOOGLE_CLIENT_ID: GOOGLE_CLIENT_ID }),
      ],
});
