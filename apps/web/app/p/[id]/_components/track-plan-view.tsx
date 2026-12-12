"use client";

import { track, type Audience, type PlanViewSource } from "@/lib/analytics";
import { useEffect } from "react";

/** Sends `plan_viewed` once per page view. Renders nothing; a no-op when analytics is not configured. */
export function TrackPlanView({
  planId,
  category,
  audience,
  source,
}: {
  planId: string;
  category: string;
  audience: Audience;
  source: PlanViewSource;
}) {
  useEffect(() => {
    track("plan_viewed", { plan_id: planId, category, audience, source });
  }, [planId, category, audience, source]);
  return null;
}
