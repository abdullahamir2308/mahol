import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The account gate on the plan page's frame and join action (Phase 2.5, G4): when the gate can't be
 * read the proxy lets the request on, so these must refuse on their own.
 */
const USER = { id: "00000000-0000-4000-8000-000000000001" };
const PLAN = "00000000-0000-4000-8000-0000000000bb";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  join: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));
vi.mock("@/lib/auth", () => ({
  getSessionUser: async () => USER,
  requireOnboardedUser: async () => ({ user: USER, profile: {} }),
  currentPath: async () => `/p/${PLAN}`,
  getMyProfile: async () => null,
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ rpc: mocks.rpc }),
}));
vi.mock("@/lib/log", () => ({ withActionContext: (_name: string, fn: unknown) => fn }));
vi.mock("@/lib/analytics/server", () => ({ trackServer: vi.fn() }));
vi.mock("./_lib/perform-join", () => ({ performJoin: mocks.join }));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => (key: string) => key,
  getMessages: async () => ({}),
}));

const { joinPlanAction } = await import("./actions");
const { default: PlanLayout } = await import("./layout");

beforeEach(() => {
  mocks.rpc.mockReset().mockResolvedValue({ data: null, error: { message: "timeout" } });
  mocks.join.mockReset();
});

describe("when the account status can't be read", () => {
  it("the plan page's frame renders no content", async () => {
    await expect(PlanLayout({ children: "the plan" })).rejects.toThrow();
  });

  it("joining is refused and nothing is written", async () => {
    const form = new FormData();
    form.set("planId", PLAN);
    await expect(joinPlanAction({ status: "idle" }, form)).rejects.toThrow();
    expect(mocks.join).not.toHaveBeenCalled();
  });
});
