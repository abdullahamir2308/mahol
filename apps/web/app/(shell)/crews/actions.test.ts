import { chainStub } from "@/lib/testing/chain-stub";
import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = { id: "00000000-0000-4000-8000-000000000001" };
const CREW = "88888888-8888-4888-8888-888888888888";
const mocks = vi.hoisted(() => ({ actor: null as unknown, revalidate: vi.fn() }));

vi.mock("@/lib/log", () => ({ withActionContext: (_name: string, fn: unknown) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next-intl/server", () => ({
  getTranslations: async (namespace: string) => (key: string) => `${namespace}.${key}`,
}));
vi.mock("../plans/_lib/actor", () => ({ getActor: async () => mocks.actor }));

const { leaveCrewAction } = await import("./actions");

function signedIn(result: Parameters<typeof chainStub>[0] = {}) {
  const stub = chainStub(result);
  mocks.actor = { ok: true, user: USER, client: stub.client };
  return stub;
}

beforeEach(() => {
  mocks.actor = { ok: false, code: "not_authenticated" };
  mocks.revalidate.mockReset();
});

describe("leaveCrewAction", () => {
  it("removes only the signed-in person's own membership row", async () => {
    const stub = signedIn();
    expect(await leaveCrewAction({ crewId: CREW })).toEqual({ status: "ok" });
    expect(stub.callsOf("from")).toEqual([["crew_members"]]);
    expect(stub.callsOf("delete")).toHaveLength(1);
    expect(stub.callsOf("eq")).toEqual([
      ["crew_id", CREW],
      ["user_id", USER.id],
    ]);
    expect(mocks.revalidate).toHaveBeenCalledWith("/crews");
    expect(mocks.revalidate).toHaveBeenCalledWith(`/crews/${CREW}`);
  });

  it("ignores a user id sent along", async () => {
    const stub = signedIn();
    await leaveCrewAction({ crewId: CREW, userId: "99999999-9999-4999-8999-999999999999" });
    expect(stub.callsOf("eq")).toEqual([
      ["crew_id", CREW],
      ["user_id", USER.id],
    ]);
  });

  it("rejects a malformed id without touching the database", async () => {
    const stub = signedIn();
    expect(await leaveCrewAction({ crewId: "nope" })).toMatchObject({
      status: "error",
      code: "invalid_input",
      message: "crews.errors.invalid_input",
    });
    expect(stub.calls).toEqual([]);
  });

  it("needs a signed-in person", async () => {
    expect(await leaveCrewAction({ crewId: CREW })).toMatchObject({ code: "not_authenticated" });
  });

  it("throws when the database refuses, so it is reported", async () => {
    signedIn({ error: { message: "boom", code: "XX000" } });
    await expect(leaveCrewAction({ crewId: CREW })).rejects.toThrow();
  });
});
