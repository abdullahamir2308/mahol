"use server";

import { costBucket } from "@/lib/analytics/events";
import { trackServer } from "@/lib/analytics/server";
import { withActionContext } from "@/lib/log";
import {
  uuidSchema,
  validatePlan,
  type PlanErrors,
  type PlanLifecycleStatus,
  type PlanMode,
  isEditableStatus,
} from "@mahol/core";
import { toMaholDbError, type MaholClient } from "@mahol/db";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getActor } from "../plans/_lib/actor";
import { planFailureFromDb, type PlanFailure, type PlanFormErrorCode } from "./_lib/errors";
import { toRuleInput } from "./_lib/form";
import { persistPlan, type ExistingPlanRow } from "./_lib/save";
import { buildSharePayload, type SharePayload } from "./_lib/share-payload";

export type SavePlanResult =
  | {
      status: "saved";
      planId: string;
      planStatus: PlanLifecycleStatus;
      /** True when this save made the plan live: show the share sheet. */
      publishedNow: boolean;
      /** Asked to publish, but saved as a draft: the host's ID has to be checked first. */
      hostCheckRequired: boolean;
      share: SharePayload | null;
    }
  | { status: "invalid"; errors: PlanErrors }
  | { status: "error"; code: PlanFormErrorCode };

const submissionSchema = z.object({
  /** Present when editing a stored plan (or continuing a draft saved a moment ago). */
  planId: uuidSchema.nullish(),
  /** A new plan for one of the host's crews; the database refuses a crew they are not in. */
  crewId: uuidSchema.nullish(),
  intent: z.enum(["draft", "publish"]),
  values: z.record(z.string(), z.unknown()),
});

async function categorySlug(client: MaholClient, categoryId: unknown): Promise<string | null> {
  if (!uuidSchema.safeParse(categoryId).success) return null;
  const { data, error } = await client
    .from("categories")
    .select("slug")
    .eq("id", categoryId as string)
    .maybeSingle();
  if (error) throw toMaholDbError(error);
  return data?.slug ?? null;
}

async function loadExisting(client: MaholClient, planId: string): Promise<ExistingPlanRow | null> {
  const { data, error } = await client
    .from("plans")
    .select("id, host_id, status, audience, starts_at, spots_taken")
    .eq("id", planId)
    .maybeSingle();
  if (error) throw toMaholDbError(error);
  return data;
}

/**
 * Saves S6 as a draft or publishes it, for a new plan or a stored one. The browser validates with the
 * same rules for instant feedback; this validates again (never trust the client), then writes as the
 * signed-in host, so the database's own rules (audience vs gender, locked audience, capacity) apply on
 * top. Answers with a result the form can show; it never redirects.
 */
export const savePlanAction = withActionContext(
  "savePlan",
  async (input: unknown): Promise<SavePlanResult> => {
    const submission = submissionSchema.safeParse(input);
    if (!submission.success) return { status: "error", code: "save_failed" };
    const { planId, intent, values, crewId } = submission.data;

    const actor = await getActor();
    if (!actor.ok) return { status: "error", code: "not_authenticated" };
    const { user, profile, client } = actor;

    try {
      let existing: ExistingPlanRow | null = null;
      if (planId) {
        existing = await loadExisting(client, planId);
        // Someone else's plan looks exactly like a missing one.
        if (!existing || existing.host_id !== user.id) {
          return { status: "error", code: "plan_not_found" };
        }
        if (!isEditableStatus(existing.status)) return { status: "error", code: "not_allowed" };
      }

      // A live plan is always checked as strictly as a publish; a draft only as far as it is asked to be.
      const mode: PlanMode =
        intent === "publish" || (existing && existing.status !== "draft") ? "publish" : "draft";
      const slug = await categorySlug(client, values.categoryId);
      const validation = validatePlan(
        toRuleInput(values),
        {
          now: Date.now(),
          hostGender: profile.gender,
          categorySlug: slug,
          existing: existing
            ? {
                status: existing.status,
                audience: existing.audience === "mixed" ? "family" : existing.audience,
                startsAt: existing.starts_at,
                spotsTaken: existing.spots_taken,
              }
            : null,
        },
        mode,
      );
      if (!validation.ok) return { status: "invalid", errors: validation.errors };
      const data = validation.data;

      const saved = await persistPlan(client, {
        hostId: user.id,
        existing,
        data,
        crewId: crewId ?? null,
        // Saving changes to a live plan never "publishes" again, so keep the draft path for drafts only.
        intent: existing && existing.status !== "draft" ? "draft" : intent,
      });

      const userId = user.id;
      after(async () => {
        if (saved.created) await trackServer(userId, "plan_created");
        if (saved.publishedNow) {
          await trackServer(userId, "plan_published", {
            category: slug ?? "unknown",
            capacity: data.capacity,
            cost_bucket: costBucket(data.costPerPersonPkr),
            audience: data.audience,
          });
        }
      });
      revalidatePath("/plans");

      return {
        status: "saved",
        planId: saved.planId,
        planStatus: saved.status,
        publishedNow: saved.publishedNow,
        hostCheckRequired: saved.hostCheckRequired,
        share: saved.publishedNow
          ? await buildSharePayload(saved.planId, data.title, data.startsAt)
          : null,
      };
    } catch (error) {
      const failure: PlanFailure = planFailureFromDb(error);
      if (failure.status === "error" && failure.code === "not_allowed") {
        // One reason has its own words: the city was closed (after the form was opened, or before a draft went live).
        const cityId = uuidSchema.safeParse(values.cityId);
        const { data: city } = cityId.success
          ? await client.from("cities").select("is_live").eq("id", cityId.data).maybeSingle()
          : { data: null };
        if (city && !city.is_live) return { status: "invalid", errors: { cityId: "city_closed" } };
      }
      // Unexpected failures (not a database refusal) still reach the logger and Sentry.
      if (failure.status === "error" && failure.code === "save_failed") throw error;
      return failure;
    }
  },
);
