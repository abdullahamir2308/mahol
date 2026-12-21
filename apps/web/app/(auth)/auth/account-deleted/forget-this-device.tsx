"use client";

import { useEffect } from "react";
import { resetAnalytics } from "../../../../lib/analytics";
import { cleanUpPushBeforeSignOut } from "../../_components/sign-out-button";

/** Forgets the deleted account on this browser: analytics identity and the push subscription. */
export function ForgetThisDevice() {
  useEffect(() => {
    resetAnalytics();
    // The server rows are already gone; this unsubscribes the browser itself (bounded, never throws).
    void cleanUpPushBeforeSignOut();
  }, []);
  return null;
}
