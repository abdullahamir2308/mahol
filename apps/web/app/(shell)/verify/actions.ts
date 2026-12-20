"use server";

import { getActor } from "@/app/(shell)/plans/_lib/actor";
import { dbErrorCode, errorKey, VERIFY_ERROR_KEYS } from "@/components/safety/errors";
import { withActionContext } from "@/lib/log";
import { verificationPathsOwnedBy, verificationSubmitSchema } from "@mahol/core";
import { submitHostVerification } from "@mahol/db";
import { getTranslations } from "next-intl/server";
import { revalidatePath } from "next/cache";

export type VerifyResult = { status: "ok" } | { status: "error"; code: string; message: string };

async function failure(code: string): Promise<VerifyResult> {
  const t = await getTranslations("verify.errors");
  return { status: "error", code, message: t(errorKey(VERIFY_ERROR_KEYS, code)) };
}

/**
 * S16: the three photos are already in the private `host-verifications` bucket (uploaded by the
 * browser with the user's own session; storage RLS allows only `<uid>/<random>-<kind>.jpg`). This
 * records the submission; the database checks the files exist, the folder is the caller's, and the
 * 5-per-day limit.
 */
export const submitVerificationAction = withActionContext(
  "submitVerification",
  async (input: unknown): Promise<VerifyResult> => {
    const parsed = verificationSubmitSchema.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure(actor.code);
    if (!verificationPathsOwnedBy(parsed.data, actor.user.id)) return failure("invalid_input");
    try {
      await submitHostVerification(actor.client, parsed.data);
    } catch (error) {
      const code = dbErrorCode(error);
      if (code === "generic") throw error;
      return failure(code);
    }
    revalidatePath("/verify");
    revalidatePath("/settings/safety");
    return { status: "ok" };
  },
);
