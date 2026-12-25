import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as PushServer from "@/lib/push/server";

const ME = "00000000-0000-4000-8000-000000000002";
const P256DH = "B".repeat(87);
const AUTH = "a".repeat(22);
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc";

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  save: vi.fn(),
  remove: vi.fn(),
  passes: vi.fn(),
}));

vi.mock("@/lib/auth-profile-enforce", () => ({ passesAccountGate: mocks.passes }));
vi.mock("@/lib/log", () => ({ withRequestContext: (_route: string, fn: unknown) => fn }));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: mocks.user },
        error: mocks.user ? null : new Error("no session"),
      }),
    },
  }),
}));
vi.mock("@/lib/push/server", async (importOriginal) => ({
  ...(await importOriginal<typeof PushServer>()),
  savePushSubscription: mocks.save,
  deletePushSubscription: mocks.remove,
}));

const { POST, DELETE } = await import("./route");

const body = { endpoint: ENDPOINT, keys: { p256dh: P256DH, auth: AUTH } };
const call = (
  handler: typeof POST,
  payload: unknown,
  headers: Record<string, string> = { "content-type": "application/json" },
) =>
  handler(
    new Request("https://mahol.test/api/push/subscription", {
      method: "POST",
      headers: { "user-agent": "TestBrowser/1", ...headers },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    }),
  );

beforeEach(() => {
  mocks.passes.mockReset().mockResolvedValue(true);
  mocks.user = { id: ME };
  mocks.save.mockReset().mockResolvedValue("saved");
  mocks.remove.mockReset().mockResolvedValue(undefined);
});

describe("POST /api/push/subscription", () => {
  it("saves the subscription for the signed-in user, never for an id from the body", async () => {
    const response = await call(POST, { ...body, user_id: "someone-else" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "saved" });
    expect(mocks.save).toHaveBeenCalledWith(expect.anything(), ME, body, "TestBrowser/1");
    expect(response.headers.get("cache-control")).toBe("no-store");
    // This browser's endpoint is remembered (httpOnly) so sign-out can delete the row server-side.
    const cookie = response.headers.get("set-cookie") ?? "";
    expect(cookie).toContain(`mahol-push-device=${encodeURIComponent(ENDPOINT)}`);
    expect(cookie.toLowerCase()).toContain("httponly");
  });

  it("answers 401 without a session and writes nothing", async () => {
    mocks.user = null;
    expect((await call(POST, body)).status).toBe(401);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("answers 409 when the endpoint belongs to another account, so the client re-subscribes", async () => {
    mocks.save.mockResolvedValue("conflict");
    const response = await call(POST, body);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ status: "conflict" });
  });

  it("rejects cross-site and non-JSON requests before looking at the session", async () => {
    expect(
      (
        await call(POST, body, {
          "content-type": "application/json",
          origin: "https://evil.example",
        })
      ).status,
    ).toBe(403);
    expect((await call(POST, body, { "content-type": "text/plain" })).status).toBe(415);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("rejects invalid subscriptions, including endpoints that are not push services", async () => {
    expect((await call(POST, { ...body, endpoint: "https://evil.example/x" })).status).toBe(400);
    expect((await call(POST, { endpoint: ENDPOINT })).status).toBe(400);
    expect((await call(POST, "{nope")).status).toBe(400);
    expect(mocks.save).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/push/subscription", () => {
  it("removes the signed-in user's row for the endpoint", async () => {
    const response = await call(DELETE, { endpoint: ENDPOINT });
    expect(response.status).toBe(200);
    expect(mocks.remove).toHaveBeenCalledWith(expect.anything(), ME, ENDPOINT);
    expect(response.headers.get("set-cookie")).toMatch(
      /mahol-push-device=;.*(Max-Age=0|Expires=)/i,
    );
  });

  it("needs a session and a valid body", async () => {
    mocks.user = null;
    expect((await call(DELETE, { endpoint: ENDPOINT })).status).toBe(401);
    mocks.user = { id: ME };
    expect((await call(DELETE, {})).status).toBe(400);
    expect(
      (await call(DELETE, { endpoint: ENDPOINT }, { "content-type": "text/plain" })).status,
    ).toBe(415);
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});

describe("the account gate on /api/push/subscription", () => {
  it("saves nothing for someone who may not pass, but still lets them unsubscribe", async () => {
    mocks.passes.mockResolvedValue(false);
    expect((await call(POST, body)).status).toBe(403);
    expect(mocks.save).not.toHaveBeenCalled();
    expect((await call(DELETE, { endpoint: ENDPOINT })).status).toBe(200);
  });
});
