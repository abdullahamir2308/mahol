"use client";

import { useEffect } from "react";

/**
 * Silent push upkeep after sign-in or app start (W2.2's `syncPushSubscription`): when this browser
 * already allowed notifications and the person opted in, it makes sure the subscription still exists
 * and the server knows it. It never asks for permission (only the settings switch does) and loads
 * nothing at all for everyone who has not allowed notifications.
 */
export function PushSync() {
  useEffect(() => {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    let cancelled = false;
    void import("@/lib/push/client")
      .then(({ browserPushEnv, syncPushSubscription }) => {
        if (!cancelled) return syncPushSubscription(browserPushEnv());
        return undefined;
      })
      .catch(() => {
        // Upkeep only: the next app start tries again.
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return null;
}
