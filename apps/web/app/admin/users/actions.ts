"use server";

import { getAdminActor } from "@/lib/admin/access";
import { adminErrorKey } from "@/lib/admin/errors";
import { searchUsers } from "@/lib/admin/rpc";
import { withActionContext } from "@/lib/log";
import { canAssignRoles, userRoleInputSchema, userStatusInputSchema } from "@mahol/core";
import { setUserRole, setUserStatus } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { refused, type AdminActionResult } from "../_lib/result";

/** Suspend, ban or reinstate an account. Moderators cannot touch staff accounts (the database refuses). */
export const setUserStatusAction = withActionContext(
  "admin.setUserStatus",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = userStatusInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("users");
    if (!actor.ok) return refused(actor.code);
    try {
      await setUserStatus(
        actor.ctx.client,
        parsed.data.userId,
        parsed.data.status,
        parsed.data.reason,
      );
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
    revalidatePath("/admin", "layout");
    return { ok: true };
  },
);

/**
 * Make someone an ambassador or moderator, or take the role away. Admins only, never to admin, and never
 * for an account that is an admin already: the target is looked up here (not taken from the page, which
 * could be stale or forged), so an admin cannot be demoted by this screen, themselves included.
 */
export const setUserRoleAction = withActionContext(
  "admin.setUserRole",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = userRoleInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("users");
    if (!actor.ok) return refused(actor.code);
    if (!canAssignRoles(actor.ctx.role)) return refused("forbidden");
    try {
      const [target] = await searchUsers(actor.ctx.client, { ids: [parsed.data.userId], limit: 1 });
      if (!target) return { ok: false, code: "not_found" };
      if (target.role === "admin") return refused("forbidden");
      await setUserRole(actor.ctx.client, parsed.data.userId, parsed.data.role);
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
    revalidatePath("/admin", "layout");
    return { ok: true };
  },
);
