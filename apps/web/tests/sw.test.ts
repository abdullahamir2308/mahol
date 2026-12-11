import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

/** Evaluates public/sw.js in a sandbox with a fake CacheStorage and records the listeners it registers. */
function loadServiceWorker({ network }: { network: (req: Request) => Promise<Response> }) {
  const stores = new Map<string, Map<string, Response>>();
  const caches = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name)!;
      return {
        addAll: async (urls: string[]) => {
          for (const u of urls)
            store.set(new URL(u, "https://mahol.test").href, new Response(`cached:${u}`));
        },
        match: async (req: Request | string) =>
          store
            .get(typeof req === "string" ? new URL(req, "https://mahol.test").href : req.url)
            ?.clone(),
        put: async (req: Request, res: Response) => void store.set(req.url, res),
        keys: async () => [...store.keys()].map((url) => new Request(url)),
        delete: async (req: Request) => store.delete(req.url),
      };
    },
    match: async (req: Request | string) => {
      const href = typeof req === "string" ? new URL(req, "https://mahol.test").href : req.url;
      for (const store of stores.values()) if (store.has(href)) return store.get(href)!.clone();
      return undefined;
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const listeners: Record<string, (event: unknown) => void> = {};
  const self = {
    location: { origin: "https://mahol.test" },
    addEventListener: (type: string, fn: (event: unknown) => void) => void (listeners[type] = fn),
    skipWaiting: vi.fn(async () => undefined),
    clients: { claim: vi.fn(async () => undefined) },
  };
  const context = createContext({
    self,
    caches,
    URL,
    Response,
    Request,
    fetch: network,
    Promise,
    Date,
  });
  runInContext(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), context);

  const waitFor = async (type: string) => {
    let pending: Promise<unknown> = Promise.resolve();
    listeners[type]?.({ waitUntil: (p: Promise<unknown>) => void (pending = p) });
    await pending;
  };

  /** Fires a fetch event; returns the Response the worker produced, or null when it declined to handle it. */
  const dispatchFetch = async (url: string, init: { method?: string; mode?: string } = {}) => {
    // A plain object: Node's Request cannot be constructed with mode "navigate". The worker only reads url, method and mode.
    const request = {
      url,
      method: init.method ?? "GET",
      mode: init.mode ?? "cors",
    } as unknown as Request;
    let responded: Promise<Response> | null = null;
    listeners.fetch?.({ request, respondWith: (p: Promise<Response>) => void (responded = p) });
    return responded ? await (responded as Promise<Response>) : null;
  };

  return { stores, caches, self, listeners, waitFor, dispatchFetch };
}

/** A same-origin network response as browsers produce it: type "basic" (Node's Response defaults to "default"). */
const basic = (body: string, status = 200) => {
  const res = new Response(body, { status });
  Object.defineProperty(res, "type", { value: "basic" });
  return res;
};
const ok =
  (body = "ok") =>
  async () =>
    basic(body);

describe("service worker: install and activate", () => {
  it("precaches the offline page and the icons it needs, then takes over immediately", async () => {
    const sw = loadServiceWorker({ network: ok() });
    await sw.waitFor("install");
    const shell = sw.stores.get("mahol-shell-v1")!;
    expect([...shell.keys()].map((u) => new URL(u).pathname)).toEqual(
      expect.arrayContaining(["/offline.html", "/icons/icon-192.png", "/icons/favicon-32.png"]),
    );
    expect(sw.self.skipWaiting).toHaveBeenCalled();
  });

  it("activate deletes old Mahol caches but keeps the current ones and foreign caches", async () => {
    const sw = loadServiceWorker({ network: ok() });
    await sw.waitFor("install");
    await sw.caches.open("mahol-shell-v0");
    await sw.caches.open("mahol-static-v1");
    await sw.caches.open("other-app-cache");
    await sw.waitFor("activate");
    const names = [...sw.stores.keys()].sort();
    expect(names).toEqual(["mahol-shell-v1", "mahol-static-v1", "other-app-cache"]);
    expect(sw.self.clients.claim).toHaveBeenCalled();
  });
});

describe("service worker: what it must never touch", () => {
  it("ignores non-GET requests (form posts, server actions, uploads)", async () => {
    const sw = loadServiceWorker({ network: ok() });
    expect(
      await sw.dispatchFetch("https://mahol.test/discover", { method: "POST", mode: "navigate" }),
    ).toBeNull();
    expect(
      await sw.dispatchFetch("https://mahol.test/api/health", { method: "DELETE" }),
    ).toBeNull();
  });

  it("ignores cross-origin requests (Supabase, analytics, fonts)", async () => {
    const sw = loadServiceWorker({ network: ok() });
    expect(await sw.dispatchFetch("https://abc.supabase.co/rest/v1/plans")).toBeNull();
    expect(await sw.dispatchFetch("https://us.i.posthog.com/e/")).toBeNull();
  });

  it("ignores /api/ and the worker script itself", async () => {
    const sw = loadServiceWorker({ network: ok() });
    expect(await sw.dispatchFetch("https://mahol.test/api/health")).toBeNull();
    expect(await sw.dispatchFetch("https://mahol.test/sw.js")).toBeNull();
  });

  it("ignores ordinary same-origin subrequests such as RSC payloads and JSON", async () => {
    const sw = loadServiceWorker({ network: ok() });
    expect(await sw.dispatchFetch("https://mahol.test/discover?_rsc=abc")).toBeNull();
    expect(await sw.dispatchFetch("https://mahol.test/p/123/data.json")).toBeNull();
  });
});

describe("service worker: navigations", () => {
  it("passes page navigations through to the network and does NOT cache the HTML", async () => {
    const network = vi.fn(async () => new Response("<html>private plan</html>", { status: 200 }));
    const sw = loadServiceWorker({ network });
    await sw.waitFor("install");
    const res = await sw.dispatchFetch("https://mahol.test/p/women-only-plan", {
      mode: "navigate",
    });
    expect(await res!.text()).toBe("<html>private plan</html>");
    expect(network).toHaveBeenCalledTimes(1);
    for (const store of sw.stores.values()) {
      expect([...store.keys()].some((u) => u.includes("women-only-plan"))).toBe(false);
    }
  });

  it("serves /offline.html when the network is down", async () => {
    const sw = loadServiceWorker({
      network: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    await sw.waitFor("install");
    const res = await sw.dispatchFetch("https://mahol.test/discover", { mode: "navigate" });
    expect(await res!.text()).toBe("cached:/offline.html");
  });

  it("fails cleanly (network error) if even the offline page is missing", async () => {
    const sw = loadServiceWorker({
      network: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    const res = await sw.dispatchFetch("https://mahol.test/discover", { mode: "navigate" });
    expect(res!.type).toBe("error");
  });

  it("keeps working for HTTP error pages (a 500 is passed through, not replaced by the offline page)", async () => {
    const sw = loadServiceWorker({ network: async () => new Response("boom", { status: 500 }) });
    await sw.waitFor("install");
    const res = await sw.dispatchFetch("https://mahol.test/discover", { mode: "navigate" });
    expect(res!.status).toBe(500);
  });
});

describe("service worker: static assets", () => {
  it("serves hashed build assets cache-first and stores them after the first fetch", async () => {
    const network = vi.fn(async () => basic("js-body"));
    const sw = loadServiceWorker({ network });
    const first = await sw.dispatchFetch("https://mahol.test/_next/static/chunks/abc.js");
    expect(await first!.text()).toBe("js-body");
    expect(sw.stores.get("mahol-static-v1")!.size).toBe(1); // stored
    const second = await sw.dispatchFetch("https://mahol.test/_next/static/chunks/abc.js");
    expect(await second!.text()).toBe("js-body");
    expect(network).toHaveBeenCalledTimes(1); // second hit came from the cache
  });

  it("works offline for assets it has already seen", async () => {
    let online = true;
    const sw = loadServiceWorker({
      network: async () => {
        if (!online) throw new TypeError("offline");
        return basic("css");
      },
    });
    await sw.dispatchFetch("https://mahol.test/_next/static/css/a.css");
    online = false;
    expect(
      await (await sw.dispatchFetch("https://mahol.test/_next/static/css/a.css"))!.text(),
    ).toBe("css");
  });

  it("does not store error responses", async () => {
    const network = vi.fn(async () => basic("nope", 404));
    const sw = loadServiceWorker({ network });
    await sw.dispatchFetch("https://mahol.test/_next/static/chunks/missing.js");
    await sw.dispatchFetch("https://mahol.test/_next/static/chunks/missing.js");
    expect(network).toHaveBeenCalledTimes(2); // nothing was cached from the 404
    expect(sw.stores.get("mahol-static-v1")!.size).toBe(0);
  });

  it("does not store opaque or non-basic responses either", async () => {
    const network = vi.fn(async () => new Response("x", { status: 200 })); // type "default" here, like a cors/opaque response
    const sw = loadServiceWorker({ network });
    await sw.dispatchFetch("https://mahol.test/_next/static/chunks/odd.js");
    expect(sw.stores.get("mahol-static-v1")!.size).toBe(0);
  });

  it("serves icons and brand images from the cache too", async () => {
    const sw = loadServiceWorker({ network: ok("png") });
    expect(await (await sw.dispatchFetch("https://mahol.test/icons/icon-512.png"))!.text()).toBe(
      "png",
    );
    expect(await (await sw.dispatchFetch("https://mahol.test/brand/lockup-en.png"))!.text()).toBe(
      "png",
    );
  });

  it("caps the static cache so it cannot grow without bound", async () => {
    const sw = loadServiceWorker({ network: async () => basic("x") });
    for (let i = 0; i < 100; i++)
      await sw.dispatchFetch(`https://mahol.test/_next/static/chunks/c${i}.js`);
    const store = sw.stores.get("mahol-static-v1")!;
    expect(store.size).toBe(80); // exactly the cap: 100 stored, the 20 oldest evicted
    expect([...store.keys()].some((u) => u.endsWith("/c0.js"))).toBe(false);
    expect([...store.keys()].some((u) => u.endsWith("/c99.js"))).toBe(true);
  });
});
