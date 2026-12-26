/**
 * Support code for the Discover and plan-page specs (W1.5). Everything here talks to the LOCAL Supabase stack
 * the way a user does: test-OTP sign-in (`+923000000001`..`05`, code 123456) and plain RLS-protected writes.
 * No service-role key is used anywhere. When the shared `e2e/fixtures/auth.ts` lands, sign-in can move there.
 *
 * Specs are skipped unless E2E_SUPABASE is set (the CI e2e job has no database yet).
 */
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { BrowserContext } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const SUPABASE_ENABLED = Boolean(process.env.E2E_SUPABASE);
export const SKIP_REASON = "needs the local Supabase stack: start it and set E2E_SUPABASE=1";

export const TEST_OTP = "123456";
export const USERS = {
  male: "+923000000001",
  female: "+923000000002",
  admin: "+923000000003",
  femaleHost: "+923000000004",
  maleHost: "+923000000005",
} as const;

export type UserKey = keyof typeof USERS;

const here = dirname(fileURLToPath(import.meta.url));

/** Public Supabase settings: env first, then apps/web/.env.local (the same file `next start` reads). */
export function supabaseConfig(): { url: string; key: string } {
  let url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  let key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const envFile = resolve(here, "../../../apps/web/.env.local");
  if ((!url || !key) && existsSync(envFile)) {
    const values = Object.fromEntries(
      readFileSync(envFile, "utf8")
        .split(/\r?\n/)
        .map((line) => /^([A-Z0-9_]+)=(.*)$/.exec(line))
        .filter((m): m is RegExpExecArray => m !== null)
        .map((m) => [m[1], m[2]!.trim()]),
    );
    url ||= values.NEXT_PUBLIC_SUPABASE_URL;
    key ||= values.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || values.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  }
  if (!url || !key)
    throw new Error(
      "Set NEXT_PUBLIC_SUPABASE_URL and the publishable key (or apps/web/.env.local).",
    );
  return { url, key };
}

type SetCookie = { name: string; value: string; options: { maxAge?: number } };

export interface Session {
  phone: string;
  /** supabase-js client acting as this user (RLS applies). */
  client: SupabaseClient;
  userId: string;
  /** The @supabase/ssr auth cookies the web app expects. */
  cookies: SetCookie[];
  expiresAt: number;
}

// Sessions are cached in memory and on disk for the JWT's lifetime: the local Auth rate-limits
// sign-ins (30 per 5 minutes per IP) and every worker, spec file and parallel agent shares it.
const CACHE_FILE = join(tmpdir(), "mahol-w15-e2e-sessions.json");
const memory = new Map<string, Session>();

/**
 * Cache entries are per Supabase project AND phone. A key of only the phone number reused sessions
 * minted by another local stack (other worktree, other port) or from before a `db reset`; the app then
 * saw an unknown session and every spec bounced to /sign-in until the tokens expired (up to an hour).
 */
const cacheKey = (phone: string) => `${supabaseConfig().url}#${phone}`;

type Stored = {
  cookies: SetCookie[];
  accessToken: string;
  refreshToken: string;
  userId: string;
  expiresAt: number;
};

function readStored(): Record<string, Stored> {
  try {
    return JSON.parse(readFileSync(CACHE_FILE, "utf8")) as Record<string, Stored>;
  } catch {
    return {};
  }
}

async function clientFor(stored: Stored, phone: string): Promise<Session> {
  const { url, key } = supabaseConfig();
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${stored.accessToken}` } },
  });
  return {
    phone,
    client,
    userId: stored.userId,
    cookies: stored.cookies,
    expiresAt: stored.expiresAt,
  };
}

/** Forgets this process's in-memory sessions (the on-disk cache stays). For the session-cache spec only. */
export function clearSessionMemory(): void {
  memory.clear();
}

/** Where the on-disk session cache lives (shared by every worker and spec file). */
export const SESSION_CACHE_FILE = CACHE_FILE;

const acceptedTerms = new Set<string>();

/** What the consent screen's button does, as the client's own user (no service role). */
async function acceptCurrentTerms(client: SupabaseClient): Promise<void> {
  const version = await client.rpc("get_legal_version");
  const current = (version.data as { version: string }[] | null)?.[0]?.version;
  if (version.error || !current) throw version.error ?? new Error("no legal version");
  const { error } = await client.rpc("accept_legal_terms", { p_version: current, p_locale: "en" });
  if (error) throw error;
}

/**
 * Sign in as one of the seeded test users (cached until shortly before the token expires). Nobody
 * reaches a signed-in page without accepting the current terms (Phase 2.5, G4), so the user accepts
 * them once per process with their own session, the way the consent screen does.
 */
export async function signIn(user: UserKey): Promise<Session> {
  const session = await signInSession(user);
  if (!acceptedTerms.has(session.userId)) {
    await acceptCurrentTerms(session.client);
    acceptedTerms.add(session.userId);
  }
  return session;
}

async function signInSession(user: UserKey): Promise<Session> {
  const phone = USERS[user];
  const soon = Date.now() / 1000 + 300;

  const key = cacheKey(phone);
  const cached = memory.get(key);
  if (cached && cached.expiresAt > soon) return cached;

  const stored = readStored()[key];
  if (stored && stored.expiresAt > soon) {
    const session = await clientFor(stored, phone);
    // A token can look valid (right project, not expired) and still name a user that no longer exists: after
    // `supabase db reset`, or a recreated test user. The app then bounces every page to /sign-in and specs fail
    // far from the cause ("waiting for React to hydrate"). Ask Auth once and sign in again if it says no.
    const alive = await session.client.auth.getUser(stored.accessToken);
    if (!alive.error) {
      memory.set(key, session);
      return session;
    }
  }

  const { url, key: publishableKey } = supabaseConfig();
  const captured: SetCookie[] = [];
  const ssr = createServerClient(url, publishableKey, {
    cookies: {
      getAll: () => [],
      setAll: (list) => {
        captured.splice(
          0,
          captured.length,
          ...list.map(({ name, value, options }) => ({ name, value, options })),
        );
      },
    },
  });
  // The local Auth allows one code per phone every 5 s, and other specs sign in as the same users.
  let sent = await ssr.auth.signInWithOtp({ phone });
  for (let attempt = 1; sent.error?.status === 429 && attempt < 6; attempt++) {
    await new Promise((r) => setTimeout(r, 5_500));
    sent = await ssr.auth.signInWithOtp({ phone });
  }
  if (sent.error) throw sent.error;
  const verified = await ssr.auth.verifyOtp({ phone, token: TEST_OTP, type: "sms" });
  if (verified.error || !verified.data.session) throw verified.error ?? new Error("no session");
  const { session } = verified.data;

  const entry: Stored = {
    cookies: captured,
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    userId: session.user.id,
    expiresAt: session.expires_at ?? Math.floor(Date.now() / 1000) + 3600,
  };
  try {
    writeFileSync(CACHE_FILE, JSON.stringify({ ...readStored(), [key]: entry }));
  } catch {
    // A cache that can't be written only costs another sign-in.
  }
  const result = await clientFor(entry, phone);
  memory.set(key, result);
  return result;
}

/** Puts the user's auth cookies in the browser context, so pages are rendered as that user. */
export async function loginInBrowser(context: BrowserContext, session: Session, baseURL: string) {
  const { hostname } = new URL(baseURL);
  await context.addCookies(
    session.cookies.map((c) => ({
      name: c.name,
      value: c.value,
      domain: hostname,
      path: "/",
      httpOnly: false,
      secure: false,
      sameSite: "Lax" as const,
      expires: Math.floor(Date.now() / 1000) + (c.options.maxAge ?? 3600),
    })),
  );
}

// -- test data -------------------------------------------------------------------------------------------

export const unique = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export interface Category {
  id: string;
  slug: string;
  name_en: string;
}

export async function liveCategories(client: SupabaseClient): Promise<Category[]> {
  const { data, error } = await client
    .from("categories")
    .select("id, slug, name_en")
    .eq("is_live", true)
    .order("sort");
  if (error) throw error;
  return data as Category[];
}

export interface TestCity {
  id: string;
  slug: string;
  name: string;
}

/** A live city of our own (admin only), so a spec's data is not mixed with the demo seed. */
export async function createCity(admin: Session): Promise<TestCity> {
  const slug = unique("e2e");
  const name = `E2E ${slug.slice(4)}`;
  const { data, error } = await admin.client
    .from("cities")
    .insert({ slug, name_en: name, name_ur: name, is_live: true })
    .select("id")
    .single();
  if (error) throw error;
  return { id: data.id as string, slug, name };
}

/** What setup helpers need from a user: a client acting as them and their id (a fresh user has no cookies). */
export type Actor = Pick<Session, "client" | "userId">;

export interface PlanInput {
  host: Actor;
  cityId: string;
  categoryId: string;
  title: string;
  startsAt: Date;
  audience?: "family" | "women_only" | "men_only";
  joinMode?: "open" | "approval";
  capacity?: number;
  costPkr?: number;
  area?: string;
  description?: string;
  meetingPoint?: string;
  mapsUrl?: string;
}

/** Publishes a plan as its host (plain insert; RLS and triggers apply) and returns its id. */
export async function createPlan(input: PlanInput): Promise<string> {
  const { host } = input;
  const { data, error } = await host.client
    .from("plans")
    .insert({
      host_id: host.userId,
      city_id: input.cityId,
      category_id: input.categoryId,
      title: input.title,
      description: input.description ?? null,
      starts_at: input.startsAt.toISOString(),
      ends_at: new Date(input.startsAt.getTime() + 3 * 3600_000).toISOString(),
      area_name: input.area ?? "F-7 Markaz",
      capacity: input.capacity ?? 6,
      cost_per_person_pkr: input.costPkr ?? 0,
      audience: input.audience ?? "family",
      join_mode: input.joinMode ?? "approval",
      status: "published",
    })
    .select("id")
    .single();
  if (error) throw error;
  const id = data.id as string;

  if (input.meetingPoint || input.mapsUrl) {
    const { error: privateError } = await host.client.from("plan_private").insert({
      plan_id: id,
      meeting_point_text: input.meetingPoint ?? null,
      maps_url: input.mapsUrl ?? null,
    });
    if (privateError) throw privateError;
  }
  return id;
}

/** `join_plan` as the given user (used to set a plan up: fill it, put someone on the waitlist). */
export async function joinAs(session: Pick<Session, "client">, planId: string) {
  const { data, error } = await session.client.rpc("join_plan", { p_plan_id: planId });
  if (error) throw error;
  return data as { id: string; status: string };
}

/** `decide_request` as the host. */
export async function decideAs(host: Pick<Session, "client">, memberId: string, approve: boolean) {
  const { error } = await host.client.rpc("decide_request", {
    p_member_id: memberId,
    p_approve: approve,
  });
  if (error) throw error;
}

export const daysFromNow = (days: number, hour = 0) =>
  new Date(Date.now() + days * 86_400_000 + hour * 3_600_000);

/** Removes what a spec created. Admin deletes (RLS allows it); plans first, then the city. */
export async function cleanup(admin: Session, planIds: string[], cityId?: string) {
  if (planIds.length) await admin.client.from("plans").delete().in("id", planIds);
  if (cityId) await admin.client.from("cities").delete().eq("id", cityId);
}

/**
 * Removes a throwaway city (admin). Call it AFTER the people who live in it are gone: profiles.city_id is
 * ON DELETE RESTRICT, so deleting it earlier fails and leaves the city behind on a persistent local stack,
 * where it later breaks the pgTAP `cities` assertions. Fails loudly instead of leaking.
 */
export async function removeCity(admin: Session, cityId: string | undefined) {
  if (!cityId) return;
  const { error } = await admin.client.from("cities").delete().eq("id", cityId);
  if (error) throw new Error(`could not remove the test city: ${error.message}`);
}

/** The first live city with this slug (the demo seed has islamabad, lahore and peshawar). */
export async function cityBySlug(client: SupabaseClient, slug: string): Promise<TestCity> {
  const { data, error } = await client
    .from("cities")
    .select("id, slug, name_en")
    .eq("slug", slug)
    .single();
  if (error) throw error;
  return { id: data.id as string, slug, name: data.name_en as string };
}
