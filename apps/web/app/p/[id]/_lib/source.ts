import type { PlanViewSource } from "@/lib/analytics";

/** Entry points we tag with `?src=` on our own links; anything else is treated as a shared link. */
const TAGGED: readonly PlanViewSource[] = ["discover", "my_plans", "profile"];

/**
 * Where a plan page view came from, for the `plan_viewed` event. Our own lists add `?src=discover`
 * (and so on); a plan page opened without it almost always arrives through a shared link.
 */
export function planViewSource(src: string | string[] | undefined): PlanViewSource {
  const value = Array.isArray(src) ? src[0] : src;
  return TAGGED.find((tag) => tag === value) ?? "share_link";
}
