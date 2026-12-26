"use server";

import { getAdminActor } from "@/lib/admin/access";
import { adminErrorKey } from "@/lib/admin/errors";
import { withActionContext } from "@/lib/log";
import {
  addFilterWordInputSchema,
  filterWordActiveInputSchema,
  removeFilterWordInputSchema,
} from "@mahol/core";
import { revalidatePath } from "next/cache";
import { refused, type AdminActionResult } from "../_lib/result";

/**
 * The words of the chat filter (moderators and admins). Plain writes with the caller's own rights: RLS lets only
 * moderators at the table, and a trigger writes the audit rows.
 */

const UNIQUE_VIOLATION = "23505";

export const addFilterWordAction = withActionContext(
  "admin.addFilterWord",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = addFilterWordInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid_word" };
    const actor = await getAdminActor("words");
    if (!actor.ok) return refused(actor.code);
    const { error } = await actor.ctx.client
      .from("moderation_terms")
      .insert({ term: parsed.data.word, created_by: actor.ctx.user.id });
    if (error) {
      return {
        ok: false,
        code: error.code === UNIQUE_VIOLATION ? "word_exists" : adminErrorKey(error),
      };
    }
    revalidatePath("/admin/words");
    return { ok: true };
  },
);

/** Switches a word off without losing it, or on again. */
export const setFilterWordActiveAction = withActionContext(
  "admin.setFilterWordActive",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = filterWordActiveInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("words");
    if (!actor.ok) return refused(actor.code);
    const { data, error } = await actor.ctx.client
      .from("moderation_terms")
      .update({ is_active: parsed.data.isActive })
      .eq("id", parsed.data.id)
      .select("id");
    if (error) return { ok: false, code: adminErrorKey(error) };
    if (data.length === 0) return { ok: false, code: "not_found" };
    revalidatePath("/admin/words");
    return { ok: true };
  },
);

export const removeFilterWordAction = withActionContext(
  "admin.removeFilterWord",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = removeFilterWordInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("words");
    if (!actor.ok) return refused(actor.code);
    const { data, error } = await actor.ctx.client
      .from("moderation_terms")
      .delete()
      .eq("id", parsed.data.id)
      .select("id");
    if (error) return { ok: false, code: adminErrorKey(error) };
    if (data.length === 0) return { ok: false, code: "not_found" };
    revalidatePath("/admin/words");
    return { ok: true };
  },
);
