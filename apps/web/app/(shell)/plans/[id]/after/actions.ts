"use server";

import { withActionContext } from "@/lib/log";
import {
  attendanceInputSchema,
  confirmInputSchema,
  createCrewInputSchema,
  followInputSchema,
  ratingInputSchema,
} from "@mahol/core";
import { confirmPlan, createCrewFromPlan, markAttendance, toMaholDbError } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { getActor } from "../../_lib/actor";
import { afterErrorCode, afterErrorKey } from "./_lib/errors";

export type AfterActionResult =
  | { status: "ok" }
  | { status: "error"; code: string; message: string };

export type CrewActionResult =
  | { status: "ok"; crewId: string }
  | { status: "error"; code: string; message: string };

export type FollowActionResult =
  | { status: "ok"; following: boolean }
  | { status: "error"; code: string; message: string };

async function failure(code: string): Promise<{ status: "error"; code: string; message: string }> {
  const t = await getTranslations("after.errors");
  return { status: "error", code, message: t(afterErrorKey(code)) };
}

/**
 * "Yes, I'm coming": `confirm_plan` stamps the member's row (approved members, before the start).
 * The host sees who confirmed; nothing else changes.
 */
export const confirmPlanAction = withActionContext(
  "confirmPlan",
  async (input: unknown): Promise<AfterActionResult> => {
    const parsed = confirmInputSchema.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("not_authenticated");

    try {
      await confirmPlan(actor.client, parsed.data.planId);
    } catch (error) {
      const code = afterErrorCode(error);
      if (code === "generic") throw error;
      return failure(code);
    }
    revalidatePath(`/p/${parsed.data.planId}`);
    return { status: "ok" };
  },
);

/**
 * The host's "who came?": people marked as attended and people marked as no-shows, in two calls to
 * `mark_attendance` (host or admin only, from the start until 14 days after the end). The database
 * recalculates every affected person's reliability.
 */
export const markAttendanceAction = withActionContext(
  "markAttendance",
  async (input: unknown): Promise<AfterActionResult> => {
    const parsed = attendanceInputSchema.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("not_authenticated");
    const { planId, attendedIds, noShowIds } = parsed.data;

    try {
      if (attendedIds.length > 0) await markAttendance(actor.client, planId, attendedIds, true);
      if (noShowIds.length > 0) await markAttendance(actor.client, planId, noShowIds, false);
    } catch (error) {
      const code = afterErrorCode(error);
      if (code === "generic") throw error;
      return failure(code);
    }

    revalidatePath(`/plans/${planId}/after`);
    revalidatePath(`/p/${planId}`);
    return { status: "ok" };
  },
);

/**
 * A member's rating of the plan: 1 to 5 stars and an optional comment, one per person per plan, which
 * they may change while the window is open. The policies decide who can rate (attended, plan over,
 * within 14 days); a refusal comes back as "not allowed". The host never sees who wrote what.
 */
export const ratePlanAction = withActionContext(
  "ratePlan",
  async (input: unknown): Promise<AfterActionResult> => {
    const parsed = ratingInputSchema.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("not_authenticated");
    const { planId, score, comment } = parsed.data;
    const userId = actor.user.id;

    try {
      const { data: existing, error: readError } = await actor.client
        .from("ratings")
        .select("id")
        .eq("plan_id", planId)
        .eq("rater_id", userId)
        .maybeSingle();
      if (readError) throw toMaholDbError(readError);

      if (existing) {
        const { data, error } = await actor.client
          .from("ratings")
          .update({ score, comment })
          .eq("id", existing.id)
          .select("id")
          .maybeSingle();
        if (error) throw toMaholDbError(error);
        // The policy hides the row once the window closes: the update then matches nothing.
        if (!data) return failure("not_allowed");
      } else {
        const { error } = await actor.client
          .from("ratings")
          .insert({ plan_id: planId, rater_id: userId, score, comment });
        if (error) throw toMaholDbError(error);
      }
    } catch (error) {
      const code = afterErrorCode(error);
      if (code === "generic") throw error;
      return failure(code === "duplicate" ? "not_allowed" : code);
    }

    revalidatePath(`/plans/${planId}/after`);
    return { status: "ok" };
  },
);

/** "Play again with this group?": creates the crew for the plan (or joins the one that exists). */
export const createCrewAction = withActionContext(
  "createCrew",
  async (input: unknown): Promise<CrewActionResult> => {
    const parsed = createCrewInputSchema.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("not_authenticated");
    const { planId, name } = parsed.data;

    let crewId: string;
    try {
      crewId = (await createCrewFromPlan(actor.client, planId, name)).id;
    } catch (error) {
      const code = afterErrorCode(error);
      if (code === "generic") throw error;
      return failure(code);
    }

    revalidatePath(`/plans/${planId}/after`);
    revalidatePath("/crews");
    return { status: "ok", crewId };
  },
);

/**
 * Follow or unfollow someone. Following is allowed only for people the person shared a plan or a
 * crew with (the `follows` insert policy); a refusal comes back as "not allowed". Following twice
 * is not an error.
 */
export const setFollowAction = withActionContext(
  "setFollow",
  async (input: unknown): Promise<FollowActionResult> => {
    const parsed = followInputSchema.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("not_authenticated");
    const { userId: followeeId, follow } = parsed.data;
    const me = actor.user.id;

    try {
      if (follow) {
        const { error } = await actor.client
          .from("follows")
          .insert({ follower_id: me, followee_id: followeeId });
        // Already following: the end state is what was asked for.
        if (error && error.code !== "23505") throw toMaholDbError(error);
      } else {
        const { error } = await actor.client
          .from("follows")
          .delete()
          .eq("follower_id", me)
          .eq("followee_id", followeeId);
        if (error) throw toMaholDbError(error);
      }
    } catch (error) {
      const code = afterErrorCode(error);
      if (code === "generic") throw error;
      return failure(code);
    }

    revalidatePath(`/u/${followeeId}`);
    return { status: "ok", following: follow };
  },
);
