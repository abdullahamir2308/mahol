"use server";

import { trackServer } from "@/lib/analytics/server";
import { withActionContext } from "@/lib/log";
import { uuidSchema } from "@mahol/core";
import { decideRequest, promoteWaitlist } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { getActor } from "../../_lib/actor";
import { requestErrorCode, requestErrorKey } from "./_lib/errors";

export type RequestActionResult =
  | { status: "ok"; outcome: "approved" | "declined" }
  | { status: "ok"; outcome: "promoted"; promoted: number }
  | { status: "error"; code: string; message: string };

const decideSchema = z.object({ memberId: uuidSchema, approve: z.boolean() });
const promoteSchema = z.object({ planId: uuidSchema });

async function failure(code: string): Promise<RequestActionResult> {
  const t = await getTranslations("requests.errors");
  return { status: "error", code, message: t(requestErrorKey(code)) };
}

function refresh(planId: string) {
  revalidatePath(`/plans/${planId}/requests`);
  revalidatePath("/plans");
  revalidatePath(`/p/${planId}`);
}

/**
 * The host approves or declines one request. `decide_request` does the work in the database, under
 * the plan's row lock: it checks that the caller hosts the plan, that the request is still pending
 * and (for approvals) that the plan has not started; declining also moves the waitlist up.
 */
export const decideRequestAction = withActionContext(
  "decideRequest",
  async (input: unknown): Promise<RequestActionResult> => {
    const parsed = decideSchema.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("not_authenticated");
    const { memberId, approve } = parsed.data;

    let planId: string;
    try {
      planId = (await decideRequest(actor.client, memberId, approve)).plan_id;
    } catch (error) {
      const code = requestErrorCode(error);
      if (code === "generic") throw error;
      return failure(code);
    }

    const userId = actor.user.id;
    after(() => trackServer(userId, approve ? "join_approved" : "join_declined"));
    refresh(planId);
    return { status: "ok", outcome: approve ? "approved" : "declined" };
  },
);

/** "Move people up": fills free spots from the waitlist (after the host raised the capacity, for example). */
export const promoteWaitlistAction = withActionContext(
  "promoteWaitlist",
  async (input: unknown): Promise<RequestActionResult> => {
    const parsed = promoteSchema.safeParse(input);
    if (!parsed.success) return failure("invalid_input");
    const actor = await getActor();
    if (!actor.ok) return failure("not_authenticated");

    let promoted: number;
    try {
      promoted = await promoteWaitlist(actor.client, parsed.data.planId);
    } catch (error) {
      const code = requestErrorCode(error);
      if (code === "generic") throw error;
      return failure(code);
    }

    refresh(parsed.data.planId);
    return { status: "ok", outcome: "promoted", promoted };
  },
);
