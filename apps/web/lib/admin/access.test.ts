import type * as ReactModule from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  profile: null as Record<string, unknown> | null,
  path: undefined as string | undefined,
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  }),
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof ReactModule>()),
  // One request, one answer: the tests below reset state between cases instead.
  cache: <T>(fn: T) => fn,
}));
vi.mock("@/lib/auth-profile-enforce", () => ({ enforceAccountGate: async () => undefined }));
vi.mock("next/navigation", () => ({ notFound: mocks.notFound, redirect: mocks.redirect }));
vi.mock("@/lib/auth", () => ({
  getSessionUser: async () => mocks.user,
  getMyProfile: async () => mocks.profile,
  currentPath: async () => mocks.path,
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({ marker: "user-client" }),
}));

const { getAdminContext, getAdminActor, requireAdminSection, requireStaff } =
  await import("./access");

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
  mocks.path = undefined;
  mocks.notFound.mockClear();
  mocks.redirect.mockClear();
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
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("someone who is signed out is sent to sign in and back to the page they asked for", async () => {
    mocks.user = null;
    mocks.path = "/admin/reports?status=actioned";
    await expect(requireAdminSection("reports")).rejects.toThrow(
      `NEXT_REDIRECT:/sign-in?next=${encodeURIComponent("/admin/reports?status=actioned")}`,
    );
    expect(mocks.notFound).not.toHaveBeenCalled();
  });

  it("falls back to /admin as the way back when the path is unknown", async () => {
    mocks.user = null;
    await expect(requireAdminSection("overview")).rejects.toThrow(
      `NEXT_REDIRECT:/sign-in?next=${encodeURIComponent("/admin")}`,
    );
  });

  it("a signed-in person whose account is suspended gets a 404, not a sign-in loop", async () => {
    mocks.profile = staff("admin", { status: "suspended" });
    await expect(requireAdminSection("overview")).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});

describe("requireStaff (the layout)", () => {
  it("returns the staff member, redirects the signed-out and 404s the rest", async () => {
    await expect(requireStaff()).resolves.toMatchObject({ role: "moderator" });
    mocks.user = null;
    await expect(requireStaff()).rejects.toThrow("NEXT_REDIRECT:/sign-in?next=");
    mocks.user = { id: "u1" };
    mocks.profile = staff("user");
    await expect(requireStaff()).rejects.toThrow("NEXT_NOT_FOUND");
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
