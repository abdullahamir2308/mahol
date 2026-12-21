import type * as DbModule from "@mahol/db";
import { MaholDbError, type MaholClient } from "@mahol/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ServiceRoleClient } from "../supabase/service-role";

const mocks = vi.hoisted(() => ({ deleteMyAccount: vi.fn(), order: [] as string[] }));

vi.mock("../log", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("../supabase/service-role", () => ({ serviceRoleClient: () => null }));
vi.mock("@mahol/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  deleteMyAccount: mocks.deleteMyAccount,
}));

const { deleteAccount, removeUserFiles } = await import("./delete");

const UID = "00000000-0000-4000-8000-0000000000aa";
const userClient = {} as MaholClient;

function fakeAdmin(
  opts: {
    files?: string[];
    listError?: unknown;
    deleteError?: { status?: number; code?: string; message?: string } | null;
  } = {},
) {
  let files = [...(opts.files ?? [])];
  const removed: string[][] = [];
  const deleteUser = vi.fn(async (id: string) => {
    mocks.order.push(`deleteUser:${id}`);
    return { data: null, error: opts.deleteError ?? null };
  });
  const admin = {
    storage: {
      from: (bucket: string) => ({
        list: async (prefix: string) => {
          mocks.order.push(`list:${bucket}/${prefix}`);
          if (opts.listError) return { data: null, error: opts.listError };
          return { data: files.map((name) => ({ name })), error: null };
        },
        remove: async (names: string[]) => {
          removed.push(names);
          files = [];
          return { data: [], error: null };
        },
      }),
    },
    auth: { admin: { deleteUser } },
  } as unknown as ServiceRoleClient;
  return { admin, removed, deleteUser };
}

beforeEach(() => {
  mocks.order = [];
  mocks.deleteMyAccount.mockReset().mockImplementation(async () => {
    mocks.order.push("delete_my_account");
    return { alreadyDeleted: false };
  });
});

describe("deleteAccount", () => {
  it("runs the user's own RPC first, then removes their files and the auth user (service role)", async () => {
    const { admin, removed, deleteUser } = fakeAdmin({ files: ["a-front.jpg", "a-selfie.jpg"] });
    expect(await deleteAccount(userClient, UID, admin)).toEqual({
      ok: true,
      alreadyDeleted: false,
    });
    expect(mocks.deleteMyAccount).toHaveBeenCalledWith(userClient);
    expect(mocks.order[0]).toBe("delete_my_account");
    expect(mocks.order.at(-1)).toBe(`deleteUser:${UID}`);
    expect(removed).toEqual([[`${UID}/a-front.jpg`, `${UID}/a-selfie.jpg`]]);
    expect(deleteUser).toHaveBeenCalledOnce();
  });

  it("changes nothing when the server has no service-role key", async () => {
    expect(await deleteAccount(userClient, UID, null)).toEqual({ ok: false, code: "unavailable" });
    expect(mocks.deleteMyAccount).not.toHaveBeenCalled();
  });

  it("never touches the auth user when the RPC refuses", async () => {
    const { admin, deleteUser } = fakeAdmin();
    mocks.deleteMyAccount.mockRejectedValue(
      new MaholDbError("not_authenticated", "not_authenticated", null, null),
    );
    expect(await deleteAccount(userClient, UID, admin)).toEqual({
      ok: false,
      code: "not_authenticated",
    });
    mocks.deleteMyAccount.mockRejectedValue(new Error("network"));
    expect(await deleteAccount(userClient, UID, admin)).toEqual({ ok: false, code: "failed" });
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("is retry-safe: an already-deleted account or a user that is already gone still succeeds", async () => {
    mocks.deleteMyAccount.mockResolvedValue({ alreadyDeleted: true });
    const gone = fakeAdmin({
      deleteError: { status: 404, code: "user_not_found", message: "User not found" },
    });
    expect(await deleteAccount(userClient, UID, gone.admin)).toEqual({
      ok: true,
      alreadyDeleted: true,
    });
  });

  it("reports a failed auth delete (the person can retry)", async () => {
    const { admin } = fakeAdmin({ deleteError: { status: 500, message: "boom" } });
    expect(await deleteAccount(userClient, UID, admin)).toEqual({ ok: false, code: "failed" });
  });

  it("still deletes the auth user when removing files fails", async () => {
    const { admin, deleteUser } = fakeAdmin({ listError: { message: "storage down" } });
    expect(await deleteAccount(userClient, UID, admin)).toMatchObject({ ok: true });
    expect(deleteUser).toHaveBeenCalledOnce();
  });
});

describe("removeUserFiles", () => {
  it("lists only the person's own folder and removes nothing when it is empty", async () => {
    const { admin, removed } = fakeAdmin();
    expect(await removeUserFiles(admin, UID)).toBe(0);
    expect(mocks.order).toEqual([`list:host-verifications/${UID}`]);
    expect(removed).toEqual([]);
  });
});
