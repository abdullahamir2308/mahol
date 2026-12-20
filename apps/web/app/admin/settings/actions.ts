"use server";

import { adminErrorKey } from "@/lib/admin/errors";
import { getAdminActor } from "@/lib/admin/access";
import { patchRateLimitOverrides } from "@/lib/admin/rpc";
import { withActionContext } from "@/lib/log";
import { liveToggleInputSchema, parseRateLimitPatch } from "@mahol/core";
import { revalidatePath } from "next/cache";
import { refused, type AdminActionResult } from "../_lib/result";

/**
 * Show or hide a city or category in the app (`is_live`). A plain update as the signed-in admin: RLS lets
 * only admins write reference data, and the audit trigger records the change.
 */
export const toggleLiveAction = withActionContext(
  "admin.toggleLive",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = liveToggleInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("settings");
    if (!actor.ok) return refused(actor.code);
    const table = parsed.data.kind === "city" ? "cities" : "categories";
    const { data, error } = await actor.ctx.client
      .from(table)
      .update({ is_live: parsed.data.isLive })
      .eq("id", parsed.data.id)
      .select("id");
    if (error) return { ok: false, code: adminErrorKey(error) };
    // RLS answers "no rows" when the caller may not write (or the row does not exist).
    if (data.length === 0) return { ok: false, code: "not_found" };
    revalidatePath("/admin", "layout");
    return { ok: true };
  },
);

/**
 * Saves the rate-limit fields the admin changed, as a patch: a number sets an override, null removes it,
 * and names not in the patch keep their value. Each number is held to its name's maximum here and again
 * by `patch_rate_limit_overrides`, which also does the merge in one statement (nothing is read here and
 * written back, so two admins saving at once cannot undo each other).
 */
export const saveRateLimitsAction = withActionContext(
  "admin.saveRateLimits",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = parseRateLimitPatch(input);
    if (!parsed.ok) return { ok: false, code: "invalid", fields: parsed.invalid };
    const actor = await getAdminActor("settings");
    if (!actor.ok) return refused(actor.code);
    try {
      await patchRateLimitOverrides(actor.ctx.client, parsed.patch);
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
    revalidatePath("/admin/settings");
    return { ok: true };
  },
);
