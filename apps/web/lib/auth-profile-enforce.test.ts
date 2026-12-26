import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = { id: "00000000-0000-4000-8000-000000000001" };

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  cookie: undefined as string | undefined,
  gate: null as { status: string; legal_version: string; legal_accepted: boolean } | null,
  gateError: false,
  gateReads: 0,
  profile: null as Record<string, unknown> | null,
  path: "/plans?tab=going" as string | undefined,
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (mocks.cookie ? { value: mocks.cookie } : undefined) }),
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("./auth", () => ({
  getSessionUser: async () => mocks.user,
  getMyProfile: async () => mocks.profile,
  currentPath: async () => mocks.path,
}));
vi.mock("./supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    rpc: async () => {
      mocks.gateReads++;
      return mocks.gateError
        ? { data: null, error: { message: "timeout", code: "57014" } }
        : { data: mocks.gate, error: null };
    },
  }),
}));

const { enforceAccountGate, passesAccountGate } = await import("./auth-profile-enforce");
const { gateHint } = await import("./auth-profile-gate");

const onboarded = {
  first_name: "Ali",
  last_initial: "R",
  gender: "male",
  is_18_confirmed: true,
  city_id: "c",
};

beforeEach(() => {
  vi.stubEnv("SUPABASE_SECRET_KEY", "test-only-server-key");
  mocks.user = USER;
  mocks.cookie = undefined;
  mocks.gate = { status: "active", legal_version: "v1", legal_accepted: true };
  mocks.gateError = false;
  mocks.gateReads = 0;
  mocks.profile = onboarded;
  mocks.path = "/plans?tab=going";
  mocks.redirect.mockClear();
});

describe("enforceAccountGate (the layouts' second line behind the proxy)", () => {
  it("costs no database read while the hint for this user is fresh", async () => {
    mocks.cookie = gateHint(USER.id, "v1")!;
    mocks.gate = { status: "banned", legal_version: "v1", legal_accepted: true };
    await expect(enforceAccountGate()).resolves.toBeUndefined();
    expect(mocks.gateReads).toBe(0);
  });

  it("ignores a hint that belongs to someone else", async () => {
    mocks.cookie = gateHint("someone-else", "v1")!;
    mocks.gate = { status: "banned", legal_version: "v1", legal_accepted: true };
    await expect(enforceAccountGate()).rejects.toThrow(
      `REDIRECT /account-status?next=${encodeURIComponent("/plans?tab=going")}`,
    );
    expect(mocks.gateReads).toBe(1);
  });

  it("lets an active, accepted account through", async () => {
    await expect(enforceAccountGate()).resolves.toBeUndefined();
  });

  it.each(["suspended", "banned"])(
    "sends %s people to the account-status screen",
    async (status) => {
      mocks.gate = { status, legal_version: "v1", legal_accepted: true };
      await expect(enforceAccountGate()).rejects.toThrow("REDIRECT /account-status");
    },
  );

  it("sends a deleted account to the deleted page", async () => {
    mocks.gate = { status: "deleted", legal_version: "v1", legal_accepted: true };
    await expect(enforceAccountGate()).rejects.toThrow("REDIRECT /auth/account-deleted");
  });

  it("sends an onboarded person who hasn't accepted to the consent screen, keeping the page", async () => {
    mocks.gate = { status: "active", legal_version: "v2", legal_accepted: false };
    await expect(enforceAccountGate()).rejects.toThrow(
      `REDIRECT /consent?next=${encodeURIComponent("/plans?tab=going")}`,
    );
  });

  it("sends a new account to onboarding instead, which carries its own checkbox (no loop)", async () => {
    mocks.gate = { status: "active", legal_version: "v2", legal_accepted: false };
    mocks.profile = { ...onboarded, gender: null };
    await expect(enforceAccountGate()).rejects.toThrow(
      `REDIRECT /onboarding?next=${encodeURIComponent("/plans?tab=going")}`,
    );
  });

  it("fails closed when the database can't be read: the page is not shown", async () => {
    mocks.gateError = true;
    await expect(enforceAccountGate()).rejects.toThrow();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("leaves a signed-out visitor to the page's own sign-in redirect", async () => {
    mocks.user = null;
    await expect(enforceAccountGate()).resolves.toBeUndefined();
    expect(mocks.gateReads).toBe(0);
  });
});

describe("passesAccountGate (API routes)", () => {
  it("is true only for an active account that accepted, and false when it can't be read", async () => {
    expect(await passesAccountGate()).toBe(true);
    mocks.gate = { status: "active", legal_version: "v2", legal_accepted: false };
    expect(await passesAccountGate()).toBe(false);
    mocks.gateError = true;
    expect(await passesAccountGate()).toBe(false);
  });
});
