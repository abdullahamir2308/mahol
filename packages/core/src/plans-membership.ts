import type { PlanLifecycleStatus } from "./plans";

/**
 * Membership rules for "My plans" (S8) and leaving a plan. Pure, no I/O.
 */

export type MemberRole = "host" | "member";
export type MembershipStatus =
  "requested" | "approved" | "declined" | "waitlisted" | "cancelled" | "removed";

/** Hours a plan without an end time is assumed to last before it counts as finished. */
export const DEFAULT_PLAN_HOURS = 4;
/** Leaving less than this long before the start is a late cancellation (docs/design.md §2.5 flow 7). */
export const LATE_CANCELLATION_HOURS = 2;

const HOUR_MS = 60 * 60 * 1000;
const toMs = (now: Date | number): number => (typeof now === "number" ? now : now.getTime());

export interface TimedPlan {
  status: PlanLifecycleStatus;
  startsAt: string;
  endsAt: string | null;
}

/** Finished or cancelled, or past its end (its start plus a few hours when no end is set). */
export function isPastPlan(plan: TimedPlan, now: Date | number): boolean {
  if (plan.status === "completed" || plan.status === "cancelled") return true;
  const end = plan.endsAt
    ? Date.parse(plan.endsAt)
    : Date.parse(plan.startsAt) + DEFAULT_PLAN_HOURS * HOUR_MS;
  return end < toMs(now);
}

/** True when a member leaves within two hours of the start (or after it): affects reliability later. */
export function isLateCancellation(startsAt: string, now: Date | number): boolean {
  return Date.parse(startsAt) - toMs(now) < LATE_CANCELLATION_HOURS * HOUR_MS;
}

/** Statuses from which a member can still leave (`cancel_membership`). */
export function canLeave(status: MembershipStatus | null | undefined): boolean {
  return status === "requested" || status === "approved" || status === "waitlisted";
}

export interface MyPlanEntry<P extends TimedPlan & { id: string }> {
  plan: P;
  role: MemberRole;
  membership: MembershipStatus;
}

export interface MyPlanBuckets<P extends TimedPlan & { id: string }> {
  hosting: MyPlanEntry<P>[];
  going: MyPlanEntry<P>[];
  past: MyPlanEntry<P>[];
}

const byStart = <P extends TimedPlan & { id: string }>(a: MyPlanEntry<P>, b: MyPlanEntry<P>) =>
  Date.parse(a.plan.startsAt) - Date.parse(b.plan.startsAt) || a.plan.id.localeCompare(b.plan.id);

/**
 * Sorts a person's plans into the three S8 tabs.
 *  - Hosting: plans they host that are not over (drafts included), soonest first.
 *  - Going: plans they joined that are not over, with a pending, confirmed or waitlisted place, soonest first.
 *  - Past: plans that are over. Hosts see all of them; members see the ones they were confirmed for
 *    and the ones that were cancelled. Most recent first.
 * Declined, cancelled and removed memberships appear nowhere.
 */
export function bucketMyPlans<P extends TimedPlan & { id: string }>(
  entries: readonly MyPlanEntry<P>[],
  now: Date | number,
): MyPlanBuckets<P> {
  const hosting: MyPlanEntry<P>[] = [];
  const going: MyPlanEntry<P>[] = [];
  const past: MyPlanEntry<P>[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    if (seen.has(entry.plan.id)) continue;
    const over = isPastPlan(entry.plan, now);
    if (entry.role === "host") {
      seen.add(entry.plan.id);
      (over ? past : hosting).push(entry);
    } else if (canLeave(entry.membership)) {
      seen.add(entry.plan.id);
      if (!over) going.push(entry);
      else if (entry.membership === "approved" || entry.plan.status === "cancelled")
        past.push(entry);
    }
  }

  hosting.sort(byStart);
  going.sort(byStart);
  past.sort((a, b) => byStart(b, a));
  return { hosting, going, past };
}
