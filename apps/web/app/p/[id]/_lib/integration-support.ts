/**
 * Helpers for the integration tests that run against the LOCAL Supabase stack (E2E_SUPABASE=1).
 * Sign in with the seeded test numbers (code 123456) and write data as real users, so RLS applies.
 * Never uses a service-role key. Sessions are shared between the test files through small files in the
 * temp dir (see "Shared sessions" below): the local Auth rate-limits sign-ins.
 */
import type { Database, MaholClient } from "@mahol/db";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const INTEGRATION = Boolean(process.env.E2E_SUPABASE);

export const PHONES = {
  male: "+923000000001",
  female: "+923000000002",
  admin: "+923000000003",
  femaleHost: "+923000000004",
  maleHost: "+923000000005",
} as const;
export type UserKey = keyof typeof PHONES;

/** Fills process.env from apps/web/.env.local when the variables are not already set. */
function loadEnv() {
  const file = resolve(__dirname, "../../../../.env.local");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.trim();
  }
}
loadEnv();

const url = () => process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = () =>
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export interface TestUser {
  client: MaholClient;
  id: string;
}

// ---------------------------------------------------------------------------------------------
// Shared sessions
// ---------------------------------------------------------------------------------------------
// Every integration file signs in as the same few seeded users, and Vitest runs the files at the same
// time. The local Auth sends one code per phone every 4 seconds (it answers 429 in between), so files
// that start together used to queue behind each other, 5.5 s a turn, and the last ones ran into the
// 10 s hook timeout. A file that signs a number in now leaves the session in a file in the temp dir;
// the others use it, and one that is told to wait looks there first. The key holds the Supabase URL,
// so another stack (other worktree or port) never picks up these tokens. The Playwright specs keep
// their own cache, which stores cookies and refresh tokens too.
type Stored = { accessToken: string; userId: string; expiresAt: number };

const cacheFile = (phone: string) =>
  join(
    tmpdir(),
    `mahol-integration-session-${createHash("sha1").update(`${url()}#${phone}`).digest("hex").slice(0, 16)}.json`,
  );

/** A saved session that is good for at least five more minutes, or null. */
function cached(phone: string): Stored | null {
  try {
    const entry = JSON.parse(readFileSync(cacheFile(phone), "utf8")) as Partial<Stored>;
    if (
      typeof entry.accessToken === "string" &&
      typeof entry.userId === "string" &&
      typeof entry.expiresAt === "number" &&
      entry.expiresAt > Date.now() / 1000 + 300
    ) {
      return entry as Stored;
    }
  } catch {
    // no file yet, or one that is half written: sign in instead
  }
  return null;
}

function remember(phone: string, entry: Stored): void {
  try {
    const file = cacheFile(phone);
    const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    writeFileSync(temp, JSON.stringify(entry));
    renameSync(temp, file); // readers never see a half-written file
  } catch {
    // sharing is an optimisation: a failed write only means the next file signs in itself
  }
}

/** Polls for a session another file is creating for this number; null when none shows up in time. */
async function waitForSession(phone: string, ms: number): Promise<Stored | null> {
  for (let waited = 0; waited < ms; waited += 200) {
    const hit = cached(phone);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 200));
  }
  return cached(phone);
}

function clientFor(accessToken: string): MaholClient {
  return createClient<Database>(url(), key(), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

export async function signInUser(user: UserKey): Promise<TestUser> {
  const phone = PHONES[user];
  const asUser = (entry: Stored): TestUser => ({
    client: clientFor(entry.accessToken),
    id: entry.userId,
  });
  const hit = cached(phone);
  if (hit) return asUser(hit);

  const anon = createClient<Database>(url(), key(), { auth: { persistSession: false } });
  // The local Auth allows one code per phone every few seconds. When it says wait, another file is most
  // likely signing this number in right now: take its session as soon as it lands, and only ask for a
  // code of our own if none does.
  let sent = await anon.auth.signInWithOtp({ phone });
  for (let attempt = 1; sent.error?.status === 429 && attempt < 6; attempt++) {
    const shared = await waitForSession(phone, 5_500);
    if (shared) return asUser(shared);
    sent = await anon.auth.signInWithOtp({ phone });
  }
  if (sent.error) throw sent.error;
  const { data, error } = await anon.auth.verifyOtp({ phone, token: "123456", type: "sms" });
  if (error || !data.session) throw error ?? new Error("no session");
  const entry: Stored = {
    accessToken: data.session.access_token,
    userId: data.user!.id,
    expiresAt: data.session.expires_at ?? Math.floor(Date.now() / 1000) + 3600,
  };
  remember(phone, entry);
  return asUser(entry);
}

/** A client with no session: what a logged-out visitor is. */
export function anonymousClient(): MaholClient {
  return createClient<Database>(url(), key(), { auth: { persistSession: false } });
}

export const unique = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export async function createTestCity(admin: TestUser) {
  const slug = unique("it");
  const { data, error } = await admin.client
    .from("cities")
    .insert({ slug, name_en: `IT ${slug}`, name_ur: `IT ${slug}`, is_live: true })
    .select("id, slug")
    .single();
  if (error) throw error;
  return data;
}

export async function categoryIds(client: MaholClient) {
  const { data, error } = await client
    .from("categories")
    .select("id, slug")
    .eq("is_live", true)
    .order("sort");
  if (error) throw error;
  return data;
}

export async function insertPlan(
  host: TestUser,
  plan: {
    cityId: string;
    categoryId: string;
    title: string;
    startsAt: Date;
    audience?: "family" | "women_only" | "men_only";
    joinMode?: "open" | "approval";
    capacity?: number;
    meetingPoint?: string;
    description?: string;
  },
): Promise<string> {
  const { data, error } = await host.client
    .from("plans")
    .insert({
      host_id: host.id,
      city_id: plan.cityId,
      category_id: plan.categoryId,
      title: plan.title,
      description: plan.description ?? null,
      starts_at: plan.startsAt.toISOString(),
      area_name: "IT Area",
      capacity: plan.capacity ?? 6,
      audience: plan.audience ?? "family",
      join_mode: plan.joinMode ?? "approval",
      status: "published",
    })
    .select("id")
    .single();
  if (error) throw error;
  if (plan.meetingPoint) {
    const { error: privateError } = await host.client.from("plan_private").insert({
      plan_id: data.id,
      meeting_point_text: plan.meetingPoint,
      maps_url: "https://maps.example.com/it",
    });
    if (privateError) throw privateError;
  }
  return data.id;
}

export async function removePlansAndCity(admin: TestUser, planIds: string[], cityId?: string) {
  if (planIds.length) await admin.client.from("plans").delete().in("id", planIds);
  if (cityId) await admin.client.from("cities").delete().eq("id", cityId);
}

export const daysFromNow = (days: number, hours = 0) =>
  new Date(Date.now() + days * 86_400_000 + hours * 3_600_000);
