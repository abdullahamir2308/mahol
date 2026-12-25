"use server";

import { trackServer } from "@/lib/analytics/server";
import { requireOnboardedUser } from "@/lib/auth";
import { enforceAccountGate } from "@/lib/auth-profile-enforce";
import { withActionContext } from "@/lib/log";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { uuidSchema } from "@mahol/core";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getTranslations } from "next-intl/server";
import { joinErrorKey } from "./_lib/join";
import { performJoin } from "./_lib/perform-join";

export type JoinActionState =
  | { status: "idle" }
  | { status: "done"; member: "approved" | "requested" | "waitlisted" }
  | { status: "error"; code: string; message: string };

async function failure(code: string): Promise<JoinActionState> {
  const t = await getTranslations("plan.join.errors");
  return { status: "error", code, message: t(joinErrorKey(code)) };
}

/**
 * "Join" / "Request to join" / "Join the waitlist". Calls `join_plan` as the signed-in user, so the
 * audience, capacity and approval rules are the database's, not ours. Signed-out callers are sent to
 * sign-in and come back to this plan.
 */
export const joinPlanAction = withActionContext(
  "joinPlan",
  async (_previous: JoinActionState, formData: FormData): Promise<JoinActionState> => {
    const parsed = uuidSchema.safeParse(formData.get("planId"));
    if (!parsed.success) return failure("invalid_input");
    const planId = parsed.data;

    // Signed out -> sign-in, unfinished profile -> onboarding; both come back to this plan.
    const { user } = await requireOnboardedUser(`/p/${planId}`);
    await enforceAccountGate();
    const supabase = await createSupabaseServerClient();

    const outcome = await performJoin(supabase, planId);
    if (outcome.status === "error") return failure(outcome.code);

    after(() => trackServer(user.id, "join_requested"));
    revalidatePath(`/p/${planId}`);
    return outcome;
  },
);
