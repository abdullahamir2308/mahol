import {
  anonymousClient,
  categoryIds,
  createTestCity,
  daysFromNow,
  insertPlan,
  INTEGRATION,
  removePlansAndCity,
  signInUser,
  unique,
  type TestUser,
} from "@/app/p/[id]/_lib/integration-support";
import { loadLandingPlans } from "@/lib/landing-plans";
import { supabasePublicEnv } from "@/lib/supabase/env";
import { listPlansElsewhere, requestCity, type Database } from "@mahol/db";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET } from "@/app/api/cities/route";

/** R7 through the real Data API (E2E_SUPABASE=1): the city list, the landing query, plans elsewhere, requests. */
describe.skipIf(!INTEGRATION)("cities (local Supabase)", () => {
  let admin: TestUser;
  let female: TestUser;
  let male: TestUser;
  let femaleHost: TestUser;
  let city: { id: string };
  let womenOnly: string;

  beforeAll(async () => {
    admin = await signInUser("admin");
    [female, male, femaleHost] = await Promise.all([
      signInUser("female"),
      signInUser("male"),
      signInUser("femaleHost"),
    ]);
    city = await createTestCity(admin);
    await admin.client
      .from("cities")
      .update({ region: "balochistan" })
      .eq("id", city.id)
      .throwOnError();
    const [category] = await categoryIds(femaleHost.client);
    womenOnly = await insertPlan(femaleHost, {
      cityId: city.id,
      categoryId: category!.id,
      title: unique("Women elsewhere"),
      startsAt: daysFromNow(1),
      audience: "women_only",
    });
  }, 60_000);

  afterAll(async () => {
    if (admin) await removePlansAndCity(admin, womenOnly ? [womenOnly] : [], city?.id);
  });

  it("GET /api/cities: about 200 open cities, both languages, cacheable, no session", async () => {
    const response = await GET(new Request("http://localhost/api/cities"));
    const { cities } = (await response.json()) as { cities: { slug: string; ur: string }[] };
    expect(cities.length).toBeGreaterThan(150);
    expect(cities.find((c) => c.slug === "rawalpindi")).toMatchObject({
      en: "Rawalpindi",
      region: "punjab",
      aliases: expect.arrayContaining(["Pindi"]),
    });
    expect(response.headers.get("cache-control")).toContain("public");
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("the landing plans are one request, with all the cities there are", async () => {
    const requests: string[] = [];
    const { url, key } = supabasePublicEnv();
    const client = createClient<Database>(url, key, {
      auth: { persistSession: false },
      global: {
        fetch: (input, init) => {
          requests.push(String(input));
          return fetch(input, init);
        },
      },
    });
    const plans = await loadLandingPlans(client);
    expect(requests).toHaveLength(1);
    expect(plans.length).toBeGreaterThan(0);
    expect(plans.every((plan) => plan.audience === "family")).toBe(true);
    expect(plans.map((p) => p.starts_at)).toEqual(plans.map((p) => p.starts_at).sort());
  });

  it("a women-only plan elsewhere is there for a woman, not for a man, and not signed out", async () => {
    const { data: quetta } = await admin.client
      .from("cities")
      .select("id")
      .eq("slug", "quetta")
      .single()
      .throwOnError();
    const ids = async (person: TestUser) =>
      (await listPlansElsewhere(person.client, quetta!.id, 12)).map((plan) => plan.id);
    expect(await ids(female)).toContain(womenOnly);
    expect(await ids(male)).not.toContain(womenOnly);
    await expect(listPlansElsewhere(anonymousClient(), quetta!.id)).rejects.toMatchObject({
      sqlState: "42501",
    });
  });

  it("a city request is saved, unreadable for the person, readable for an admin", async () => {
    const name = unique("Kot Test").replace(/\d/g, "x").slice(0, 60);
    await requestCity(female.client, name, city.id);
    const own = await female.client.from("city_requests").select("name");
    expect(own.data).toEqual([]);
    const seen = await admin.client.from("city_requests").select("name").eq("user_id", female.id);
    expect(seen.data).toEqual([{ name }]);
    const { data: groups } = await admin.client.rpc("admin_list_city_requests").throwOnError();
    const row = groups?.find((group) => group.name === name);
    await admin.client
      .rpc("admin_dismiss_city_requests", { p_name_key: row!.name_key })
      .throwOnError();
  });
});
