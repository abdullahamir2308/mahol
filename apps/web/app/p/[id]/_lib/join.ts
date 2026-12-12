import type { JoinMode, MaholErrorCode, MemberStatus, PlanStatus } from "@mahol/db";

/** What the join area of the plan page shows for this viewer. */
export type JoinView =
  | { kind: "sign-in" }
  | { kind: "host" }
  /** The viewer already has a membership row in one of these states. */
  | { kind: "member"; state: "approved" | "requested" | "waitlisted" | "declined" }
  /** Nobody can join any more. */
  | { kind: "closed"; reason: "cancelled" | "completed" | "started" }
  /** The button: "join" (open plan), "request" (approval plan) or "waitlist" (plan is full). */
  | { kind: "can-join"; action: "join" | "request" | "waitlist"; full: boolean };

export interface JoinInput {
  signedIn: boolean;
  isHost: boolean;
  /** The viewer's own membership row, if any. */
  membership: MemberStatus | null;
  planStatus: PlanStatus;
  startsAt: string;
  /** Null when unknown (logged-out read); then "request" is the safe wording. */
  joinMode: JoinMode | null;
  spotsLeft: number;
}

export function deriveJoinView(input: JoinInput, now: Date = new Date()): JoinView {
  if (!input.signedIn) return { kind: "sign-in" };
  if (input.isHost) return { kind: "host" };

  switch (input.membership) {
    case "approved":
    case "requested":
    case "waitlisted":
      return { kind: "member", state: input.membership };
    // The host said no (or removed them). join_plan refuses these, so don't offer the button.
    case "declined":
    case "removed":
      return { kind: "member", state: "declined" };
    // A cancelled membership may re-join, like having none.
    case "cancelled":
    case null:
      break;
  }

  if (input.planStatus === "cancelled") return { kind: "closed", reason: "cancelled" };
  if (input.planStatus === "completed") return { kind: "closed", reason: "completed" };
  if (Date.parse(input.startsAt) <= now.getTime()) return { kind: "closed", reason: "started" };

  const full = input.planStatus === "full" || input.spotsLeft <= 0;
  if (full) return { kind: "can-join", action: "waitlist", full: true };
  return { kind: "can-join", action: input.joinMode === "open" ? "join" : "request", full: false };
}

/** Catalog keys under `plan.join.errors`. */
export const JOIN_ERROR_KEYS = [
  "not_authenticated",
  "invalid_input",
  "account_inactive",
  "profile_incomplete",
  "plan_not_found",
  "already_host",
  "plan_not_joinable",
  "plan_started",
  "join_not_allowed",
  "generic",
] as const;

export type JoinErrorKey = (typeof JOIN_ERROR_KEYS)[number];

/** Maps a `MaholDbError.code` from `join_plan` to a catalog key; anything else is "generic". */
export function joinErrorKey(code: MaholErrorCode | string): JoinErrorKey {
  return (JOIN_ERROR_KEYS as readonly string[]).includes(code) && code !== "generic"
    ? (code as JoinErrorKey)
    : "generic";
}

/** Where signed-out visitors go to join. `next` brings them back to this plan after sign-in. */
export function signInHref(planId: string): string {
  return `/sign-in?next=${encodeURIComponent(`/p/${planId}`)}`;
}
