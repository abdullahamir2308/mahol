"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

/**
 * The unread-notifications number on the nav. The server renders it with every full load and after
 * "mark as read"; because the shell layout is not rendered again when you move between pages, this
 * also asks `/api/notifications/unread` after each navigation and when the tab comes back, so a
 * notification that arrived meanwhile shows up. One shared store, so the bottom nav and the desktop
 * bar make one request between them.
 */

const ENDPOINT = "/api/notifications/unread";
const MIN_GAP_MS = 1500;

let fetched: number | null = null;
let inflight: Promise<void> | null = null;
let lastRun = 0;
/** The path the last instance saw: several nav components share this store and must refresh once, not each. */
let lastPath: string | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function refresh(): Promise<void> {
  if (inflight) return inflight;
  if (Date.now() - lastRun < MIN_GAP_MS) return Promise.resolve();
  inflight = (async () => {
    try {
      const response = await fetch(ENDPOINT, { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as { count?: unknown };
      if (typeof data.count === "number" && data.count !== fetched) {
        fetched = data.count;
        emit();
      }
    } catch {
      // Offline or a blip: keep showing the last number.
    } finally {
      lastRun = Date.now();
      inflight = null;
    }
  })();
  return inflight;
}

/** `serverCount` is what the layout rendered; a number fetched in the browser wins until the server sends a new one. */
export function useUnreadCount(serverCount: number): number {
  const pathname = usePathname();
  const latest = useSyncExternalStore(
    subscribe,
    () => fetched,
    () => null,
  );

  // The server just rendered a count (a full load, or a refresh after reading): it is the freshest.
  useEffect(() => {
    fetched = null;
    emit();
  }, [serverCount]);

  useEffect(() => {
    // The first render already has the server's number.
    if (lastPath === null) {
      lastPath = pathname;
      return;
    }
    if (lastPath !== pathname) {
      lastPath = pathname;
      void refresh();
    }
  }, [pathname]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  return latest ?? serverCount;
}
