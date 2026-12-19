import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const ORIGIN = "https://mahol.test";

interface FakeClient {
  url: string;
  focus: ReturnType<typeof vi.fn>;
  navigate: ReturnType<typeof vi.fn>;
}

function fakeClient(
  url: string,
  behaviour: { focusFails?: boolean; navigateFails?: boolean } = {},
) {
  const client: FakeClient = {
    url,
    focus: vi.fn(async () => {
      if (behaviour.focusFails) throw new Error("cannot focus");
      return client;
    }),
    navigate: vi.fn(async (next: string) => {
      if (behaviour.navigateFails) throw new Error("not controlled");
      client.url = next;
      return client;
    }),
  };
  return client;
}

/** Evaluates public/sw.js in a sandbox with a fake registration and clients, and records its listeners. */
function loadWorker(
  options: {
    windows?: FakeClient[];
    fetchImpl?: (url: string, init: RequestInit) => Promise<{ ok: boolean }>;
    subscribe?: (opts: unknown) => Promise<unknown>;
  } = {},
) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const openWindow = vi.fn(async (_url: string) => null);
  const fetchCalls: { url: string; init: RequestInit }[] = [];
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (event: unknown) => void) => void (listeners[type] = fn),
    skipWaiting: async () => undefined,
    registration: {
      showNotification: vi.fn(async (title: string, opts: Record<string, unknown>) => {
        shown.push({ title, options: opts });
      }),
      pushManager: { subscribe: vi.fn(options.subscribe ?? (async () => null)) },
    },
    clients: {
      claim: async () => undefined,
      matchAll: vi.fn(async () => options.windows ?? []),
      openWindow,
    },
  };
  const context = createContext({
    self,
    URL,
    Response,
    Request,
    Promise,
    Date,
    caches: {
      open: async () => ({ addAll: async () => undefined }),
      keys: async () => [],
      match: async () => undefined,
    },
    fetch: async (url: string, init: RequestInit) => {
      fetchCalls.push({ url, init });
      return options.fetchImpl ? options.fetchImpl(url, init) : { ok: true };
    },
  });
  runInContext(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), context);

  /** Fires an event and waits for whatever it passed to waitUntil. */
  const fire = async (type: string, event: Record<string, unknown>) => {
    let pending: Promise<unknown> = Promise.resolve();
    listeners[type]?.({ ...event, waitUntil: (p: Promise<unknown>) => void (pending = p) });
    await pending;
  };
  const push = (data: unknown) =>
    fire("push", {
      data:
        data === undefined
          ? null
          : { json: () => (typeof data === "string" ? JSON.parse(data) : data) },
    });
  const click = async (url: unknown) => {
    const close = vi.fn();
    await fire("notificationclick", {
      notification: { close, data: url === undefined ? undefined : { url } },
    });
    return close;
  };

  return { listeners, shown, openWindow, fetchCalls, self, fire, push, click };
}

describe("service worker: push", () => {
  it("registers the three push listeners next to the offline-shell ones", () => {
    const { listeners } = loadWorker();
    for (const type of [
      "install",
      "activate",
      "fetch",
      "push",
      "notificationclick",
      "pushsubscriptionchange",
    ]) {
      expect(listeners[type], type).toBeTypeOf("function");
    }
  });

  it("shows the notification the server sent", async () => {
    const { push, shown } = loadWorker();
    await push({
      v: 1,
      id: "n1",
      title: "You're going",
      body: "Your spot is confirmed.",
      url: "/p/3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e",
      tag: "request_approved:n1",
      lang: "en",
    });
    expect(shown).toHaveLength(1);
    expect(shown[0]?.title).toBe("You're going");
    expect(shown[0]?.options).toMatchObject({
      body: "Your spot is confirmed.",
      icon: "/icons/icon-192.png",
      lang: "en",
      dir: "auto",
      tag: "request_approved:n1",
      renotify: true,
      data: { url: "/p/3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e", id: "n1" },
    });
  });

  it("marks Urdu notifications with their language", async () => {
    const { push, shown } = loadWorker();
    await push({
      title: "آپ جا رہے ہیں",
      body: "وہاں ملتے ہیں۔",
      url: "/notifications",
      lang: "ur",
    });
    expect(shown[0]?.title).toBe("آپ جا رہے ہیں");
    expect(shown[0]?.options).toMatchObject({ lang: "ur", dir: "auto" });
  });

  it("does not ask to re-alert when there is no tag", async () => {
    const { push, shown } = loadWorker();
    await push({ title: "Hello", body: "x", url: "/notifications" });
    expect(shown[0]?.options).not.toHaveProperty("tag");
    expect(shown[0]?.options).not.toHaveProperty("renotify");
  });

  it("still shows something for an empty or garbled push (browsers require a visible notification)", async () => {
    for (const data of [undefined, "{not json", { title: "" }, { title: 42 }, "null"]) {
      const worker = loadWorker();
      // "{not json" makes data.json() throw inside the worker; the others parse to unusable objects.
      await worker.push(data);
      expect(worker.shown, JSON.stringify(data)).toHaveLength(1);
      expect(worker.shown[0]?.title).toBe("Mahol");
      expect(worker.shown[0]?.options).toMatchObject({ data: { url: "/notifications" } });
    }
  });

  it("never lets a payload point the click at another site", async () => {
    for (const url of [
      "https://evil.example/phish",
      "//evil.example/phish",
      "/\\evil.example",
      "javascript:alert(1)",
      "p/123",
      42,
      null,
    ]) {
      const { push, shown } = loadWorker();
      await push({ title: "t", body: "b", url });
      expect(shown[0]?.options.data, String(url)).toMatchObject({ url: "/notifications" });
    }
  });

  it("rejects control characters and backslashes that URL parsers would quietly turn into another host", async () => {
    for (const url of [
      "/\t/evil.example", // the parser drops the tab: "//evil.example"
      "/\n/evil.example",
      "/\r/evil.example",
      "/p/1\u0000",
      "/p/1\u007f",
      "/p/1\u0085",
      "/\\/evil.example",
      "/p\\evil.example",
      " /p/1",
      "\t/p/1",
      "",
    ]) {
      const { push, shown } = loadWorker();
      await push({ title: "t", body: "b", url });
      expect(shown[0]?.options.data, JSON.stringify(url)).toMatchObject({ url: "/notifications" });
    }
  });

  it("passes ordinary paths through, normalised, and keeps the query and fragment", async () => {
    const cases: [string, string][] = [
      ["/p/3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e", "/p/3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e"],
      ["/p/abc/../chat", "/p/chat"],
      ["/plans/1/requests?tab=waitlist#top", "/plans/1/requests?tab=waitlist#top"],
      ["/u/%D8%B9%D9%84%DB%8C", "/u/%D8%B9%D9%84%DB%8C"],
      ["/%2F%2Fevil.example", "/%2F%2Fevil.example"], // an encoded slash is a path character, not a host
    ];
    for (const [url, expected] of cases) {
      const { push, shown } = loadWorker();
      await push({ title: "t", body: "b", url });
      expect(shown[0]?.options.data, url).toMatchObject({ url: expected });
    }
  });

  it("keeps oversized text within notification limits", async () => {
    const { push, shown } = loadWorker();
    await push({ title: "t".repeat(500), body: "b".repeat(2000), url: "/notifications" });
    expect((shown[0]?.title ?? "").length).toBeLessThanOrEqual(120);
    expect(String(shown[0]?.options.body).length).toBeLessThanOrEqual(300);
  });
});

describe("service worker: notification click", () => {
  const target = `${ORIGIN}/p/3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e`;
  const path = "/p/3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";

  it("closes the notification and opens the page in a new window when none is open", async () => {
    const { click, openWindow } = loadWorker();
    const close = await click(path);
    expect(close).toHaveBeenCalledTimes(1);
    expect(openWindow).toHaveBeenCalledWith(target);
  });

  it("focuses an open Mahol window and takes it to the page", async () => {
    const open = fakeClient(`${ORIGIN}/discover`);
    const { click, openWindow } = loadWorker({ windows: [open] });
    await click(path);
    expect(open.focus).toHaveBeenCalled();
    expect(open.navigate).toHaveBeenCalledWith(target);
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("only focuses a window that is already on the page", async () => {
    const open = fakeClient(target);
    const { click, openWindow } = loadWorker({ windows: [open] });
    await click(path);
    expect(open.focus).toHaveBeenCalled();
    expect(open.navigate).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("ignores windows of other sites", async () => {
    const other = fakeClient("https://example.org/");
    const { click, openWindow } = loadWorker({ windows: [other] });
    await click(path);
    expect(other.focus).not.toHaveBeenCalled();
    expect(openWindow).toHaveBeenCalledWith(target);
  });

  it("opens a new window when the existing one cannot be navigated", async () => {
    const stuck = fakeClient(`${ORIGIN}/discover`, { navigateFails: true });
    const { click, openWindow } = loadWorker({ windows: [stuck] });
    await click(path);
    expect(openWindow).toHaveBeenCalledWith(target);
  });

  it("falls back to the notifications list for a missing or unsafe url", async () => {
    for (const url of [
      undefined,
      "https://evil.example/",
      "//evil.example",
      "javascript:alert(1)",
      "/\t/evil.example",
      "/\\evil.example",
    ]) {
      const { click, openWindow } = loadWorker();
      await click(url);
      expect(openWindow, String(url)).toHaveBeenCalledWith(`${ORIGIN}/notifications`);
    }
  });
});

describe("service worker: pushsubscriptionchange", () => {
  const key = new Uint8Array([4, 1, 2, 3]).buffer;
  const newSub = (endpoint: string) => ({
    endpoint,
    toJSON: () => ({ endpoint, keys: { p256dh: "P", auth: "A" } }),
  });

  it("re-subscribes with the old key, saves the new subscription and drops the old one", async () => {
    const created = newSub("https://fcm.googleapis.com/fcm/send/NEW");
    const { fire, fetchCalls, self } = loadWorker({ subscribe: async () => created });
    await fire("pushsubscriptionchange", {
      oldSubscription: {
        endpoint: "https://fcm.googleapis.com/fcm/send/OLD",
        options: { applicationServerKey: key },
      },
      newSubscription: null,
    });

    expect(self.registration.pushManager.subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
    expect(fetchCalls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      "POST /api/push/subscription",
      "DELETE /api/push/subscription",
    ]);
    expect(JSON.parse(fetchCalls[0]?.init.body as string)).toEqual({
      endpoint: "https://fcm.googleapis.com/fcm/send/NEW",
      keys: { p256dh: "P", auth: "A" },
    });
    expect(JSON.parse(fetchCalls[1]?.init.body as string)).toEqual({
      endpoint: "https://fcm.googleapis.com/fcm/send/OLD",
    });
    expect(fetchCalls[0]?.init).toMatchObject({
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
    });
  });

  it("uses the new subscription the browser already made (Firefox)", async () => {
    const { fire, fetchCalls, self } = loadWorker();
    await fire("pushsubscriptionchange", {
      oldSubscription: null,
      newSubscription: newSub("https://updates.push.services.mozilla.com/wpush/v2/NEW"),
    });
    expect(self.registration.pushManager.subscribe).not.toHaveBeenCalled();
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]?.init.method).toBe("POST");
  });

  it("keeps the old row when the server refused the new one (signed out)", async () => {
    const { fire, fetchCalls } = loadWorker({ fetchImpl: async () => ({ ok: false }) });
    await fire("pushsubscriptionchange", {
      oldSubscription: {
        endpoint: "https://fcm.googleapis.com/fcm/send/OLD",
        options: { applicationServerKey: key },
      },
      newSubscription: newSub("https://fcm.googleapis.com/fcm/send/NEW"),
    });
    expect(fetchCalls).toHaveLength(1);
  });

  it("does nothing, and does not throw, when there is no key to re-subscribe with or the network is down", async () => {
    const quiet = loadWorker();
    await quiet.fire("pushsubscriptionchange", { oldSubscription: null, newSubscription: null });
    expect(quiet.fetchCalls).toHaveLength(0);

    const offline = loadWorker({
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    await expect(
      offline.fire("pushsubscriptionchange", {
        oldSubscription: null,
        newSubscription: newSub("https://fcm.googleapis.com/fcm/send/NEW"),
      }),
    ).resolves.toBeUndefined();
  });
});
