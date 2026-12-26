import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = { id: "00000000-0000-4000-8000-0000000000aa" };

const mocks = vi.hoisted(() => ({
  logError: vi.fn(),
  user: null as { id: string } | null,
  rpc: vi.fn(),
  cookieSet: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
}));

vi.mock("../../../lib/auth", () => ({ getSessionUser: async () => mocks.user }));
vi.mock("../../../lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ rpc: mocks.rpc }),
}));
vi.mock("../../../lib/log", () => ({
  withActionContext: (_name: string, fn: unknown) => fn,
  bindUser: async () => undefined,
  logger: { error: mocks.logError },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: mocks.cookieSet }) }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

const { acceptTerms } = await import("./actions");

const valid = { accepted: true, version: "draft-1", locale: "ur" };

/** What `get_my_account_status` answers after the acceptance. */
function status(value: string, accepted = true) {
  return {
    data: { status: value, legal_version: valid.version, legal_accepted: accepted },
    error: null,
  };
}

beforeEach(() => {
  mocks.user = USER;
  mocks.rpc
    .mockReset()
    .mockImplementation(async (name: string) =>
      name === "get_my_account_status" ? status("active") : { data: null, error: null },
    );
  mocks.cookieSet.mockReset();
  mocks.redirect.mockClear();
  mocks.logError.mockClear();
  vi.stubEnv("SUPABASE_SECRET_KEY", "test-only-server-key");
});

describe("acceptTerms (the consent screen's server action)", () => {
  it("records the version the person was shown, remembers it for two minutes and goes on to next", async () => {
    await expect(acceptTerms(valid, "/p/1?x=2")).rejects.toThrow("REDIRECT /p/1?x=2");
    expect(mocks.rpc).toHaveBeenCalledWith("accept_legal_terms", {
      p_version: valid.version,
      p_locale: "ur",
    });
    expect(mocks.cookieSet).toHaveBeenCalledWith(
      "mahol-gate",
      expect.stringMatching(/^\d+~draft-1~[\w-]+$/),
      expect.objectContaining({ maxAge: 120, httpOnly: true }),
    );
  });

  it("records nothing when the published version is not the text this build shows", async () => {
    expect(await acceptTerms({ ...valid, version: "2027-01" }, "/plans")).toEqual({
      error: "save_failed",
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.cookieSet).not.toHaveBeenCalled();
    expect(mocks.logError).toHaveBeenCalledWith("legal.text_version_mismatch", {
      published: "2027-01",
      compiled: "draft-1",
    });
  });

  it("nothing is recorded without the tick, with a malformed version or for a stranger's locale", async () => {
    expect(await acceptTerms({ ...valid, accepted: false }, "/plans")).toEqual({
      error: "terms_required",
    });
    expect(await acceptTerms({ ...valid, accepted: undefined }, "/plans")).toEqual({
      error: "terms_required",
    });
    expect(await acceptTerms({ ...valid, version: "" }, "/plans")).toEqual({
      error: "terms_outdated",
    });
    expect(await acceptTerms({ ...valid, locale: "fr" }, "/plans")).toMatchObject({
      error: expect.any(String),
    });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it("a version published while the screen was open is refused and the new one is shown", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "legal_version_outdated", code: "22023", details: null },
    });
    expect(await acceptTerms(valid, "/plans")).toEqual({ error: "terms_outdated" });
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it("a paused person's acceptance is recorded but never marks the account as fine to skip the gate", async () => {
    mocks.rpc.mockImplementation(async (name: string) =>
      name === "get_my_account_status" ? status("suspended") : { data: null, error: null },
    );
    await expect(acceptTerms(valid, "/plans")).rejects.toThrow("REDIRECT /plans");
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it("an account deleted since the page opened goes to the deleted page", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "account_inactive", code: "42501", details: null },
    });
    await expect(acceptTerms(valid, "/plans")).rejects.toThrow("REDIRECT /auth/account-deleted");
  });

  it("any other database error is a plain failure, nothing remembered", async () => {
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "boom", code: "XX000", details: null },
    });
    expect(await acceptTerms(valid, "/plans")).toEqual({ error: "save_failed" });
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it("signed-out callers go to sign-in and come back to the page they wanted (the gate sends them to consent)", async () => {
    mocks.user = null;
    await expect(acceptTerms(valid, "/p/1")).rejects.toThrow(
      `REDIRECT /sign-in?next=${encodeURIComponent("/p/1")}`,
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("never redirects off-site", async () => {
    await expect(acceptTerms(valid, "https://evil.example")).rejects.toThrow("REDIRECT /discover");
    await expect(acceptTerms(valid, "//evil.example")).rejects.toThrow("REDIRECT /discover");
  });
});
