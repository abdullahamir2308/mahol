"use server";

import { adminErrorKey } from "@/lib/admin/errors";
import { getAdminActor } from "@/lib/admin/access";
import { patchRateLimitOverrides } from "@/lib/admin/rpc";
import { withActionContext } from "@/lib/log";
import {
  banLinkedInputSchema,
  firstErrorByField,
  liftPhoneBlockInputSchema,
  liveToggleInputSchema,
  parseRateLimitPatch,
} from "@mahol/core";
import { adminLiftPhoneBlock } from "@mahol/db";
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

/**
 * Switches `app_settings.ban_linked_accounts`: when on, banning a person who deleted their account also
 * bans the live account that uses the same number. A plain update as the signed-in admin (RLS lets only
 * admins write it, and the audit trigger records the change).
 */
export const setBanLinkedAction = withActionContext(
  "admin.setBanLinked",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = banLinkedInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("settings");
    if (!actor.ok) return refused(actor.code);
    const { data, error } = await actor.ctx.client
      .from("app_settings")
      .update({ ban_linked_accounts: parsed.data.enabled })
      .eq("id", true)
      .select("id");
    if (error) return { ok: false, code: adminErrorKey(error) };
    if (data.length === 0) return { ok: false, code: "forbidden" };
    revalidatePath("/admin/settings");
    return { ok: true };
  },
);

/**
 * "Lift number block" (admins only): lets a banned number join again. The typed number is checked here
 * (shape, country code) and again by `admin_lift_phone_block`, which writes the audit row without the
 * number and refuses a reason that holds one. The number is never logged, echoed or kept: the answer
 * only says whether a block was lifted.
 */
export const liftPhoneBlockAction = withActionContext(
  "admin.liftPhoneBlock",
  async (input: unknown): Promise<AdminActionResult<{ lifted: boolean }>> => {
    const parsed = liftPhoneBlockInputSchema.safeParse(input);
    if (!parsed.success) {
      const errors = firstErrorByField<"phone" | "reason">(parsed.error);
      if (errors.phone) return { ok: false, code: "invalid_phone", fields: ["phone"] };
      if (errors.reason === "reason_has_number") {
        return { ok: false, code: "reason_has_number", fields: ["reason"] };
      }
      return { ok: false, code: "invalid", fields: Object.keys(errors) };
    }
    const actor = await getAdminActor("settings");
    if (!actor.ok) return refused(actor.code);
    try {
      const lifted = await adminLiftPhoneBlock(
        actor.ctx.client,
        parsed.data.phone,
        parsed.data.reason,
      );
      return { ok: true, lifted };
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
  },
);
