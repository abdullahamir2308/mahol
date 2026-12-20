import {
  confirmWindow,
  planPhase,
  type ConfirmWindow,
  type PlanPhase,
  type PlanTimes,
} from "@mahol/core";
import { toMaholDbError, type MaholClient } from "@mahol/db";

/** What the plan page's day-of area shows for this viewer, decided on the server. */
export type DayOfView =
  | { kind: "none" }
  /** Within 24 hours before the start: "Are you still coming?". */
  | { kind: "confirm"; confirmed: boolean }
  /** The host, once the plan has started: mark who came. */
  | { kind: "host_mark" }
  /** The host, once it is over: attendance, ratings and the crew, on one page. */
  | { kind: "host_after" }
  /** An approved member once it is over: rate it and follow the people met. */
  | { kind: "member_rate" };

export interface DayOfInput extends PlanTimes {
  status: string;
  isHost: boolean;
  /** The viewer's own membership status, if any. */
  membership: string | null;
}

/** The stage of the plan's day that decides what is offered (pure; `loadDayOf` adds what needs the database). */
export function dayOfStage(
  input: DayOfInput,
  now: Date,
): { phase: PlanPhase; window: ConfirmWindow } {
  return { phase: planPhase(input, now), window: confirmWindow(input.startsAt, now) };
}

const LIVE = new Set(["published", "full", "completed"]);

/**
 * Which day-of or after-the-plan prompt belongs on the plan page. Hosts never confirm; members only
 * when approved; a member the host marked as a no-show gets no rating prompt. Reads the viewer's own
 * membership row only when the answer depends on it.
 */
export async function loadDayOf(
  client: MaholClient,
  viewerId: string | null,
  planId: string,
  input: DayOfInput,
  now: Date = new Date(),
): Promise<DayOfView> {
  if (!viewerId || !LIVE.has(input.status)) return { kind: "none" };
  const { phase, window } = dayOfStage(input, now);

  if (input.isHost) {
    if (phase === "in_progress") return { kind: "host_mark" };
    if (phase === "ended") return { kind: "host_after" };
    return { kind: "none" };
  }
  if (input.membership !== "approved") return { kind: "none" };

  const wantsConfirm = phase === "upcoming" && window === "open";
  if (!wantsConfirm && phase !== "ended") return { kind: "none" };

  const { data, error } = await client
    .from("plan_members")
    .select("confirmed_at, attended")
    .eq("plan_id", planId)
    .eq("user_id", viewerId)
    .maybeSingle();
  if (error) throw toMaholDbError(error);
  if (!data) return { kind: "none" };

  if (wantsConfirm) return { kind: "confirm", confirmed: data.confirmed_at !== null };
  return data.attended === false ? { kind: "none" } : { kind: "member_rate" };
}
