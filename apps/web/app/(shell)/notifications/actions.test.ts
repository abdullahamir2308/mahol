import { chainStub } from "@/lib/testing/chain-stub";
import { encodeNotificationCursor } from "@mahol/core";
import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = { id: "00000000-0000-4000-8000-000000000001" };
const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({ actor: null as unknown, revalidate: vi.fn() }));

vi.mock("@/lib/log", () => ({ withActionContext: (_name: string, fn: unknown) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("../plans/_lib/actor", () => ({ getActor: async () => mocks.actor }));
vi.mock("next-intl/server", () => ({
  getTranslations: async () => {
    const t = (key: string) => key;
    t.has = () => false;
    return t;
  },
  getFormatter: async () => ({ relativeTime: () => "now" }),
}));

const { markNotificationsReadAction, markAllNotificationsReadAction, loadMoreNotificationsAction } =
  await import("./actions");

function signedIn(result: Parameters<typeof chainStub>[0] = {}) {
  const stub = chainStub(result);
  mocks.actor = { ok: true, user: USER, client: stub.client };
  return stub;
}

beforeEach(() => {
  mocks.actor = { ok: false, code: "not_authenticated" };
  mocks.revalidate.mockReset();
});

describe("markNotificationsReadAction", () => {
  it("writes only read_at, only on the person's own unread rows, then refreshes the badge", async () => {
    const stub = signedIn();
    expect(await markNotificationsReadAction({ ids: [ID_A, ID_B] })).toEqual({ status: "ok" });
    expect(stub.callsOf("from")).toEqual([["notifications"]]);
    const [patch] = stub.callsOf("update")[0]!;
    expect(Object.keys(patch as object)).toEqual(["read_at"]);
    expect(stub.callsOf("eq")).toEqual([["user_id", USER.id]]);
    expect(stub.callsOf("in")).toEqual([["id", [ID_A, ID_B]]]);
    expect(stub.callsOf("is")).toEqual([["read_at", null]]);
    expect(mocks.revalidate).toHaveBeenCalledWith("/", "layout");
  });

  it.each([
    ["no ids", { ids: [] }],
    ["a malformed id", { ids: ["nope"] }],
    ["no body", undefined],
  ])("rejects %s before touching the database", async (_name, input) => {
    const stub = signedIn();
    expect(await markNotificationsReadAction(input)).toEqual({
      status: "error",
      code: "invalid_input",
    });
    expect(stub.calls).toEqual([]);
  });

  it("ignores a user id sent along: the rows touched are always the signed-in person's", async () => {
    const stub = signedIn();
    await markNotificationsReadAction({
      ids: [ID_A],
      user_id: "99999999-9999-4999-8999-999999999999",
    });
    expect(stub.callsOf("eq")).toEqual([["user_id", USER.id]]);
  });

  it("needs a signed-in person", async () => {
    expect(await markNotificationsReadAction({ ids: [ID_A] })).toEqual({
      status: "error",
      code: "not_authenticated",
    });
  });

  it("throws when the database refuses, so the error is logged", async () => {
    signedIn({ error: { message: "nope", code: "XX000" } });
    await expect(markNotificationsReadAction({ ids: [ID_A] })).rejects.toThrow();
  });
});

describe("markAllNotificationsReadAction", () => {
  it("marks every unread notification of the person and nobody else's", async () => {
    const stub = signedIn();
    expect(await markAllNotificationsReadAction()).toEqual({ status: "ok" });
    expect(stub.callsOf("eq")).toEqual([["user_id", USER.id]]);
    expect(stub.callsOf("is")).toEqual([["read_at", null]]);
    expect(stub.callsOf("in")).toEqual([]);
    expect(mocks.revalidate).toHaveBeenCalledWith("/", "layout");
  });

  it("needs a signed-in person", async () => {
    expect(await markAllNotificationsReadAction()).toEqual({
      status: "error",
      code: "not_authenticated",
    });
  });
});

describe("loadMoreNotificationsAction", () => {
  const cursor = encodeNotificationCursor({
    createdAt: "2026-12-20T11:59:00.000Z",
    id: "00000000-0000-4000-8000-000000000199",
  });

  it("returns the next page as list items", async () => {
    signedIn({
      data: [
        {
          id: ID_A,
          type: "plan_updated",
          payload: {},
          read_at: null,
          created_at: "2026-12-20T11:00:00.000Z",
        },
      ],
    });
    const result = await loadMoreNotificationsAction({ cursor });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.items.map((item) => item.id)).toEqual([ID_A]);
    expect(result.nextCursor).toBeNull();
  });

  it.each([
    ["a made-up cursor", { cursor: "not-a-cursor" }],
    ["a filter smuggled in", { cursor: "x,id.gt.0|y" }],
    ["no cursor", {}],
  ])("rejects %s without querying", async (_name, input) => {
    const stub = signedIn();
    expect(await loadMoreNotificationsAction(input)).toEqual({
      status: "error",
      code: "invalid_input",
    });
    expect(stub.calls).toEqual([]);
  });

  it("needs a signed-in person", async () => {
    expect(await loadMoreNotificationsAction({ cursor })).toEqual({
      status: "error",
      code: "not_authenticated",
    });
  });
});
