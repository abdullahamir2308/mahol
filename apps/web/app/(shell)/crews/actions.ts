"use server";

import { withActionContext } from "@/lib/log";
import { crewIdInputSchema } from "@mahol/core";
import { toMaholDbError } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { getActor } from "../plans/_lib/actor";

export type CrewActionResult =
  { status: "ok" } | { status: "error"; code: string; message: string };

async function failure(code: "invalid_input" | "not_authenticated" | "generic") {
  const t = await getTranslations("crews.errors");
  return { status: "error" as const, code, message: t(code) };
}

/**
 * Leave a crew: removes the person's own membership row (the database lets anyone leave, and passes
 * ownership to the longest-standing member when the owner goes). Nobody else's row is touched.
 */
export const leaveCrewAction = withActionContext(
  "leaveCrew",
  async (input: unknown): Promise<CrewActionResult> => {
    const parsed = crewIdInputSchema.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("not_authenticated");

    const { error } = await actor.client
      .from("crew_members")
      .delete()
      .eq("crew_id", parsed.data.crewId)
      .eq("user_id", actor.user.id);
    if (error) throw toMaholDbError(error);

    revalidatePath("/crews");
    revalidatePath(`/crews/${parsed.data.crewId}`);
    return { status: "ok" };
  },
);
