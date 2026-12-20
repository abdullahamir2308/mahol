import { chainStub } from "@/lib/testing/chain-stub";
import { beforeEach, describe, expect, it, vi } from "vitest";

const USER = { id: "00000000-0000-4000-8000-000000000001" };
const mocks = vi.hoisted(() => ({ actor: null as unknown, revalidate: vi.fn() }));

vi.mock("@/lib/log", () => ({ withActionContext: (_name: string, fn: unknown) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("../../plans/_lib/actor", () => ({ getActor: async () => mocks.actor }));

const { saveNotificationPrefsAction } = await import("./actions");

const ALL_ON = { chat: true, reminders: true, requests: true, social: true };

function signedIn(result: Parameters<typeof chainStub>[0] = { data: { id: USER.id } }) {
  const stub = chainStub(result);
  mocks.actor = { ok: true, user: USER, client: stub.client };
  return stub;
}

beforeEach(() => {
  mocks.actor = { ok: false, code: "not_authenticated" };
  mocks.revalidate.mockReset();
});

describe("saveNotificationPrefsAction", () => {
  it("writes the four switches to the person's own profile row, and only that column", async () => {
    const stub = signedIn();
    const prefs = { ...ALL_ON, chat: false };
    expect(await saveNotificationPrefsAction(prefs)).toEqual({ status: "saved" });
    expect(stub.callsOf("from")).toEqual([["profiles"]]);
    expect(stub.callsOf("update")).toEqual([[{ notification_prefs: prefs }]]);
    expect(stub.callsOf("eq")).toEqual([["id", USER.id]]);
    expect(mocks.revalidate).toHaveBeenCalledWith("/settings/notifications");
  });

  it.each([
    ["a missing key", { chat: true, reminders: true, requests: true }],
    ["a string instead of a boolean", { ...ALL_ON, chat: "no" }],
    ["an unknown key", { ...ALL_ON, marketing: true }],
    ["nothing", undefined],
  ])("rejects %s without writing", async (_name, input) => {
    const stub = signedIn();
    expect(await saveNotificationPrefsAction(input)).toEqual({
      status: "error",
      code: "invalid_input",
    });
    expect(stub.calls).toEqual([]);
  });

  it("needs a signed-in person", async () => {
    expect(await saveNotificationPrefsAction(ALL_ON)).toEqual({
      status: "error",
      code: "not_authenticated",
    });
  });

  it("reports a save that matched no row", async () => {
    signedIn({ data: null });
    expect(await saveNotificationPrefsAction(ALL_ON)).toEqual({
      status: "error",
      code: "save_failed",
    });
  });

  it("throws when the database refuses", async () => {
    signedIn({ error: { message: "nope", code: "XX000" } });
    await expect(saveNotificationPrefsAction(ALL_ON)).rejects.toThrow();
  });
});
