import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = { id: "00000000-0000-4000-8000-0000000000aa" };
const CITY = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";
const I = [
  "11111111-1111-4111-8111-111111111111",
  "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333",
];

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  rpc: vi.fn(),
  from: vi.fn(),
  cookieSet: vi.fn(),
  after: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
}));

vi.mock("../../lib/auth", () => ({ getSessionUser: async () => mocks.user }));
vi.mock("../../lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ rpc: mocks.rpc, from: mocks.from }),
}));
vi.mock("../../lib/log", () => ({
  withActionContext: (_name: string, fn: unknown) => fn,
  bindUser: async () => undefined,
}));
vi.mock("../../lib/analytics/server", () => ({ trackServer: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: mocks.cookieSet }) }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/server", () => ({ after: mocks.after }));

const { completeOnboarding } = await import("./actions");

const valid = {
  firstName: "Sana",
  lastInitial: "k",
  gender: "female",
  isAdult: true,
  cityId: CITY,
  interestIds: I,
  locale: "ur",
};

function citySlugQuery() {
  return {
    select: () => ({
      eq: () => ({ maybeSingle: async () => ({ data: { slug: "lahore" }, error: null }) }),
    }),
  };
}

describe("completeOnboarding (server action)", () => {
  beforeEach(() => {
    mocks.user = USER;
    mocks.rpc.mockReset().mockResolvedValue({ data: null, error: null });
    mocks.from.mockReset().mockImplementation(citySlugQuery);
    mocks.cookieSet.mockReset();
    mocks.after.mockReset();
    mocks.redirect.mockClear();
  });

  it("saves through the atomic RPC, sets cookies and redirects to next", async () => {
    await expect(completeOnboarding(valid, "/p/1")).rejects.toThrow("REDIRECT /p/1");
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("complete_onboarding", {
      p_first_name: "Sana",
      p_last_initial: "K",
      p_gender: "female",
      p_is_adult: true,
      p_city_id: CITY,
      p_interest_ids: I,
      p_locale: "ur",
    });
    expect(mocks.cookieSet).toHaveBeenCalledWith(
      expect.objectContaining({ name: "NEXT_LOCALE", value: "ur" }),
    );
    expect(mocks.cookieSet).toHaveBeenCalledWith("mahol-onboarded", USER.id, expect.any(Object));
    expect(mocks.after).toHaveBeenCalledTimes(1);
  });

  it("isAdult: false writes nothing", async () => {
    const result = await completeOnboarding({ ...valid, isAdult: false }, "/p/1");
    expect(result).toEqual({ errors: { isAdult: "under_18" } });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it("a set gender cannot be changed (database says gender_locked)", async () => {
    mocks.rpc.mockResolvedValue({
      data: null,
      error: { message: "gender_locked", code: "42501", details: null },
    });
    const result = await completeOnboarding({ ...valid, gender: "male" }, "/p/1");
    expect(result).toEqual({ errors: { gender: "gender_locked" } });
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it("rejects malformed city and interest ids before calling the database", async () => {
    expect(await completeOnboarding({ ...valid, cityId: "lahore" }, "/")).toEqual({
      errors: { cityId: "city_required" },
    });
    expect(await completeOnboarding({ ...valid, interestIds: ["x", I[1], I[2]] }, "/")).toEqual({
      errors: { interestIds: "interests_min" },
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("maps a city or interest the database rejects (not live, unknown)", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "invalid_input", code: "22023", details: "city" },
    });
    expect(await completeOnboarding(valid, "/")).toEqual({ errors: { cityId: "city_required" } });
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "invalid_input", code: "22023", details: "interests" },
    });
    expect(await completeOnboarding(valid, "/")).toEqual({
      errors: { interestIds: "interests_min" },
    });
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "boom", code: "XX000", details: null },
    });
    expect(await completeOnboarding(valid, "/")).toEqual({ errors: { form: "save_failed" } });
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it("unauthenticated callers are redirected to sign-in, keeping next", async () => {
    mocks.user = null;
    await expect(completeOnboarding(valid, "/p/1")).rejects.toThrow(
      `REDIRECT /sign-in?next=${encodeURIComponent("/p/1")}`,
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("never redirects off-site", async () => {
    await expect(completeOnboarding(valid, "https://evil.example")).rejects.toThrow(
      "REDIRECT /discover",
    );
  });
});
