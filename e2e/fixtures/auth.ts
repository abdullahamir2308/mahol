/**
 * Auth fixtures for Playwright (W1.4). Reuse these in every spec that needs a signed-in user.
 *
 *   await signInAs(page, 1);                       // real UI: /sign-in -> phone -> OTP 123456
 *   await signInAs(page, 1, { next: "/p/<id>" });  // and come back to a deep link
 *   await signInWithApi(page.context(), 2);        // fast: session cookies only, no UI
 *   const user = await createFreshUser();           // brand-new, not onboarded (delete it after)
 *   const { phone, national } = await claimFreshSignupPhone(); // real UI sign-up (+92300000009x)
 *
 * Test users (supabase/seed.sql, all onboarded): 1 male, 2 female, 3 admin (male),
 * 4 female verified host, 5 male verified host. OTP is always 123456; no SMS is sent.
 *
 * Terms (Phase 2.5, G4): nobody reaches a signed-in page without accepting the current version. The
 * seeded users have never done that, so every helper that signs a user in accepts it the way a person
 * would: `signInAs` ticks the box on the consent screen when it appears (also on a deployed URL), and
 * the API helpers call `accept_legal_terms` with the user's own session. The gate itself is tested
 * in specs/consent.spec.ts with accounts that do NOT accept (`{ acceptTerms: false }`).
 *
 * Shared local stack: Supabase Auth allows one code per phone every 5 s and ~30 sign-ins per
 * 5 min per IP. The helpers retry on the 5 s limit, and `signInWithApi` caches one session per
 * test user per worker. Do NOT sign out inside a cached API session (use `{ fresh: true }` or the
 * UI variant): signing out revokes it for every test in the worker.
 */
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { randomBytes, randomInt } from "node:crypto";
import { hydrated } from "../specs/_w15/hydration";
import { adminClient, localSupabase, REMOTE_TARGET } from "./supabase";

export const TEST_OTP = "123456";
/** Staff numbers can have a secret code on staging (docs/runbooks/deploy.md, "Staging demo data"). */
const codeFor = (index: TestUserIndex): string =>
  (REMOTE_TARGET && TEST_USERS[index].role === "admin" && process.env.STAGING_STAFF_OTP) ||
  TEST_OTP;

export const TEST_USERS = {
  1: { phone: "+923000000001", national: "3000000001", gender: "male", role: "user" },
  2: { phone: "+923000000002", national: "3000000002", gender: "female", role: "user" },
  3: { phone: "+923000000003", national: "3000000003", gender: "male", role: "admin" },
  4: { phone: "+923000000004", national: "3000000004", gender: "female", role: "host" },
  5: { phone: "+923000000005", national: "3000000005", gender: "male", role: "host" },
} as const;

export type TestUserIndex = keyof typeof TEST_USERS;

const RATE_LIMIT_WAIT_MS = 5_500;
const MAX_ATTEMPTS = 6;

type Cookie = Parameters<BrowserContext["addCookies"]>[0][number];

function baseUrl(): string {
  const fromProject = test.info().project.use.baseURL;
  return (
    fromProject ?? process.env.E2E_BASE_URL ?? `http://localhost:${process.env.E2E_PORT ?? 3100}`
  );
}

export function signInUrl(next?: string): string {
  return next ? `/sign-in?next=${encodeURIComponent(next)}` : "/sign-in";
}

// ---------------------------------------------------------------------------------------------
// Staging smoke: Turnstile bypass (apps/web/lib/auth-smoke.ts, DECISIONS 2026-12-21)
// ---------------------------------------------------------------------------------------------

/** Header the staging server accepts instead of a Turnstile token (APP_ENV=staging only). */
export const SMOKE_HEADER = "x-mahol-smoke";
const SMOKE_SECRET = process.env.SMOKE_BYPASS_SECRET ?? "";
export const SMOKE_SKIP_REASON =
  "signing in on a deployed URL needs SMOKE_BYPASS_SECRET (32+ characters; a real Turnstile widget can't be solved)";
const SMOKE_PATHS = new Set(["/sign-in", "/auth/otp"]);

/**
 * Before opening /sign-in on a deployed URL: adds the smoke header to the sign-in page and the OTP
 * request on that origin only (never to Supabase, Cloudflare or analytics), so the page renders no
 * widget and the route skips Turnstile. Skips the test when the secret is not configured. A no-op
 * locally (Cloudflare's test keys pass there).
 */
export async function allowSmokeSignIn(page: Page): Promise<void> {
  if (!REMOTE_TARGET) return;
  // The server ignores secrets under 32 characters, so skip rather than fail on a short one.
  test.skip(SMOKE_SECRET.length < 32, SMOKE_SKIP_REASON);
  const origin = new URL(baseUrl()).origin;
  await page.route(
    (url) => url.origin === origin && SMOKE_PATHS.has(url.pathname),
    (route) =>
      route.continue({ headers: { ...route.request().headers(), [SMOKE_HEADER]: SMOKE_SECRET } }),
  );
}

/** Opens /sign-in (with the staging smoke header on a deployed URL). */
export async function openSignIn(page: Page, next?: string): Promise<void> {
  await allowSmokeSignIn(page);
  await page.goto(signInUrl(next));
}

// ---------------------------------------------------------------------------------------------
// UI flow
// ---------------------------------------------------------------------------------------------

/**
 * On /sign-in: shows the phone form. Where codes by e-mail or Google are on too (locally: e-mail), it is
 * behind "Use a phone number". A click before the page is interactive does nothing, so it is repeated.
 */
export async function openPhoneForm(page: Page): Promise<void> {
  const phone = page.locator('input[name="phone"]');
  const usePhone = page.getByTestId("use-phone");
  await expect(phone.or(usePhone)).toBeVisible({ timeout: 15_000 });
  await expect(async () => {
    if (!(await phone.isVisible())) await usePhone.click({ timeout: 1_000 });
    await expect(phone).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}

/**
 * On /sign-in: types the national number and sends the code. Waits out the per-phone 5 s limit
 * when another test (or agent) just asked for a code for the same number.
 */
export async function requestCodeViaUi(page: Page, national: string): Promise<void> {
  const phone = page.locator('input[name="phone"]');
  const code = page.locator('input[name="code"]');
  const fieldError = page.locator('#main form [role="alert"]');
  await openPhoneForm(page);
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    await phone.fill(national);
    await page.locator('#main form button[type="submit"]').click();
    await expect(code.or(fieldError)).toBeVisible({ timeout: 15_000 });
    if (await code.isVisible()) return;
    await page.waitForTimeout(RATE_LIMIT_WAIT_MS);
  }
  throw new Error(`Could not request an OTP for ${national} (still rate limited)`);
}

/** Types the code; the form submits itself on the 6th digit. */
export async function enterCodeViaUi(page: Page, code: string = TEST_OTP): Promise<void> {
  await page.locator('input[name="code"]').fill(code);
}

/**
 * Accepts the current terms as the client's own user (what the consent screen's button does).
 * Idempotent: accepting the same version twice is harmless.
 */
export async function acceptCurrentTerms(client: SupabaseClient, locale: "en" | "ur" = "en") {
  const version = await client.rpc("get_legal_version");
  const current = (version.data as { version: string }[] | null)?.[0]?.version;
  if (version.error || !current) throw version.error ?? new Error("no legal version");
  const { error } = await client.rpc("accept_legal_terms", {
    p_version: current,
    p_locale: locale,
  });
  if (error) throw error;
}

/**
 * If the app answered with the one-time acceptance screen (`/consent`), ticks the box and accepts, then
 * waits until the page left it. A no-op for anyone who already accepted. Works on a deployed URL too.
 */
export async function acceptConsentIfAsked(page: Page): Promise<void> {
  if (new URL(page.url()).pathname !== "/consent") return;
  await page.getByTestId("terms-checkbox").check();
  await page.getByTestId("consent-form").locator('button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname !== "/consent", { timeout: 20_000 });
}

/**
 * Signs in through the real UI with the test OTP and waits until the app has left the auth pages
 * (Discover by default, `next` when given, or onboarding for unfinished profiles). A returning user
 * who has not accepted the current terms is taken through the consent screen first.
 */
export async function signInAs(
  page: Page,
  index: TestUserIndex,
  options: { next?: string } = {},
): Promise<void> {
  await openSignIn(page, options.next);
  await requestCodeViaUi(page, TEST_USERS[index].national);
  await enterCodeViaUi(page, codeFor(index));
  await page.waitForURL(
    (url) => !url.pathname.startsWith("/sign-in") && !url.pathname.startsWith("/auth/"),
    { timeout: 20_000 },
  );
  await acceptConsentIfAsked(page);
}

export interface OnboardingAnswers {
  firstName?: string;
  lastInitial?: string;
  gender?: "female" | "male";
  /** Name or other spelling to search for in the city picker. Default Lahore. */
  city?: string;
}

/** Opens the city picker from its button, searches, and takes the first match. */
export async function chooseCity(trigger: Locator, search: string): Promise<void> {
  const page = trigger.page();
  await hydrated(trigger);
  await trigger.click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("combobox").fill(search);
  await sheet.getByRole("option").first().click();
  await expect(sheet).toBeHidden();
}

/** Answers every S3 onboarding question with valid answers (a city, first three interests). Does not submit. */
export async function fillOnboardingViaUi(
  page: Page,
  answers: OnboardingAnswers = {},
): Promise<void> {
  const gender = answers.gender ?? "female";
  await page.locator("#onb-isAdult button").nth(0).click(); // "Yes, I am 18 or older"
  await page.locator("#onb-firstName").fill(answers.firstName ?? "Sana");
  await page.locator("#onb-lastInitial").fill(answers.lastInitial ?? "K");
  await page
    .locator("#onb-gender button")
    .nth(gender === "female" ? 0 : 1)
    .click();
  await chooseCity(page.locator("#onb-cityId"), answers.city ?? "Lahore");
  await page.getByTestId("pakistan-checkbox").check();
  const interests = page.locator("#onb-interestIds button");
  for (let i = 0; i < 3; i++) await interests.nth(i).click();
}

/**
 * Fills and submits S3 onboarding with valid answers. The terms box is required and never pre-ticked
 * (Phase 2.5, G4), so a person ticks it before sending; use `fillOnboardingViaUi` to test the box itself.
 */
export async function completeOnboardingViaUi(
  page: Page,
  answers: OnboardingAnswers = {},
): Promise<void> {
  await fillOnboardingViaUi(page, answers);
  await page.getByTestId("terms-checkbox").check();
  await page.locator('#main form button[type="submit"]').click();
}

// ---------------------------------------------------------------------------------------------
// API flow (fast): real Supabase sessions written as @supabase/ssr cookies
// ---------------------------------------------------------------------------------------------

/**
 * Runs `signIn` on a cookie-backed client and returns the auth cookies it wrote. `afterSignIn` runs
 * on the same client once signed in (the user's own session), before the cookies are handed out.
 */
async function sessionCookies(
  signIn: (client: SupabaseClient) => Promise<{ error: unknown }>,
  afterSignIn?: (client: SupabaseClient) => Promise<void>,
): Promise<Cookie[]> {
  const { url, publishableKey } = localSupabase();
  const jar = new Map<string, string>();
  const client = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => {
        for (const { name, value } of cookies) {
          if (value) jar.set(name, value);
          else jar.delete(name);
        }
      },
    },
  });
  const { error } = await signIn(client as unknown as SupabaseClient);
  if (error) throw error instanceof Error ? error : new Error(JSON.stringify(error));
  await afterSignIn?.(client as unknown as SupabaseClient);
  const expires = Math.floor(Date.now() / 1000) + 55 * 60;
  return [...jar].map(([name, value]) => ({
    name,
    value,
    url: baseUrl(),
    sameSite: "Lax" as const,
    expires,
  }));
}

async function otpSession(index: TestUserIndex): Promise<Cookie[]> {
  const { phone } = TEST_USERS[index];
  return sessionCookies(
    async (client) => {
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const { error } = await client.auth.signInWithOtp({ phone });
        if (!error) break;
        if ((error as { status?: number }).status !== 429 || attempt === MAX_ATTEMPTS) {
          return { error };
        }
        await new Promise((r) => setTimeout(r, RATE_LIMIT_WAIT_MS));
      }
      return client.auth.verifyOtp({ phone, token: TEST_OTP, type: "sms" });
    },
    (client) => acceptCurrentTerms(client),
  );
}

const workerSessions = new Map<TestUserIndex, { cookies: Cookie[]; at: number }>();
const SESSION_REUSE_MS = 40 * 60 * 1000; // access tokens live 60 min locally

/**
 * Signs a seeded test user in without the UI by adding real session cookies to the context.
 * Sessions are cached per worker; pass `{ fresh: true }` for a session of your own.
 */
export async function signInWithApi(
  context: BrowserContext,
  index: TestUserIndex,
  options: { fresh?: boolean } = {},
): Promise<void> {
  const cached = workerSessions.get(index);
  let cookies: Cookie[];
  if (!options.fresh && cached && Date.now() - cached.at < SESSION_REUSE_MS) {
    cookies = cached.cookies.map((c) => ({ ...c, url: baseUrl() }));
  } else {
    cookies = await otpSession(index);
    if (!options.fresh) workerSessions.set(index, { cookies, at: Date.now() });
  }
  await context.addCookies(cookies);
}

// ---------------------------------------------------------------------------------------------
// Fresh users (new accounts, not onboarded)
// ---------------------------------------------------------------------------------------------

export interface FreshUser {
  id: string;
  /** E.164, e.g. +923991234567 (outside the seeded/test range). */
  phone: string;
  /** What a person types into the phone field. */
  national: string;
  password: string;
}

/**
 * Creates a brand-new account whose profile is empty (as after a first sign-up). Local Supabase can
 * only text-verify the test numbers, so these fresh users get a password for API sign-in. For a
 * sign-up through the real UI use `claimFreshSignupPhone` instead.
 * Always `await deleteFreshUser(user)` in a finally block (the stack is shared).
 */
export async function createFreshUser(locale: "en" | "ur" = "en"): Promise<FreshUser> {
  const national = `399${String(randomInt(0, 10_000_000)).padStart(7, "0")}`;
  const phone = `+92${national}`;
  const password = randomBytes(18).toString("base64url");
  const { data, error } = await adminClient().auth.admin.createUser({
    phone,
    password,
    phone_confirm: true,
    user_metadata: { locale, e2e: true },
  });
  if (error || !data.user) throw error ?? new Error("createUser returned no user");
  return { id: data.user.id, phone, national, password };
}

export async function deleteFreshUser(user: FreshUser | undefined): Promise<void> {
  if (user) await deleteAccount(user.id);
}

/**
 * Deletes an account and fails loudly if it can't. The profile goes first, as service role: Auth's
 * own delete cascades through guard triggers that call private.is_api_role(), which
 * supabase_auth_admin may not execute, so deleting an onboarded user straight through the Auth admin
 * API fails ("Database error deleting user"). A silent failure left onboarded accounts on the
 * reserved sign-up numbers, and the next test on that number skipped onboarding.
 */
async function deleteAccount(id: string): Promise<void> {
  const admin = adminClient();
  const profile = await admin.from("profiles").delete().eq("id", id);
  if (profile.error) throw new Error(`could not delete profile ${id}: ${profile.error.message}`);
  const { error } = await admin.auth.admin.deleteUser(id);
  if (error) throw new Error(`could not delete user ${id}: ${error.message}`);
}

/**
 * Session cookies for a fresh user (password grant), without the UI. The user accepts the current
 * terms first, like everyone the other specs sign in; pass `{ acceptTerms: false }` to test what a
 * person who has not accepted them sees.
 */
export async function signInFreshWithApi(
  context: BrowserContext,
  user: FreshUser,
  options: { acceptTerms?: boolean } = {},
): Promise<void> {
  const cookies = await sessionCookies(
    (client) => client.auth.signInWithPassword({ phone: user.phone, password: user.password }),
    options.acceptTerms === false ? undefined : (client) => acceptCurrentTerms(client),
  );
  await context.addCookies(cookies);
}

// ---------------------------------------------------------------------------------------------
// Fresh sign-up through the real UI (reserved test numbers, no seed rows)
// ---------------------------------------------------------------------------------------------

/**
 * +923000000091..93: test OTP numbers with NO seed rows (supabase/config.jsonc, supabase/README.md),
 * so signing in with one creates a brand-new account, exactly like a first-time user.
 */
export const FRESH_SIGNUP_PHONES = ["+923000000091", "+923000000092", "+923000000093"] as const;

/** auth.users id for a phone number, if an account exists. */
export async function findUserIdByPhone(phone: string): Promise<string | undefined> {
  const digits = phone.replace(/^\+/, "");
  const admin = adminClient();
  const perPage = 200;
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    const hit = data.users.find((u) => u.phone === digits);
    if (hit) return hit.id;
    if (data.users.length < perPage) return undefined;
  }
  return undefined;
}

/** Deletes the account for a phone number (profile and interests cascade). No-op if none. */
export async function deleteUserByPhone(phone: string): Promise<void> {
  const id = await findUserIdByPhone(phone);
  if (id) await deleteAccount(id);
}

/**
 * Picks a reserved fresh-signup number for this test (spread over workers) and removes any account
 * a crashed earlier run left behind. Sign up with it through the real UI (`requestCodeViaUi` +
 * `enterCodeViaUi`), and `await deleteUserByPhone(phone)` in a finally block.
 * Needs `public_signup` on for the server under test (CI sets FLAG_OVERRIDES).
 */
export async function claimFreshSignupPhone(): Promise<{ phone: string; national: string }> {
  const info = test.info();
  const phone =
    FRESH_SIGNUP_PHONES[(info.parallelIndex + info.retry) % FRESH_SIGNUP_PHONES.length]!;
  await deleteUserByPhone(phone);
  return { phone, national: phone.slice(3) };
}
