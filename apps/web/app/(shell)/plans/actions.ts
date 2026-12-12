"use server";

import { trackServer } from "@/lib/analytics/server";
import { removeStaleCovers } from "@/lib/covers/storage";
import { logger, withActionContext } from "@/lib/log";
import { isLateCancellation, uuidSchema } from "@mahol/core";
import { cancelMembership, toMaholDbError } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { deleteErrorKey, errorCode, leaveErrorKey } from "./_lib/errors";
import { getActor } from "./_lib/actor";

export type PlanActionResult =
  { status: "ok" } | { status: "error"; code: string; message: string };

const leaveSchema = z.object({
  planId: uuidSchema,
  reason: z.string().max(500).nullish(),
});
const deleteSchema = z.object({ planId: uuidSchema });

async function leaveFailure(code: string): Promise<PlanActionResult> {
  const t = await getTranslations("myPlans.leave.errors");
  return { status: "error", code, message: t(leaveErrorKey(code)) };
}

async function deleteFailure(code: string): Promise<PlanActionResult> {
  const t = await getTranslations("myPlans.deleteDraft.errors");
  return { status: "error", code, message: t(deleteErrorKey(code)) };
}

/**
 * "Leave plan": the signed-in member gives up their place (pending, confirmed or waitlisted). The
 * database frees the spot and moves the waitlist up; the host cannot leave their own plan.
 */
export const leavePlanAction = withActionContext(
  "leavePlan",
  async (input: unknown): Promise<PlanActionResult> => {
    const parsed = leaveSchema.safeParse(input);
    if (!parsed.success) return leaveFailure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return leaveFailure("not_authenticated");
    const { user, client } = actor;
    const { planId, reason } = parsed.data;

    // Read the start before leaving, to tell a late cancellation from an early one.
    const { data: plan } = await client
      .from("plans")
      .select("starts_at")
      .eq("id", planId)
      .maybeSingle();

    try {
      await cancelMembership(client, planId, reason ?? null);
    } catch (error) {
      const code = errorCode(error);
      if (code === "generic") throw error;
      return leaveFailure(code);
    }

    const late = plan ? isLateCancellation(plan.starts_at, Date.now()) : false;
    after(() => trackServer(user.id, "membership_cancelled", { late }));
    revalidatePath("/plans");
    revalidatePath(`/p/${planId}`);
    return { status: "ok" };
  },
);

/** Deletes one of the host's own drafts (the database refuses anything that is not a draft of theirs). */
export const deleteDraftAction = withActionContext(
  "deleteDraft",
  async (input: unknown): Promise<PlanActionResult> => {
    const parsed = deleteSchema.safeParse(input);
    if (!parsed.success) return deleteFailure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return deleteFailure("not_authenticated");

    // Cover objects first: storage RLS only lets the host remove them while the plan exists.
    // RLS also makes this a no-op for anyone else's plan.
    try {
      await removeStaleCovers(actor.client, parsed.data.planId, null);
    } catch (cleanupError) {
      logger.warn("draft cover cleanup failed", {
        error: cleanupError instanceof Error ? cleanupError.message : "unknown",
      });
    }

    const { data, error } = await actor.client
      .from("plans")
      .delete()
      .eq("id", parsed.data.planId)
      .eq("host_id", actor.user.id)
      .eq("status", "draft")
      .select("id");
    if (error) throw toMaholDbError(error);
    // Nothing deleted: not theirs, not a draft, or already gone.
    if (!data || data.length === 0) return deleteFailure("plan_not_found");

    revalidatePath("/plans");
    return { status: "ok" };
  },
);
