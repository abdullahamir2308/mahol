"use server";

import { withActionContext } from "@/lib/log";
import { notificationPrefsSchema } from "@mahol/core";
import { toMaholDbError } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { getActor } from "../../plans/_lib/actor";

export type SavePrefsResult =
  | { status: "saved" }
  | { status: "error"; code: "invalid_input" | "not_authenticated" | "save_failed" };

/**
 * Saves the four notification switches to `profiles.notification_prefs`. The database only accepts
 * those four boolean keys (check constraint); this validates the same shape first and writes only that
 * one column on the person's own row. The `notify` function reads it on every delivery, so a switch
 * takes effect at once.
 */
export const saveNotificationPrefsAction = withActionContext(
  "saveNotificationPrefs",
  async (input: unknown): Promise<SavePrefsResult> => {
    const parsed = notificationPrefsSchema.safeParse(input);
    if (!parsed.success) return { status: "error", code: "invalid_input" };
    const actor = await getActor();
    if (!actor.ok) return { status: "error", code: "not_authenticated" };

    const { data, error } = await actor.client
      .from("profiles")
      .update({ notification_prefs: parsed.data })
      .eq("id", actor.user.id)
      .select("id")
      .maybeSingle();
    if (error) throw toMaholDbError(error);
    if (!data) return { status: "error", code: "save_failed" };

    revalidatePath("/settings/notifications");
    return { status: "saved" };
  },
);
