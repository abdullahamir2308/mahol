import { describe, expect, it, vi } from "vitest";
import {
  disablePush,
  enablePush,
  getPushState,
  pushSupport,
  syncPushSubscription,
  SUBSCRIPTION_API,
  type PushEnv,
  type PushRegistrationLike,
  type PushSubscriptionLike,
} from "./client";
import { urlBase64ToUint8Array } from "./vapid";

const SAMPLE_APP_SERVER_ID =
  "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
const P256DH = "B".repeat(87);
const AUTH = "a".repeat(22);

function fakeSubscription(endpoint: string, key: string | null = SAMPLE_APP_SERVER_ID) {
  const subscription: PushSubscriptionLike & { unsubscribe: ReturnType<typeof vi.fn> } = {
    endpoint,
    options: { applicationServerKey: key ? urlBase64ToUint8Array(key).buffer : null },
    toJSON: () => ({ endpoint, keys: { p256dh: P256DH, auth: AUTH } }),
    unsubscribe: vi.fn(async () => true),
  };
  return subscription;
}

interface Setup {
  permission?: NotificationPermission;
  /** Answer to the permission prompt. */
  answer?: NotificationPermission;
  existing?: PushSubscriptionLike | null;
  /** Subscriptions the browser hands out, in order. */
  fresh?: PushSubscriptionLike[];
  /** Status the server answers each save with, in order (default 200). */
  statuses?: number[];
  vapidKey?: string | undefined;
  stored?: Record<string, string>;
  now?: number;
  overrides?: Partial<PushEnv>;
  noRegistration?: boolean;
}

function setup(options: Setup = {}) {
  const store = new Map(Object.entries(options.stored ?? {}));
  const fresh = [
    ...(options.fresh ?? [fakeSubscription("https://fcm.googleapis.com/fcm/send/NEW")]),
  ];
  const statuses = [...(options.statuses ?? [])];
  let current: PushSubscriptionLike | null = options.existing ?? null;
  const subscribe = vi.fn(async () => {
    current = fresh.shift() as PushSubscriptionLike;
    return current;
  });
  const registration: PushRegistrationLike = {
    pushManager: { getSubscription: vi.fn(async () => current), subscribe },
  };
  const requestPermission = vi.fn(async () => options.answer ?? "granted");
  const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) => ({
    ok: (statuses[0] ?? 200) < 300,
    status: statuses.shift() ?? 200,
  }));
  const env: PushEnv = {
    isSecureContext: true,
    hasServiceWorker: true,
    hasPushManager: true,
    hasNotification: true,
    permission: () => options.permission ?? "default",
    requestPermission,
    registration: async () => (options.noRegistration ? null : registration),
    fetch: fetchMock as unknown as typeof fetch,
    storage: {
      getItem: (key) => store.get(key) ?? null,
      setItem: (key, value) => void store.set(key, value),
      removeItem: (key) => void store.delete(key),
    },
    now: () => options.now ?? 1_000_000,
    vapidKey: "vapidKey" in options ? options.vapidKey : SAMPLE_APP_SERVER_ID,
    ...options.overrides,
  };
  const requests = () =>
    fetchMock.mock.calls.map(([url, init]) => ({
      url: String(url),
      method: init?.method,
      body: init?.body ? JSON.parse(init.body as string) : undefined,
    }));
  return { env, store, subscribe, requestPermission, fetchMock, requests, current: () => current };
}

describe("pushSupport", () => {
  it("names the first missing capability", () => {
    const { env } = setup();
    expect(pushSupport(env)).toEqual({ supported: true });
    expect(pushSupport({ ...env, isSecureContext: false })).toEqual({
      supported: false,
      reason: "insecure_context",
    });
    expect(pushSupport({ ...env, hasServiceWorker: false })).toEqual({
      supported: false,
      reason: "no_service_worker",
    });
    expect(pushSupport({ ...env, hasPushManager: false })).toEqual({
      supported: false,
      reason: "no_push_manager",
    });
    expect(pushSupport({ ...env, hasNotification: false })).toEqual({
      supported: false,
      reason: "no_notification_api",
    });
    expect(pushSupport({ ...env, vapidKey: undefined })).toEqual({
      supported: false,
      reason: "no_vapid_key",
    });
  });
});

describe("enablePush (called from a tap)", () => {
  it("asks permission, subscribes, saves on the server and remembers the opt-in", async () => {
    const { env, store, requestPermission, subscribe, requests } = setup();
    expect(await enablePush(env)).toEqual({ status: "enabled" });
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    });
    expect(requests()).toEqual([
      {
        url: SUBSCRIPTION_API,
        method: "POST",
        body: {
          endpoint: "https://fcm.googleapis.com/fcm/send/NEW",
          keys: { p256dh: P256DH, auth: AUTH },
        },
      },
    ]);
    expect(store.get("mahol.push.enabled")).toBe("on");
  });

  it("does not prompt again when permission was already granted", async () => {
    const { env, requestPermission } = setup({ permission: "granted" });
    expect(await enablePush(env)).toEqual({ status: "enabled" });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("stops at a denial, in the prompt or in browser settings, without subscribing", async () => {
    const asked = setup({ answer: "denied" });
    expect(await enablePush(asked.env)).toEqual({ status: "denied" });
    expect(asked.subscribe).not.toHaveBeenCalled();

    const blocked = setup({ permission: "denied" });
    expect(await enablePush(blocked.env)).toEqual({ status: "denied" });
    expect(blocked.requestPermission).not.toHaveBeenCalled();
  });

  it("treats a dismissed prompt as not now, without opting in", async () => {
    const { env, store, subscribe } = setup({ answer: "default" });
    expect(await enablePush(env)).toEqual({ status: "dismissed" });
    expect(subscribe).not.toHaveBeenCalled();
    expect(store.has("mahol.push.enabled")).toBe(false);
  });

  it("never prompts on an unsupported browser", async () => {
    const { env, requestPermission } = setup({ vapidKey: undefined });
    expect(await enablePush(env)).toEqual({ status: "unsupported", reason: "no_vapid_key" });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("reports a signed-out user without opting in", async () => {
    const { env, store } = setup({ statuses: [401] });
    expect(await enablePush(env)).toEqual({ status: "not_signed_in" });
    expect(store.has("mahol.push.enabled")).toBe(false);
  });

  it("makes a fresh subscription when the endpoint belongs to another account on this device", async () => {
    const first = fakeSubscription("https://fcm.googleapis.com/fcm/send/SHARED");
    const second = fakeSubscription("https://fcm.googleapis.com/fcm/send/MINE");
    const { env, requests, store } = setup({ fresh: [first, second], statuses: [409, 200] });
    expect(await enablePush(env)).toEqual({ status: "enabled" });
    expect(first.unsubscribe).toHaveBeenCalled();
    expect(requests().map((r) => r.body.endpoint)).toEqual([
      "https://fcm.googleapis.com/fcm/send/SHARED",
      "https://fcm.googleapis.com/fcm/send/MINE",
    ]);
    expect(store.get("mahol.push.enabled")).toBe("on");
  });

  it("gives up after one retry rather than looping", async () => {
    const a = fakeSubscription("https://fcm.googleapis.com/fcm/send/A");
    const b = fakeSubscription("https://fcm.googleapis.com/fcm/send/B");
    const { env, requests } = setup({ fresh: [a, b], statuses: [409, 409] });
    expect(await enablePush(env)).toEqual({ status: "error" });
    expect(requests()).toHaveLength(2);
  });

  it("returns an error, not an exception, for server and browser failures", async () => {
    expect(await enablePush(setup({ statuses: [500] }).env)).toEqual({ status: "error" });
    expect(await enablePush(setup({ noRegistration: true }).env)).toEqual({ status: "error" });
    const throwing = setup();
    throwing.subscribe.mockRejectedValueOnce(new Error("AbortError"));
    expect(await enablePush(throwing.env)).toEqual({ status: "error" });
  });
});

describe("disablePush", () => {
  it("removes the server row first, then the browser subscription, then the opt-in", async () => {
    const existing = fakeSubscription("https://fcm.googleapis.com/fcm/send/MINE");
    const { env, store, requests } = setup({
      existing,
      stored: { "mahol.push.enabled": "on", "mahol.push.synced": "x|1" },
    });
    await disablePush(env);
    expect(requests()).toEqual([
      {
        url: SUBSCRIPTION_API,
        method: "DELETE",
        body: { endpoint: "https://fcm.googleapis.com/fcm/send/MINE" },
      },
    ]);
    expect(existing.unsubscribe).toHaveBeenCalled();
    expect(store.size).toBe(0);
  });

  it("still unsubscribes when the server cannot be reached", async () => {
    const existing = fakeSubscription("https://fcm.googleapis.com/fcm/send/MINE");
    const { env } = setup({
      existing,
      overrides: { fetch: (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch },
    });
    await expect(disablePush(env)).resolves.toBeUndefined();
    expect(existing.unsubscribe).toHaveBeenCalled();
  });

  it("is harmless when nothing is subscribed", async () => {
    const { env, fetchMock } = setup({ stored: { "mahol.push.enabled": "on" } });
    await disablePush(env);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("getPushState", () => {
  it("reflects support, permission, opt-in and the live subscription", async () => {
    expect(await getPushState(setup({ vapidKey: undefined }).env)).toEqual({
      state: "unsupported",
      reason: "no_vapid_key",
    });
    expect(await getPushState(setup({ permission: "denied" }).env)).toEqual({ state: "denied" });
    expect(await getPushState(setup({ permission: "default" }).env)).toEqual({ state: "off" });
    expect(await getPushState(setup({ permission: "granted" }).env)).toEqual({ state: "off" }); // not opted in here
    const existing = fakeSubscription("https://fcm.googleapis.com/fcm/send/MINE");
    expect(
      await getPushState(
        setup({ permission: "granted", existing, stored: { "mahol.push.enabled": "on" } }).env,
      ),
    ).toEqual({ state: "on" });
    expect(
      await getPushState(
        setup({ permission: "granted", stored: { "mahol.push.enabled": "on" } }).env,
      ),
    ).toEqual({ state: "off" });
  });
});

describe("syncPushSubscription (silent upkeep, never prompts)", () => {
  const optedIn = { "mahol.push.enabled": "on" };

  it("does nothing for someone who has not opted in, or has revoked permission", async () => {
    for (const options of [
      { permission: "granted" as const },
      { permission: "denied" as const, stored: optedIn },
      { permission: "default" as const, stored: optedIn },
    ]) {
      const { env, fetchMock, requestPermission, subscribe } = setup(options);
      expect(await syncPushSubscription(env)).toBe("inactive");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(requestPermission).not.toHaveBeenCalled();
      expect(subscribe).not.toHaveBeenCalled();
    }
  });

  it("re-creates a subscription that expired (the server deletes a row on 404/410)", async () => {
    const { env, subscribe, requestPermission, requests } = setup({
      permission: "granted",
      stored: optedIn,
    });
    expect(await syncPushSubscription(env)).toBe("resubscribed");
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(requestPermission).not.toHaveBeenCalled();
    expect(requests()[0]).toMatchObject({
      method: "POST",
      body: { endpoint: "https://fcm.googleapis.com/fcm/send/NEW" },
    });
  });

  it("refreshes the server's copy at most once a day", async () => {
    const existing = fakeSubscription("https://fcm.googleapis.com/fcm/send/MINE");
    const recent = {
      ...optedIn,
      "mahol.push.synced": `${existing.endpoint}|${1_000_000 - 3_600_000}`,
    };
    const fresh = setup({ permission: "granted", existing, stored: recent });
    expect(await syncPushSubscription(fresh.env)).toBe("fresh");
    expect(fresh.fetchMock).not.toHaveBeenCalled();

    const old = {
      ...optedIn,
      "mahol.push.synced": `${existing.endpoint}|${1_000_000 - 25 * 3_600_000}`,
    };
    const stale = setup({ permission: "granted", existing, stored: old });
    expect(await syncPushSubscription(stale.env)).toBe("synced");
    expect(stale.requests()).toHaveLength(1);
    expect(stale.subscribe).not.toHaveBeenCalled();
  });

  it("replaces a subscription made with a different VAPID key (key rotation)", async () => {
    const otherKey =
      "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";
    const stale = fakeSubscription("https://fcm.googleapis.com/fcm/send/OLDKEY", otherKey);
    const replacement = fakeSubscription("https://fcm.googleapis.com/fcm/send/NEWKEY");
    const { env, requests } = setup({
      permission: "granted",
      existing: stale,
      fresh: [replacement],
      stored: optedIn,
    });
    expect(await syncPushSubscription(env)).toBe("synced");
    expect(stale.unsubscribe).toHaveBeenCalled();
    expect(requests().map((r) => `${r.method} ${r.body.endpoint}`)).toEqual([
      "DELETE https://fcm.googleapis.com/fcm/send/OLDKEY",
      "POST https://fcm.googleapis.com/fcm/send/NEWKEY",
    ]);
  });

  it("reports a signed-out session and swallows failures", async () => {
    expect(
      await syncPushSubscription(
        setup({ permission: "granted", stored: optedIn, statuses: [401] }).env,
      ),
    ).toBe("not_signed_in");
    expect(
      await syncPushSubscription(
        setup({ permission: "granted", stored: optedIn, statuses: [500] }).env,
      ),
    ).toBe("error");
    const throwing = setup({ permission: "granted", stored: optedIn });
    throwing.subscribe.mockRejectedValueOnce(new Error("boom"));
    expect(await syncPushSubscription(throwing.env)).toBe("error");
  });
});

describe("urlBase64ToUint8Array", () => {
  it("decodes an unpadded base64url key to 65 bytes", () => {
    const bytes = urlBase64ToUint8Array(SAMPLE_APP_SERVER_ID);
    expect(bytes).toHaveLength(65);
    expect(bytes[0]).toBe(4);
  });
});
