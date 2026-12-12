import { joinPlan, MaholDbError, type MaholClient } from "@mahol/db";

export type JoinOutcome =
  | { status: "done"; member: "approved" | "requested" | "waitlisted" }
  | { status: "error"; code: string };

/**
 * Calls `join_plan` and turns the result into something the UI can show. The database decides
 * everything (audience, capacity, approval, duplicates); this only translates its answer.
 * Unexpected failures (network, bugs) are re-thrown so monitoring sees them.
 */
export async function performJoin(client: MaholClient, planId: string): Promise<JoinOutcome> {
  try {
    const member = await joinPlan(client, planId);
    if (member.status === "approved" || member.status === "requested") {
      return { status: "done", member: member.status };
    }
    // join_plan answers `waitlisted` when the plan is full. Any other status (declined, removed,
    // cancelled) is never returned by it for a successful call.
    if (member.status === "waitlisted") return { status: "done", member: "waitlisted" };
    return { status: "error", code: "invalid_state" };
  } catch (error) {
    if (error instanceof MaholDbError) return { status: "error", code: error.code };
    throw error;
  }
}
