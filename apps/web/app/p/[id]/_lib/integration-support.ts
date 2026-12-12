/**
 * Helpers for the integration tests that run against the LOCAL Supabase stack (E2E_SUPABASE=1).
 * Sign in with the seeded test numbers (code 123456) and write data as real users, so RLS applies.
 * Never uses a service-role key. Sessions are cached in the same temp file as the Playwright specs
 * (the local Auth rate-limits sign-ins).
 */
import type { Database, MaholClient } from "@mahol/db";
import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";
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

const CACHE_FILE = join(tmpdir(), "mahol-w15-e2e-sessions.json");
type Stored = { accessToken: string; userId: string; expiresAt: number };

function cached(phone: string): Stored | null {
  try {
    const all = JSON.parse(readFileSync(CACHE_FILE, "utf8")) as Record<string, Stored>;
    const entry = all[phone];
    return entry && entry.expiresAt > Date.now() / 1000 + 300 ? entry : null;
  } catch {
    return null;
  }
}

function clientFor(accessToken: string): MaholClient {
  return createClient<Database>(url(), key(), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

export async function signInUser(user: UserKey): Promise<TestUser> {
  const phone = PHONES[user];
  const hit = cached(phone);
  if (hit) return { client: clientFor(hit.accessToken), id: hit.userId };

  const anon = createClient<Database>(url(), key(), { auth: { persistSession: false } });
  // The local Auth allows one code per phone every 5 s, and other specs sign in as the same users.
  let sent = await anon.auth.signInWithOtp({ phone });
  for (let attempt = 1; sent.error?.status === 429 && attempt < 6; attempt++) {
    await new Promise((r) => setTimeout(r, 5_500));
    sent = await anon.auth.signInWithOtp({ phone });
  }
  if (sent.error) throw sent.error;
  const { data, error } = await anon.auth.verifyOtp({ phone, token: "123456", type: "sms" });
  if (error || !data.session) throw error ?? new Error("no session");
  return { client: clientFor(data.session.access_token), id: data.user!.id };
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
