/**
 * End-to-end through the real Data API (PostgREST + Auth): sign in with the local test OTP
 * numbers (seeded demo users) and check audience rules via the typed helpers.
 *   +923000000001 = male demo user, +923000000002 = female demo user (supabase/seed.sql).
 */
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Database } from "../../src/database.types";
import {
  discoverPlans,
  getPlanDetail,
  getPublicPlan,
  joinPlan,
  listPublicPlanPreviews,
  MaholDbError,
  type MaholClient,
} from "../../src";

const { apiUrl, anonKey, dbUrl } = inject("supabase");
const TEST_OTP = "123456";

async function signIn(phone: string): Promise<MaholClient> {
  const client = createClient<Database>(apiUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.verifyOtp({ phone, token: TEST_OTP, type: "sms" });
  if (error) throw error;
  return client;
}

const admin = postgres(dbUrl, { max: 1, onnotice: () => {} });
let male: MaholClient;
let female: MaholClient;
let cities: { id: string }[] = [];
let womenOnlyPlanId = "";

beforeAll(async () => {
  // signInWithOtp for a test number "sends" nothing; verifyOtp then accepts the fixed code.
  const anon = createClient<Database>(apiUrl, anonKey, { auth: { persistSession: false } });
  for (const phone of ["+923000000001", "+923000000002"]) {
    let { error } = await anon.auth.signInWithOtp({ phone });
    // Auth sends one code per number every 5 seconds, and another test file may just have used this one.
    for (let i = 0; i < 6 && error?.code === "over_sms_send_rate_limit"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      ({ error } = await anon.auth.signInWithOtp({ phone }));
    }
    if (error) throw error;
  }
  male = await signIn("+923000000001");
  female = await signIn("+923000000002");
  cities = await admin<{ id: string }[]>`select id from public.cities where is_live`;
  const [w] = await admin<{ id: string }[]>`
    select id from public.plans where audience = 'women_only' and status = 'published' and starts_at > now() limit 1`;
  if (!w) throw new Error("seed has no published women_only plan; run `supabase db reset`");
  womenOnlyPlanId = w.id;
});

afterAll(async () => {
  await admin.end({ timeout: 5 });
});

async function allAudiences(client: MaholClient): Promise<Set<string>> {
  const seen = new Set<string>();
  for (const city of cities) {
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof discoverPlans>> = await discoverPlans(client, {
        cityId: city.id,
        cursor,
        limit: 7,
      });
      page.items.forEach((p) => seen.add(p.audience));
      cursor = page.nextCursor;
    } while (cursor);
  }
  return seen;
}

describe("audience rules through the Data API", () => {
  it("male user: discover never returns women_only plans", async () => {
    const audiences = await allAudiences(male);
    expect(audiences.has("women_only")).toBe(false);
    expect(audiences.has("men_only")).toBe(true);
  });

  it("female user: discover never returns men_only plans", async () => {
    const audiences = await allAudiences(female);
    expect(audiences.has("men_only")).toBe(false);
    expect(audiences.has("women_only")).toBe(true);
  });

  it("male user: plan detail of a women_only plan is null", async () => {
    expect(await getPlanDetail(male, womenOnlyPlanId)).toBeNull();
    expect(await getPlanDetail(female, womenOnlyPlanId)).not.toBeNull();
  });

  it("male user: join_plan on a women_only plan reports plan_not_found", async () => {
    const err = await joinPlan(male, womenOnlyPlanId).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MaholDbError);
    expect((err as MaholDbError).code).toBe("plan_not_found");
  });

  it("anon: no plans, no profiles", async () => {
    const anon = createClient<Database>(apiUrl, anonKey, { auth: { persistSession: false } });
    const plans = await anon.from("plans").select("id").limit(1);
    expect(plans.error?.code).toBe("42501");
    const profiles = await anon.from("public_profiles").select("id").limit(1);
    expect(profiles.error?.code).toBe("42501");
  });

  it("keyset pagination returns each plan once, in order", async () => {
    const city = cities[0];
    if (!city) throw new Error("no live city");
    const ids: string[] = [];
    const starts: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof discoverPlans>> = await discoverPlans(male, {
        cityId: city.id,
        cursor,
        limit: 3,
      });
      page.items.forEach((p) => {
        ids.push(p.id);
        starts.push(p.starts_at);
      });
      cursor = page.nextCursor;
    } while (cursor);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...starts].sort((a, b) => Date.parse(a) - Date.parse(b))).toEqual(starts);
    const all = await discoverPlans(male, { cityId: city.id, limit: 50 });
    expect(ids).toEqual(all.items.map((p) => p.id));
  });
});

describe("logged-out public plan access through the Data API", () => {
  const anon = () => createClient<Database>(apiUrl, anonKey, { auth: { persistSession: false } });

  it("anon: women_only plan comes back as {id, audience, restricted} only", async () => {
    const plan = await getPublicPlan(anon(), womenOnlyPlanId);
    const present = Object.fromEntries(Object.entries(plan ?? {}).filter(([, v]) => v !== null));
    expect(present).toEqual({ id: womenOnlyPlanId, restricted: true, audience: "women_only" });
  });

  it("signed-in male: women_only plan is not returned at all", async () => {
    expect(await getPublicPlan(male, womenOnlyPlanId)).toBeNull();
  });

  it("anon: landing previews are upcoming family plans, max 3 by default", async () => {
    const [isb] = await admin<
      { id: string }[]
    >`select id from public.cities where slug = 'islamabad'`;
    if (!isb) throw new Error("missing city");
    const previews = await listPublicPlanPreviews(anon(), isb.id);
    expect(previews).toHaveLength(3);
    expect(
      previews.every((p) => p.audience === "family" && !p.restricted && p.title.length > 0),
    ).toBe(true);
    expect(JSON.stringify(previews)).not.toMatch(/meeting_point|maps_url/);
  });
});
