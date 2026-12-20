"use server";

import { adminErrorKey } from "@/lib/admin/errors";
import { getAdminActor } from "@/lib/admin/access";
import { loadRateLimitOverrides } from "@/lib/admin/queries";
import { setRateLimitOverrides } from "@/lib/admin/rpc";
import { withActionContext } from "@/lib/log";
import { liveToggleInputSchema, mergeRateLimitOverrides, parseRateLimitForm } from "@mahol/core";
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

/** Saves the rate-limit overrides from the form. Blank fields remove the override (the default applies). */
export const saveRateLimitsAction = withActionContext(
  "admin.saveRateLimits",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = parseRateLimitForm(input);
    if (!parsed.ok) return { ok: false, code: "invalid", fields: parsed.invalid };
    const actor = await getAdminActor("settings");
    if (!actor.ok) return refused(actor.code);
    try {
      const current = await loadRateLimitOverrides(actor.ctx.client);
      await setRateLimitOverrides(
        actor.ctx.client,
        mergeRateLimitOverrides(current, parsed.overrides),
      );
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
    revalidatePath("/admin/settings");
    return { ok: true };
  },
);
