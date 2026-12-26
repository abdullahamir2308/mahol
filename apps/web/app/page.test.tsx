import { beforeEach, describe, expect, it, vi } from "vitest";
import { chainClient } from "@/lib/admin/fake-client";

const mocks = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("../lib/supabase/server", () => ({ createSupabaseServerClient: async () => mocks.client }));
vi.mock("../lib/auth", () => ({
  getSessionUser: async () => null,
  getMyProfile: async () => null,
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async () => (key: string) => key,
}));

const { default: Home } = await import("./page");

const plan = (n: number) => ({
  id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`,
  restricted: false,
  audience: "family",
  title: `Plan ${n}`,
  category_slug: "sports",
  starts_at: "2027-01-01T10:00:00Z",
});

/** Every call the whole page makes to the database, with this many open cities. */
async function callsWith(cityCount: number) {
  const cities = Array.from({ length: cityCount }, (_, i) => ({ id: `city-${i}` }));
  const db = chainClient((call) =>
    call.name === "cities" ? { data: cities } : { data: [plan(1), plan(2)] },
  );
  mocks.client = db.client;
  await Home();
  return db.calls.map((call) => `${call.kind}:${call.name}`);
}

describe("landing page", () => {
  beforeEach(() => vi.clearAllMocks());

  it("asks the database once, with 4 cities and with 200", async () => {
    expect(await callsWith(4)).toEqual(["rpc:list_public_plans_soon"]);
    expect(await callsWith(200)).toEqual(["rpc:list_public_plans_soon"]);
  });

  it("still shows when the plans can't be read", async () => {
    mocks.client = chainClient(() => ({ error: { message: "boom" } })).client;
    await expect(Home()).resolves.toBeTruthy();
  });
});
