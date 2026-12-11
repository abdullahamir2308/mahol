import { describe, expect, it } from "vitest";
import {
  getPublicPlan,
  listPublicPlanPreviews,
  PUBLIC_PREVIEW_MAX_LIMIT,
} from "../../src/public-plans";
import { createFakeClient } from "./fake-client";

const PLAN = "33333333-3333-4333-8333-333333333333";
const CITY = "11111111-1111-4111-8111-111111111111";

const base = {
  id: PLAN,
  category_id: CITY,
  category_slug: "sports",
  category_name_en: "Sports",
  category_name_ur: "کھیل",
  city_id: CITY,
  city_slug: "lahore",
  city_name_en: "Lahore",
  city_name_ur: "لاہور",
  starts_at: "2027-01-15T10:00:00+00:00",
};
const full = {
  ...base,
  restricted: false,
  audience: "family",
  title: "Cricket",
  area_name: "Gulberg",
  ends_at: null,
  cost_per_person_pkr: 500,
  capacity: 10,
  spots_left: 3,
  host_first_name: "Ahmed",
  host_last_initial: "K",
};
// What the database returns for a gendered plan and an unknown viewer gender: id + audience only.
const restricted = {
  id: PLAN,
  restricted: true,
  audience: "women_only",
  title: null,
  category_id: null,
  category_slug: null,
  category_name_en: null,
  category_name_ur: null,
  city_id: null,
  city_slug: null,
  city_name_en: null,
  city_name_ur: null,
  starts_at: null,
  area_name: null,
  ends_at: null,
  cost_per_person_pkr: null,
  capacity: null,
  spots_left: null,
  host_first_name: null,
  host_last_initial: null,
};

describe("getPublicPlan", () => {
  it("calls get_public_plan and returns the single row", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:get_public_plan": [{ data: [full], error: null }],
    });
    const plan = await getPublicPlan(client, PLAN);
    expect(rpcCalls).toEqual([{ fn: "get_public_plan", args: { p_plan_id: PLAN } }]);
    expect(plan?.restricted).toBe(false);
    if (plan && !plan.restricted) expect(plan.title).toBe("Cricket");
  });

  it("returns the restricted shape as-is (narrowable on `restricted`)", async () => {
    const { client } = createFakeClient({
      "rpc:get_public_plan": [{ data: [restricted], error: null }],
    });
    const plan = await getPublicPlan(client, PLAN);
    expect(plan).toEqual(restricted);
    if (!plan?.restricted) throw new Error("expected a restricted plan");
    // Narrowed: only id + audience carry information.
    expect(plan.audience).toBe("women_only");
    expect([
      plan.title,
      plan.city_id,
      plan.category_id,
      plan.starts_at,
      plan.host_first_name,
    ]).toEqual([null, null, null, null, null]);
  });

  it("returns null when nothing is visible, and for non-uuid ids without a call", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:get_public_plan": [{ data: [], error: null }],
    });
    expect(await getPublicPlan(client, PLAN)).toBeNull();
    expect(await getPublicPlan(client, "not-a-uuid")).toBeNull();
    expect(rpcCalls).toHaveLength(1);
  });

  it("maps errors", async () => {
    const { client } = createFakeClient({
      "rpc:get_public_plan": [{ data: null, error: { message: "invalid_input", code: "22023" } }],
    });
    await expect(getPublicPlan(client, PLAN)).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("listPublicPlanPreviews", () => {
  it("defaults to 3 and clamps the limit", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:list_public_plan_previews": [
        { data: [full], error: null },
        { data: [], error: null },
        { data: [], error: null },
      ],
    });
    expect(await listPublicPlanPreviews(client, CITY)).toEqual([full]);
    await listPublicPlanPreviews(client, CITY, 99);
    await listPublicPlanPreviews(client, CITY, -5);
    expect(rpcCalls.map((c) => c.args)).toEqual([
      { p_city_id: CITY, p_limit: 3 },
      { p_city_id: CITY, p_limit: PUBLIC_PREVIEW_MAX_LIMIT },
      { p_city_id: CITY, p_limit: 1 },
    ]);
  });

  it("drops any restricted row defensively and skips invalid city ids", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:list_public_plan_previews": [{ data: [full, restricted], error: null }],
    });
    expect(await listPublicPlanPreviews(client, CITY)).toEqual([full]);
    expect(await listPublicPlanPreviews(client, "lahore")).toEqual([]);
    expect(rpcCalls).toHaveLength(1);
  });

  it("maps errors", async () => {
    const { client } = createFakeClient({
      "rpc:list_public_plan_previews": [{ data: null, error: { message: "boom", code: "XX000" } }],
    });
    await expect(listPublicPlanPreviews(client, CITY)).rejects.toMatchObject({
      code: "unknown",
      sqlState: "XX000",
    });
  });
});
