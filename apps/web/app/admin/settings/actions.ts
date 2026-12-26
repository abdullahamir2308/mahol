"use server";

import { adminErrorKey } from "@/lib/admin/errors";
import { getAdminActor } from "@/lib/admin/access";
import { patchRateLimitOverrides } from "@/lib/admin/rpc";
import { withActionContext } from "@/lib/log";
import {
  addCityInputSchema,
  banLinkedInputSchema,
  cityFocusInputSchema,
  dismissCityRequestsInputSchema,
  firstErrorByField,
  hostCheckInputSchema,
  liftEmailBlockInputSchema,
  liftPhoneBlockInputSchema,
  liveToggleInputSchema,
  parseRateLimitPatch,
  signupLimitsInputSchema,
} from "@mahol/core";
import {
  adminAddCity,
  adminDismissCityRequests,
  adminLiftEmailBlock,
  adminLiftPhoneBlock,
  type Database,
  type MaholClient,
} from "@mahol/db";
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

/** Makes a city a focus city or takes the mark away. RLS lets only admins write; the audit trigger records it. */
export const setCityFocusAction = withActionContext(
  "admin.setCityFocus",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = cityFocusInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("settings");
    if (!actor.ok) return refused(actor.code);
    const { data, error } = await actor.ctx.client
      .from("cities")
      .update({ is_focus: parsed.data.isFocus })
      .eq("id", parsed.data.id)
      .select("id");
    if (error) return { ok: false, code: adminErrorKey(error) };
    if (data.length === 0) return { ok: false, code: "not_found" };
    revalidatePath("/admin", "layout");
    return { ok: true };
  },
);

/** Adds an open city and closes the requests it answers. `fields` names the first field that isn't right. */
export const addCityAction = withActionContext(
  "admin.addCity",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = addCityInputSchema.safeParse(input);
    if (!parsed.success) {
      const first = parsed.error.issues[0]?.message;
      return { ok: false, code: "invalid", fields: first ? [first] : [] };
    }
    const actor = await getAdminActor("settings");
    if (!actor.ok) return refused(actor.code);
    try {
      await adminAddCity(actor.ctx.client, parsed.data);
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
    revalidatePath("/admin", "layout");
    return { ok: true };
  },
);

/** Removes everyone's request for one name. The name isn't logged: it is something users typed. */
export const dismissCityRequestsAction = withActionContext(
  "admin.dismissCityRequests",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = dismissCityRequestsInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("settings");
    if (!actor.ok) return refused(actor.code);
    try {
      await adminDismissCityRequests(actor.ctx.client, parsed.data.requestKey);
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
    revalidatePath("/admin/settings");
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

/** A plain update as the signed-in admin: RLS lets only admins write the row, the audit trigger records it. */
async function updateSettings(
  client: MaholClient,
  patch: Database["public"]["Tables"]["app_settings"]["Update"],
): Promise<AdminActionResult> {
  const { data, error } = await client
    .from("app_settings")
    .update(patch)
    .eq("id", true)
    .select("id");
  if (error) return { ok: false, code: adminErrorKey(error) };
  if (data.length === 0) return { ok: false, code: "forbidden" };
  revalidatePath("/admin/settings");
  return { ok: true };
}

/** Switches `app_settings.hosts_need_checked_id`: plans can only go live when the host's ID was checked. */
export const setHostCheckAction = withActionContext(
  "admin.setHostCheck",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = hostCheckInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("settings");
    if (!actor.ok) return refused(actor.code);
    return updateSettings(actor.ctx.client, { hosts_need_checked_id: parsed.data.enabled });
  },
);

/** Saves the hourly limits on new accounts, all three together: the e-mail one must stay below the total. */
export const saveSignupLimitsAction = withActionContext(
  "admin.saveSignupLimits",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = signupLimitsInputSchema.safeParse(input);
    if (!parsed.success) {
      const errors = firstErrorByField(parsed.error);
      return errors.email === "email_limit_not_lower"
        ? { ok: false, code: "email_limit_not_lower", fields: ["email"] }
        : { ok: false, code: "invalid", fields: Object.keys(errors) };
    }
    const actor = await getAdminActor("settings");
    if (!actor.ok) return refused(actor.code);
    return updateSettings(actor.ctx.client, {
      signups_per_hour: parsed.data.total,
      email_signups_per_hour: parsed.data.email,
      signups_per_connection_per_hour: parsed.data.connection,
    });
  },
);

/**
 * Switches `app_settings.ban_linked_accounts`: when on, banning a person who deleted their account also
 * bans the live accounts that use the same number, address or Google account.
 */
export const setBanLinkedAction = withActionContext(
  "admin.setBanLinked",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = banLinkedInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("settings");
    if (!actor.ok) return refused(actor.code);
    return updateSettings(actor.ctx.client, { ban_linked_accounts: parsed.data.enabled });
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

/**
 * "Lift e-mail block" (admins only): the same for an address, and for the Google account that was blocked
 * with it. The address is never logged, echoed or kept.
 */
export const liftEmailBlockAction = withActionContext(
  "admin.liftEmailBlock",
  async (input: unknown): Promise<AdminActionResult<{ lifted: boolean }>> => {
    const parsed = liftEmailBlockInputSchema.safeParse(input);
    if (!parsed.success) {
      const errors = firstErrorByField<"email" | "reason">(parsed.error);
      if (errors.email) return { ok: false, code: "invalid_email", fields: ["email"] };
      if (errors.reason === "reason_has_contact") {
        return { ok: false, code: "reason_has_contact", fields: ["reason"] };
      }
      return { ok: false, code: "invalid", fields: Object.keys(errors) };
    }
    const actor = await getAdminActor("settings");
    if (!actor.ok) return refused(actor.code);
    try {
      const { email, reason } = parsed.data;
      return { ok: true, lifted: await adminLiftEmailBlock(actor.ctx.client, email, reason) };
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
  },
);
