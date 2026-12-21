"use server";

import { getActor } from "@/app/(shell)/plans/_lib/actor";
import { errorKey, PRIVACY_ERROR_KEYS } from "@/components/safety/errors";
import { deleteAccount } from "@/lib/account/delete";
import { getSessionUser } from "@/lib/auth";
import { ONBOARDED_COOKIE } from "@/lib/auth-paths";
import { withActionContext } from "@/lib/log";
import { PUSH_DEVICE_COOKIE } from "@/lib/push/device-cookie";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  canHideFromMen,
  deleteAccountInputSchema,
  matchesDeleteConfirmation,
  privacySettingsSchema,
} from "@mahol/core";
import { toMaholDbError } from "@mahol/db";
import { locales } from "@mahol/i18n";
import { loadMessages } from "@mahol/i18n/messages";
import { getTranslations } from "next-intl/server";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

const ACCOUNT_DELETED_PATH = "/auth/account-deleted";

export type PrivacyResult = { status: "ok" } | { status: "error"; code: string; message: string };

async function failure(code: string): Promise<PrivacyResult> {
  const t = await getTranslations("safety.visibility.errors");
  return { status: "error", code, message: t(errorKey(PRIVACY_ERROR_KEYS, code)) };
}

/**
 * S14: who can see you. Writes the owner's own `profiles` row (RLS: owner only); the database
 * applies both flags in get_public_profiles, plan reads and family links. Only women can turn on
 * "hide from men" (it would mean nothing for anyone else).
 */
export const updatePrivacyAction = withActionContext(
  "updatePrivacy",
  async (input: unknown): Promise<PrivacyResult> => {
    const parsed = privacySettingsSchema.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("not_authenticated");
    const { hideFromMen, photoVisibility } = parsed.data;
    if (hideFromMen && !canHideFromMen(actor.profile.gender)) return failure("invalid_input");

    const { error } = await actor.client
      .from("profiles")
      .update({ hide_from_men: hideFromMen, photo_visibility: photoVisibility })
      .eq("id", actor.user.id);
    if (error) throw toMaholDbError(error);
    revalidatePath("/settings/safety");
    return { status: "ok" };
  },
);

export type DeleteAccountActionResult = {
  status: "error";
  code: "invalid_input" | "not_authenticated" | "unavailable" | "failed";
  message: string;
};

/**
 * S18 "Delete account" (W2.8 M5). The person typed the confirmation word (either language's word is
 * accepted, so switching language mid-way can't trap anyone). Then lib/account/delete.ts runs
 * delete_my_account() with their own session and, only after it succeeded, removes the auth user with
 * the service role. On success this device is signed out and sent to /auth/account-deleted (the
 * action never resolves then). Retrying after any failure is safe.
 */
export const deleteAccountAction = withActionContext(
  "deleteAccount",
  async (input: unknown): Promise<DeleteAccountActionResult> => {
    const t = await getTranslations("safety.data.delete");
    const word = t("word");
    const parsed = deleteAccountInputSchema.safeParse(input);
    const words = await Promise.all(
      locales.map(
        async (locale) =>
          ((await loadMessages(locale)) as { safety: { data: { delete: { word: string } } } })
            .safety.data.delete.word,
      ),
    );
    if (!parsed.success || !matchesDeleteConfirmation(parsed.data.confirmation, words)) {
      return { status: "error", code: "invalid_input", message: t("mismatch", { word }) };
    }
    const user = await getSessionUser();
    if (!user) {
      return {
        status: "error",
        code: "not_authenticated",
        message: t("errors.not_authenticated"),
      };
    }
    const supabase = await createSupabaseServerClient();
    const result = await deleteAccount(supabase, user.id);
    if (!result.ok) {
      return { status: "error", code: result.code, message: t(`errors.${result.code}`) };
    }
    // The auth user is gone; this clears the session cookies (an API error here changes nothing).
    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    const jar = await cookies();
    jar.delete(ONBOARDED_COOKIE);
    jar.delete(PUSH_DEVICE_COOKIE);
    // A public page: this one needs a session, which is gone now.
    redirect(ACCOUNT_DELETED_PATH);
  },
);
