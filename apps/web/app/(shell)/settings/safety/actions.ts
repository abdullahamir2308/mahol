"use server";

import { getActor } from "@/app/(shell)/plans/_lib/actor";
import { errorKey, PRIVACY_ERROR_KEYS } from "@/components/safety/errors";
import { withActionContext } from "@/lib/log";
import { canHideFromMen, privacySettingsSchema } from "@mahol/core";
import { toMaholDbError } from "@mahol/db";
import { getTranslations } from "next-intl/server";
import { revalidatePath } from "next/cache";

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
