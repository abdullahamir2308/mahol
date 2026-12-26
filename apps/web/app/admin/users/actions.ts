"use server";

import { getAdminActor } from "@/lib/admin/access";
import { adminErrorKey } from "@/lib/admin/errors";
import { searchUsers } from "@/lib/admin/rpc";
import { withActionContext } from "@/lib/log";
import { personName } from "@/lib/admin/format";
import {
  canActOnAccount,
  canAssignRoles,
  emailInputSchema,
  linkedAccountsInputSchema,
  userRoleInputSchema,
  userStatusInputSchema,
  type AccountStatusName,
} from "@mahol/core";
import { adminBanWithLinked, adminLinkedAccounts, setUserRole, setUserStatus } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { refused, type AdminActionResult } from "../_lib/result";

/**
 * Suspend, ban or reinstate an account; a ban may take other accounts on the same mailbox along, all or
 * nothing. Moderators cannot touch staff accounts (the database refuses).
 */
export const setUserStatusAction = withActionContext(
  "admin.setUserStatus",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = userStatusInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("users");
    if (!actor.ok) return refused(actor.code);
    try {
      const { userId, status, reason, linkedIds } = parsed.data;
      if (linkedIds) await adminBanWithLinked(actor.ctx.client, { userId, linkedIds, reason });
      else await setUserStatus(actor.ctx.client, userId, status, reason);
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

/** Another live account on the same mailbox, as the ban dialogs show it. */
export interface LinkedAccountView {
  id: string;
  name: string | null;
  status: AccountStatusName;
  joinedAt: string;
  /** Partly hidden, as in the people search. */
  emailHint: string | null;
  /** False: banned already, the moderator's own account, or staff that needs an admin. */
  canBan: boolean;
}

/** The other live accounts on this person's mailbox. Read-only: nothing is banned until the dialog is saved. */
export const linkedAccountsAction = withActionContext(
  "admin.linkedAccounts",
  async (input: unknown): Promise<AdminActionResult<{ accounts: LinkedAccountView[] }>> => {
    const parsed = linkedAccountsInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("users");
    if (!actor.ok) return refused(actor.code);
    const { client, role, user } = actor.ctx;
    try {
      const rows = await adminLinkedAccounts(client, parsed.data.userId);
      return {
        ok: true,
        accounts: rows.map((row) => ({
          id: row.id,
          name: personName(row),
          status: row.status,
          joinedAt: row.created_at,
          emailHint: row.email_hint,
          canBan: row.status !== "banned" && row.id !== user.id && canActOnAccount(role, row.role),
        })),
      };
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
  },
);

/**
 * People search by e-mail address. An action and not a query string, so that the address stays out of
 * web addresses, history and request logs: the page is then opened with the ids found.
 */
export const findPeopleByEmailAction = withActionContext(
  "admin.findPeopleByEmail",
  async (input: unknown): Promise<AdminActionResult<{ ids: string[] }>> => {
    const parsed = emailInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid_email" };
    const actor = await getAdminActor("users");
    if (!actor.ok) return refused(actor.code);
    try {
      const rows = await searchUsers(actor.ctx.client, { query: parsed.data.email, limit: 20 });
      return { ok: true, ids: rows.map((row) => row.id) };
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
  },
);
