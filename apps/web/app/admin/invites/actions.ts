"use server";

import { getAdminActor } from "@/lib/admin/access";
import { adminErrorKey } from "@/lib/admin/errors";
import { withActionContext } from "@/lib/log";
import {
  addEmailInvitesInputSchema,
  emailInputSchema,
  removeEmailInviteInputSchema,
} from "@mahol/core";
import {
  adminAddEmailInvites,
  adminListEmailInvites,
  adminRemoveEmailInvite,
  type EmailInvite,
  type EmailInviteResult,
} from "@mahol/db";
import { revalidatePath } from "next/cache";
import { refused, type AdminActionResult } from "../_lib/result";

/**
 * Invites by e-mail (admins only): who may join with Google or a code by e-mail while sign-up is by invite.
 * The database writes the audit rows, without addresses. Nothing here is logged or sent back in full.
 */

/** Adds up to 200 addresses. One answer per entry, in the same order; a wrong one doesn't stop the rest. */
export const addEmailInvitesAction = withActionContext(
  "admin.addEmailInvites",
  async (input: unknown): Promise<AdminActionResult<{ results: EmailInviteResult[] }>> => {
    const parsed = addEmailInvitesInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("invites");
    if (!actor.ok) return refused(actor.code);
    try {
      const results = await adminAddEmailInvites(actor.ctx.client, parsed.data.emails);
      revalidatePath("/admin/invites");
      return { ok: true, results };
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
  },
);

/** The invite that covers one exact address (any spelling of its mailbox). An action, so it isn't in a URL. */
export const findEmailInviteAction = withActionContext(
  "admin.findEmailInvite",
  async (input: unknown): Promise<AdminActionResult<{ invite: EmailInvite | null }>> => {
    const parsed = emailInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid_email" };
    const actor = await getAdminActor("invites");
    if (!actor.ok) return refused(actor.code);
    try {
      const [invite] = await adminListEmailInvites(actor.ctx.client, { email: parsed.data.email });
      return { ok: true, invite: invite ?? null };
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
  },
);

/** Takes an invite away. Someone who has joined already keeps the account. */
export const removeEmailInviteAction = withActionContext(
  "admin.removeEmailInvite",
  async (input: unknown): Promise<AdminActionResult> => {
    const parsed = removeEmailInviteInputSchema.safeParse(input);
    if (!parsed.success) return { ok: false, code: "invalid" };
    const actor = await getAdminActor("invites");
    if (!actor.ok) return refused(actor.code);
    try {
      const removed = await adminRemoveEmailInvite(actor.ctx.client, parsed.data.inviteId);
      revalidatePath("/admin/invites");
      return removed ? { ok: true } : { ok: false, code: "not_found" };
    } catch (error) {
      return { ok: false, code: adminErrorKey(error) };
    }
  },
);
