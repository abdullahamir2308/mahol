/*
 * Mahol service worker: an offline shell and Web Push. Nothing else.
 *
 * What it does
 *  - Precaches /offline.html (a branded "You are offline" page, en + ur) and the icons it needs.
 *  - Page navigations always go to the network. If the network fails, the user sees /offline.html.
 *  - Hashed build assets (/_next/static/*) and icons are served cache-first (they never change under the same URL).
 *
 * Web Push (Phase 2, docs/runbooks/notifications.md)
 *  - `push` shows the notification the notify Edge Function sent: { title, body, url, tag, lang }.
 *    Browsers require a visible notification for every push, so a malformed one still shows a generic one.
 *  - `notificationclick` focuses an open Mahol window and opens the notification's url, or opens a new window.
 *    Only same-origin paths are followed; anything else goes to /notifications.
 *  - `pushsubscriptionchange` re-subscribes when the browser rotates the subscription and tells the server.
 *
 * What it deliberately does NOT do (privacy and safety)
 *  - It never caches HTML pages, API responses or any non-GET request.
 *    Plan pages can be women-only or members-only; a cached copy must never outlive a session or an audience change.
 *  - It never touches cross-origin requests (Supabase, analytics, fonts CDNs).
 *
 * Bump VERSION to drop old caches on the next activation.
 */
const VERSION = "v1";
const SHELL_CACHE = `mahol-shell-${VERSION}`;
const STATIC_CACHE = `mahol-static-${VERSION}`;
const OFFLINE_URL = "/offline.html";
const PRECACHE = [OFFLINE_URL, "/icons/icon-192.png", "/icons/favicon-32.png"];
const MAX_STATIC_ENTRIES = 80;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) => key.startsWith("mahol-") && key !== SHELL_CACHE && key !== STATIC_CACHE,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isCacheableAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/brand/")
  );
}

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_STATIC_ENTRIES; i++) await cache.delete(keys[i]);
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  // Only complete, successful, same-origin responses are stored.
  if (response.ok && response.status === 200 && response.type === "basic") {
    await cache.put(request, response.clone());
    await trim(cache);
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => (await caches.match(OFFLINE_URL)) || Response.error()),
    );
    return;
  }

  if (isCacheableAsset(url)) {
    event.respondWith(cacheFirst(request));
  }
});

// ---------------------------------------------------------------------------------------------
// Web Push
// ---------------------------------------------------------------------------------------------
const NOTIFICATION_ICON = "/icons/icon-192.png";
const FALLBACK_TITLE = "Mahol";
const FALLBACK_URL = "/notifications";
const SUBSCRIPTION_API = "/api/push/subscription";

/**
 * A path on this site, else the notifications list. The payload comes from our own function, but a
 * notification click is a navigation, so the value is checked on its own: no control characters or
 * backslashes (URL parsers strip tabs and newlines and read a backslash as "/", which can turn "/<tab>/host"
 * into "//host"), a single leading "/", and after parsing it must still be this site's origin.
 */
function safePath(value) {
  if (typeof value !== "string") return FALLBACK_URL;
  if (/[\u0000-\u001f\u007f-\u009f\\]/.test(value)) return FALLBACK_URL;
  if (!value.startsWith("/") || value.startsWith("//")) return FALLBACK_URL;
  try {
    const url = new URL(value, self.location.origin);
    if (url.origin !== self.location.origin) return FALLBACK_URL;
    return url.pathname + url.search + url.hash;
  } catch (_error) {
    return FALLBACK_URL;
  }
}

function readPushData(event) {
  try {
    const data = event.data ? event.data.json() : null;
    return data && typeof data === "object" ? data : {};
  } catch (_error) {
    return {};
  }
}

self.addEventListener("push", (event) => {
  const data = readPushData(event);
  const title =
    typeof data.title === "string" && data.title.trim() ? data.title.slice(0, 120) : FALLBACK_TITLE;
  const tag = typeof data.tag === "string" && data.tag ? data.tag.slice(0, 100) : undefined;
  const options = {
    body: typeof data.body === "string" ? data.body.slice(0, 300) : "",
    icon: NOTIFICATION_ICON,
    lang: data.lang === "ur" ? "ur" : "en",
    // Titles mix scripts (an Urdu plan name inside an English sentence); let the browser pick per text.
    dir: "auto",
    data: { url: safePath(data.url), id: typeof data.id === "string" ? data.id : null },
  };
  if (tag) {
    options.tag = tag;
    options.renotify = true; // a new message in the same chat should still alert
  }
  event.waitUntil(self.registration.showNotification(title, options));
});

async function openOrFocus(target) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of windows) {
    let sameOrigin = false;
    try {
      sameOrigin = new URL(client.url).origin === self.location.origin;
    } catch (_error) {
      sameOrigin = false;
    }
    if (!sameOrigin) continue;
    try {
      const focused = (await client.focus()) || client;
      if (focused.url !== target) await focused.navigate(target);
      return;
    } catch (_error) {
      // Could not focus or navigate this window (for example it is not controlled); try the next, then open a new one.
    }
  }
  if (self.clients.openWindow) await self.clients.openWindow(target);
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const target = new URL(safePath(data.url), self.location.origin).href;
  event.waitUntil(openOrFocus(target));
});

/** The browser replaced or dropped our subscription: make a new one and tell the server. */
async function resubscribe(event) {
  try {
    const old = event.oldSubscription;
    let subscription = event.newSubscription;
    if (!subscription) {
      const key = old && old.options && old.options.applicationServerKey;
      if (!key) return;
      subscription = await self.registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key,
      });
    }
    const json = subscription.toJSON();
    const response = await fetch(SUBSCRIPTION_API, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
    });
    if (response.ok && old && old.endpoint && old.endpoint !== json.endpoint) {
      await fetch(SUBSCRIPTION_API, {
        method: "DELETE",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: old.endpoint }),
      });
    }
  } catch (_error) {
    // Signed out or offline: the page re-syncs the subscription on its next visit (lib/push/client.ts).
  }
}

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(resubscribe(event));
});
