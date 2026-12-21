import type * as DbModule from "@mahol/db";
import { MaholDbError } from "@mahol/db";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { exportFileName } from "./_lib/export";

const ME = "00000000-0000-4000-8000-0000000000aa";

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  deleteAccount: vi.fn(),
  exportMyData: vi.fn(),
  signOut: vi.fn(),
  deleted: [] as string[],
}));

vi.mock("@/lib/log", () => ({
  withActionContext: (_name: string, fn: unknown) => fn,
  withRequestContext: (_route: string, fn: unknown) => fn,
}));
vi.mock("@/lib/auth", () => ({ getSessionUser: async () => mocks.user }));
vi.mock("@/lib/account/delete", () => ({ deleteAccount: mocks.deleteAccount }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: mocks.user }, error: null }),
      signOut: mocks.signOut,
    },
  }),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ delete: (name: string) => mocks.deleted.push(name) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  },
}));
vi.mock("next-intl/server", () => ({
  // Echoes the key (and the word) so tests can tell the messages apart.
  getTranslations:
    async () =>
    (key: string, values?: Record<string, unknown>): string =>
      key === "word" ? "delete" : values?.word ? `${key}:${String(values.word)}` : key,
}));
vi.mock("@mahol/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  exportMyData: mocks.exportMyData,
}));

const { deleteAccountAction } = await import("./actions");
const { GET } = await import("./export/route");

beforeEach(() => {
  mocks.user = { id: ME };
  mocks.deleted = [];
  mocks.deleteAccount.mockReset().mockResolvedValue({ ok: true, alreadyDeleted: false });
  mocks.signOut.mockReset().mockResolvedValue({ error: null });
  mocks.exportMyData.mockReset();
});

describe("deleteAccountAction", () => {
  it("needs the typed confirmation word (either language's), before anything runs", async () => {
    for (const input of [
      { confirmation: "nope" },
      { confirmation: "" },
      null,
      { confirmation: 1 },
    ]) {
      expect(await deleteAccountAction(input)).toEqual({
        status: "error",
        code: "invalid_input",
        message: "mismatch:delete",
      });
    }
    expect(mocks.deleteAccount).not.toHaveBeenCalled();
    await expect(deleteAccountAction({ confirmation: " حذف " })).rejects.toThrow("REDIRECT");
  });

  it("deletes the signed-in user's account, signs this device out, clears the app cookies, then redirects", async () => {
    await expect(deleteAccountAction({ confirmation: "DELETE" })).rejects.toThrow(
      "REDIRECT /auth/account-deleted",
    );
    expect(mocks.deleteAccount).toHaveBeenCalledWith(expect.anything(), ME);
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(mocks.deleted.sort()).toEqual(["mahol-onboarded", "mahol-push-device"]);
  });

  it("needs a session", async () => {
    mocks.user = null;
    expect(await deleteAccountAction({ confirmation: "delete" })).toMatchObject({
      status: "error",
      code: "not_authenticated",
    });
    expect(mocks.deleteAccount).not.toHaveBeenCalled();
  });

  it("passes a failure on with its message and keeps the session (so a retry works)", async () => {
    mocks.deleteAccount.mockResolvedValue({ ok: false, code: "failed" });
    expect(await deleteAccountAction({ confirmation: "delete" })).toEqual({
      status: "error",
      code: "failed",
      message: "errors.failed",
    });
    mocks.deleteAccount.mockResolvedValue({ ok: false, code: "unavailable" });
    expect(await deleteAccountAction({ confirmation: "delete" })).toMatchObject({
      code: "unavailable",
    });
    expect(mocks.signOut).not.toHaveBeenCalled();
  });
});

describe("GET /settings/safety/export", () => {
  const get = () => GET(new NextRequest("https://mahol.test/settings/safety/export"));

  it("returns the caller's own export as a private JSON attachment", async () => {
    mocks.exportMyData.mockResolvedValue({
      exported_at: "2026-12-21T10:00:00Z",
      profile: { id: ME },
    });
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="mahol-data-2026-12-21.json"',
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(JSON.parse(await response.text())).toMatchObject({ profile: { id: ME } });
  });

  it("goes back to settings with a notice when the export fails (e.g. a deleted account)", async () => {
    mocks.exportMyData.mockRejectedValue(
      new MaholDbError("account_inactive", "account_inactive", null, null),
    );
    const response = await get();
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "https://mahol.test/settings/safety?export=failed",
    );
  });

  it("sends a signed-out visitor to sign in", async () => {
    mocks.user = null;
    const response = await get();
    expect(response.headers.get("location")).toBe("https://mahol.test/sign-in");
    expect(mocks.exportMyData).not.toHaveBeenCalled();
  });
});

describe("exportFileName", () => {
  it("uses the export date, else today's", () => {
    expect(exportFileName("2026-01-02T00:00:00Z")).toBe("mahol-data-2026-01-02.json");
    expect(exportFileName(undefined, new Date("2026-12-21T23:00:00Z"))).toBe(
      "mahol-data-2026-12-21.json",
    );
  });
});
