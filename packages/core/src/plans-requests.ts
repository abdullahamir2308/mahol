import type { PlanLifecycleStatus } from "./plans";

/**
 * Rules for the host's request screen (S7). Pure, no I/O.
 *
 * Capacity model (database truth, docs/00-overview.md §3.4): `capacity` counts joiners, not the host.
 * A `requested` or an `approved` member holds a spot; a `waitlisted` member does not. So approving a
 * request never uses a new spot: it confirms one that is already held. What the host needs to know
 * is how many spots are confirmed, how many are only pending, and who waits behind a full plan.
 */

export interface RosterCounts {
  capacity: number;
  /** Members with status approved (the host is not counted). */
  approved: number;
  /** Members with status requested (each holds a spot until decided). */
  requested: number;
  /** Members with status waitlisted. */
  waitlisted: number;
}

/** Spots held by confirmed and pending members (the database's `spots_taken`). */
export function spotsHeld(counts: RosterCounts): number {
  return counts.approved + counts.requested;
}

/** Spots nobody holds. */
export function spotsFree(counts: RosterCounts): number {
  return Math.max(0, counts.capacity - spotsHeld(counts));
}

export function isPlanFull(counts: RosterCounts): boolean {
  return spotsFree(counts) === 0;
}

/**
 * Warning to show before approving a request. `last_spot`: this approval confirms the last open
 * place, so the plan will be fully confirmed and everyone after this joins the waitlist.
 */
export function approveWarning(counts: RosterCounts): "last_spot" | null {
  return counts.approved + 1 >= counts.capacity ? "last_spot" : null;
}

/** Declining frees the spot and the database moves the next waitlisted person up. */
export function declineEffect(counts: RosterCounts): "promotes_waitlist" | null {
  return counts.waitlisted > 0 ? "promotes_waitlist" : null;
}

/**
 * How many waitlisted people `promote_waitlist` can move up right now (after the host raised the
 * capacity, for example). Zero means the button should not be shown.
 */
export function promotableFromWaitlist(counts: RosterCounts): number {
  return Math.min(spotsFree(counts), counts.waitlisted);
}

export interface DecidablePlan {
  status: PlanLifecycleStatus;
  startsAt: string;
}

/** Why a host cannot decide requests right now, or null when they can. */
export type DecideBlock = "not_live" | "started";

/**
 * Requests are decided only on a live plan (`published` or `full`), and approving stops once the
 * plan has started (`plan_started`). Declining stays possible while the plan is live.
 */
export function decideBlock(
  plan: DecidablePlan,
  now: Date | number,
  action: "approve" | "decline",
): DecideBlock | null {
  if (plan.status !== "published" && plan.status !== "full") return "not_live";
  const started = Date.parse(plan.startsAt) <= (typeof now === "number" ? now : now.getTime());
  if (action === "approve" && started) return "started";
  return null;
}

/** Oldest request first: the host answers people in the order they asked. */
export function sortByRequestedAt<T extends { requestedAt: string; id: string }>(
  rows: readonly T[],
): T[] {
  return [...rows].sort(
    (a, b) => Date.parse(a.requestedAt) - Date.parse(b.requestedAt) || a.id.localeCompare(b.id),
  );
}
