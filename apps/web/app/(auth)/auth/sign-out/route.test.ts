import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ME = "00000000-0000-4000-8000-000000000002";
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/device-1";

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  signOut: vi.fn(),
  remove: vi.fn(),
  order: [] as string[],
}));

vi.mock("../../../../lib/log", () => ({
  withRequestContext: (_route: string, fn: unknown) => fn,
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("../../../../lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: mocks.user }, error: null }),
      signOut: mocks.signOut,
    },
  }),
}));
vi.mock("../../../../lib/push/server", () => ({ deletePushSubscription: mocks.remove }));

const { POST } = await import("./route");

const post = (cookie?: string) =>
  POST(
    new NextRequest("https://mahol.test/auth/sign-out", {
      method: "POST",
      headers: cookie ? { cookie } : {},
    }),
  );

beforeEach(() => {
  mocks.user = { id: ME };
  mocks.order = [];
  mocks.signOut.mockReset().mockImplementation(async () => {
    mocks.order.push("signOut");
    return { error: null };
  });
  mocks.remove.mockReset().mockImplementation(async () => {
    mocks.order.push("deletePush");
  });
});

describe("POST /auth/sign-out", () => {
  it("deletes this device's push row server-side before ending the session", async () => {
    const response = await post(`mahol-push-device=${encodeURIComponent(ENDPOINT)}`);
    expect(mocks.remove).toHaveBeenCalledWith(expect.anything(), ME, ENDPOINT);
    expect(mocks.order).toEqual(["deletePush", "signOut"]);
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://mahol.test/");
    const cookies = response.headers.getSetCookie().join("\n");
    expect(cookies).toMatch(/mahol-push-device=;/);
    expect(cookies).toMatch(/mahol-onboarded=;/);
  });

  it("signs out without a push cookie, or with one that is not a push service URL", async () => {
    await post();
    await post("mahol-push-device=https%3A%2F%2Fevil.example%2Fx");
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.signOut).toHaveBeenCalledTimes(2);
  });

  it("never lets a failed push cleanup block sign-out", async () => {
    mocks.remove.mockRejectedValue(new Error("db down"));
    const response = await post(`mahol-push-device=${encodeURIComponent(ENDPOINT)}`);
    expect(mocks.signOut).toHaveBeenCalledOnce();
    expect(response.status).toBe(303);
  });

  it("skips the push cleanup when the session already ended", async () => {
    mocks.user = null;
    await post(`mahol-push-device=${encodeURIComponent(ENDPOINT)}`);
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(mocks.signOut).toHaveBeenCalledOnce();
  });
});
