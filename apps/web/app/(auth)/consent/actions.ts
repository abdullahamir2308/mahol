"use server";

import { consentSchema, firstErrorByField, safeNextPath, type ConsentField } from "@mahol/core";
import { acceptLegalTerms, MaholDbError } from "@mahol/db";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionUser } from "../../../lib/auth";
import {
  ACCOUNT_DELETED_PATH,
  consentPath,
  GATE_COOKIE,
  signInPath,
} from "../../../lib/auth-paths";
import { gateCookieOptions, readAccountGate } from "../../../lib/auth-profile-gate";
import { bindUser, withActionContext } from "../../../lib/log";
import { createSupabaseServerClient } from "../../../lib/supabase/server";
import type { ConsentErrorCode } from "./errors";

export interface ConsentActionResult {
  error: ConsentErrorCode;
}

/**
 * Records that the signed-in person accepted the version of the terms they were shown
 * (`accept_legal_terms`), then sends them to where they were heading. The version comes from the page
 * they read; if a newer one was published meanwhile the database refuses (`legal_version_outdated`) and
 * the form shows the new one. Validated with the shared zod schema first.
 */
export async function acceptTerms(
  input: unknown,
  rawNext: unknown,
): Promise<ConsentActionResult | undefined> {
  // redirect() throws, so it happens outside the logging wrapper (a redirect is not an error).
  const result = await save(input, rawNext);
  if ("redirectTo" in result) redirect(result.redirectTo);
  return result;
}

const save = withActionContext(
  "acceptTerms",
  async (
    input: unknown,
    rawNext: unknown,
  ): Promise<ConsentActionResult | { redirectTo: string }> => {
    const next = safeNextPath(rawNext);
    const user = await getSessionUser();
    if (!user) return { redirectTo: signInPath(consentPath(next)) };
    await bindUser(user.id);

    const parsed = consentSchema.safeParse(input);
    if (!parsed.success) {
      const code = firstErrorByField<ConsentField>(parsed.error);
      return { error: code.accepted ? "terms_required" : "terms_outdated" };
    }

    const supabase = await createSupabaseServerClient();
    try {
      await acceptLegalTerms(supabase, parsed.data.version, parsed.data.locale);
    } catch (error) {
      if (!(error instanceof MaholDbError)) throw error;
      if (error.code === "not_authenticated") return { redirectTo: signInPath(consentPath(next)) };
      // The account was deleted since the page opened (the database accepts anyone who still exists).
      if (error.code === "account_inactive") return { redirectTo: ACCOUNT_DELETED_PATH };
      if (error.code === "legal_version_outdated") return { error: "terms_outdated" };
      return { error: "save_failed" };
    }

    // Accepted just now: the proxy can skip its database read for a while (lib/auth-profile-gate.ts).
    // Only for an active account: the database lets a paused person record an acceptance too, and the
    // hint must never say "active" for them.
    if ((await readAccountGate(supabase))?.route === "ok") {
      (await cookies()).set(GATE_COOKIE, user.id, gateCookieOptions());
    }
    return { redirectTo: next };
  },
);
