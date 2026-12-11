/*
 * Mahol service worker: an offline shell, nothing more.
 *
 * What it does
 *  - Precaches /offline.html (a branded "You are offline" page, en + ur) and the icons it needs.
 *  - Page navigations always go to the network. If the network fails, the user sees /offline.html.
 *  - Hashed build assets (/_next/static/*) and icons are served cache-first (they never change under the same URL).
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
