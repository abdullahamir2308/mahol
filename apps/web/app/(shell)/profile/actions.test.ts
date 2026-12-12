import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, type FakeResult, type RecordedCall } from "../plans/_lib/fake-supabase";

const ME = "00000000-0000-4000-8000-000000000002";
const CITY = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";

const mocks = vi.hoisted(() => ({
  actor: null as unknown,
  cookieSet: vi.fn(),
  revalidate: vi.fn(),
}));

vi.mock("@/lib/log", () => ({ withActionContext: (_name: string, fn: unknown) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: mocks.cookieSet }) }));
vi.mock("../plans/_lib/actor", () => ({ getActor: async () => mocks.actor }));

const { updateProfileAction } = await import("./actions");

const valid = { firstName: "Sana", lastInitial: "k", cityId: CITY, locale: "ur", bio: " Hello " };

function signIn(respond: (call: RecordedCall) => FakeResult | undefined) {
  const db = fakeSupabase(respond);
  mocks.actor = { ok: true, user: { id: ME }, client: db.client };
  return db;
}

const happy = (call: RecordedCall): FakeResult | undefined =>
  call.table === "cities" ? { data: { id: CITY } } : { data: { id: ME } };

beforeEach(() => {
  mocks.actor = { ok: false, code: "not_authenticated" };
  mocks.cookieSet.mockReset();
  mocks.revalidate.mockReset();
});

describe("updateProfileAction", () => {
  it("writes only the allowed columns, on the caller's own row", async () => {
    const db = signIn(happy);
    expect(await updateProfileAction(valid)).toEqual({ status: "saved" });

    const update = db.calls.find((c) => c.table === "profiles");
    expect(update).toMatchObject({ op: "update" });
    expect(update?.payload).toEqual({
      first_name: "Sana",
      last_initial: "K",
      city_id: CITY,
      locale: "ur",
      bio: "Hello",
    });
    expect(update?.filters).toEqual([{ kind: "eq", column: "id", value: ME }]);
    expect(mocks.cookieSet).toHaveBeenCalledWith(
      expect.objectContaining({ name: "NEXT_LOCALE", value: "ur" }),
    );
    expect(mocks.revalidate).toHaveBeenCalledWith("/profile");
  });

  it("cannot be used to change gender or any protected column, even when sent", async () => {
    const db = signIn(happy);
    await updateProfileAction({
      ...valid,
      gender: "male",
      role: "admin",
      is_verified_host: true,
      status: "active",
      hide_from_men: true,
    });
    const keys = Object.keys(db.calls.find((c) => c.table === "profiles")?.payload as object);
    expect(keys.sort()).toEqual(["bio", "city_id", "first_name", "last_initial", "locale"]);
  });

  it("returns field errors without writing", async () => {
    const db = signIn(happy);
    const result = await updateProfileAction({ ...valid, firstName: "", bio: "x".repeat(501) });
    expect(result).toEqual({
      status: "invalid",
      errors: { firstName: "first_name_required", bio: "bio_too_long" },
    });
    expect(db.calls).toHaveLength(0);
    expect(mocks.cookieSet).not.toHaveBeenCalled();
  });

  it("refuses a city that is not live", async () => {
    const db = signIn((call) => (call.table === "cities" ? { data: null } : happy(call)));
    expect(await updateProfileAction(valid)).toEqual({
      status: "invalid",
      errors: { cityId: "city_required" },
    });
    expect(db.calls.some((c) => c.table === "profiles")).toBe(false);
  });

  it("asks a signed-out caller to sign in", async () => {
    expect(await updateProfileAction(valid)).toEqual({
      status: "error",
      code: "not_authenticated",
    });
  });

  it("reports a save that touched no row, and throws a database failure", async () => {
    signIn((call) => (call.table === "profiles" ? { data: null } : happy(call)));
    expect(await updateProfileAction(valid)).toEqual({ status: "error", code: "save_failed" });
    expect(mocks.cookieSet).not.toHaveBeenCalled();

    signIn((call) =>
      call.table === "profiles"
        ? { error: { message: "gender_locked", code: "P0001" } }
        : happy(call),
    );
    await expect(updateProfileAction(valid)).rejects.toMatchObject({ code: "gender_locked" });

    signIn((call) => (call.table === "cities" ? { error: { message: "boom" } } : undefined));
    await expect(updateProfileAction(valid)).rejects.toMatchObject({ name: "MaholDbError" });
  });
});
