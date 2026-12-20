import type * as ReactModule from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  profile: null as Record<string, unknown> | null,
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof ReactModule>()),
  // One request, one answer: the tests below reset state between cases instead.
  cache: <T>(fn: T) => fn,
}));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound }));
vi.mock("@/lib/auth", () => ({
  getSessionUser: async () => mocks.user,
  getMyProfile: async () => mocks.profile,
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ marker: "user-client" }),
}));

const { getAdminContext, getAdminActor, requireAdminSection } = await import("./access");

const staff = (role: string, over: Record<string, unknown> = {}) => ({
  id: "u1",
  role,
  status: "active",
  deleted_at: null,
  ...over,
});

beforeEach(() => {
  mocks.user = { id: "u1" };
  mocks.profile = staff("moderator");
  mocks.notFound.mockClear();
});

describe("getAdminContext", () => {
  it("is null when signed out", async () => {
    mocks.user = null;
    expect(await getAdminContext()).toBeNull();
  });

  it.each(["user", "host", "", null])("is null for the role %s", async (role) => {
    mocks.profile = staff(role as string);
    expect(await getAdminContext()).toBeNull();
  });

  it("is null for a suspended, banned or deleted staff member", async () => {
    for (const over of [
      { status: "suspended" },
      { status: "banned" },
      { deleted_at: "2026-12-01T00:00:00Z" },
    ]) {
      mocks.profile = staff("admin", over);
      expect(await getAdminContext()).toBeNull();
    }
  });

  it("is null without a profile row", async () => {
    mocks.profile = null;
    expect(await getAdminContext()).toBeNull();
  });

  it("returns the role and a client that acts as the signed-in user", async () => {
    mocks.profile = staff("ambassador");
    const ctx = await getAdminContext();
    expect(ctx?.role).toBe("ambassador");
    expect(ctx?.client).toEqual({ marker: "user-client" });
  });
});

describe("requireAdminSection", () => {
  it("lets a moderator into moderation sections", async () => {
    await expect(requireAdminSection("reports")).resolves.toMatchObject({ role: "moderator" });
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it.each([
    ["moderator", "settings"],
    ["moderator", "ambassador"],
    ["ambassador", "reports"],
    ["ambassador", "users"],
    ["ambassador", "settings"],
  ] as const)("a %s gets a 404 on %s", async (role, section) => {
    mocks.profile = staff(role);
    await expect(requireAdminSection(section)).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("an admin may open everything", async () => {
    mocks.profile = staff("admin");
    for (const section of [
      "overview",
      "reports",
      "audit",
      "verifications",
      "users",
      "plans",
      "settings",
      "ambassador",
    ] as const) {
      await expect(requireAdminSection(section)).resolves.toMatchObject({ role: "admin" });
    }
  });

  it("a regular user gets a 404", async () => {
    mocks.profile = staff("user");
    await expect(requireAdminSection("overview")).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("getAdminActor", () => {
  it("answers not_authenticated when signed out", async () => {
    mocks.user = null;
    expect(await getAdminActor("reports")).toEqual({ ok: false, code: "not_authenticated" });
  });

  it("answers forbidden for the wrong role", async () => {
    mocks.profile = staff("user");
    expect(await getAdminActor("reports")).toEqual({ ok: false, code: "forbidden" });
    mocks.profile = staff("ambassador");
    expect(await getAdminActor("verifications")).toEqual({ ok: false, code: "forbidden" });
  });

  it("returns the context for the right role", async () => {
    const actor = await getAdminActor("users");
    expect(actor.ok).toBe(true);
  });
});
