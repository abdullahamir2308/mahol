"use server";

import { adminErrorKey } from "@/lib/admin/errors";
import { getAdminActor } from "@/lib/admin/access";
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

/** Make someone an ambassador or moderator, or take the role away. Admins only, and never to admin. */
export const setUserRoleAction = withActionContext(
  "admin.setUserRole",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = userRoleInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("users");
    if (!actor.ok) return refused(actor.code);
    if (!canAssignRoles(actor.ctx.role)) return refused("forbidden");
    try {
      await setUserRole(actor.ctx.client, parsed.data.userId, parsed.data.role);
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
    revalidatePath("/admin", "layout");
    return { ok: true };
  },
);
