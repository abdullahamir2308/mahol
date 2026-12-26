"use server";

import { getSessionUser } from "@/lib/auth";
import { withActionContext } from "@/lib/log";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { cityRequestSchema } from "@mahol/core";
import { requestCity } from "@mahol/db";

/**
 * "My city isn't listed": saves the name the person typed and the nearest listed city. Sign-up doesn't wait for
 * it, so the answer is only yes or no. The name is never logged.
 */
export const requestCityAction = withActionContext(
  "requestCity",
  async (input: unknown): Promise<{ ok: boolean }> => {
    const parsed = cityRequestSchema.safeParse(input);
    if (!parsed.success || !(await getSessionUser())) return { ok: false };
    try {
      await requestCity(
        await createSupabaseServerClient(),
        parsed.data.name,
        parsed.data.nearestCityId,
      );
      return { ok: true };
    } catch {
      return { ok: false };
    }
  },
);
