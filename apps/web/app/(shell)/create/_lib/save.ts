import type { PlanData } from "@mahol/core";
import { MaholDbError, toMaholDbError, type MaholClient, type PlanStatus } from "@mahol/db";

/** The part of a stored plan the save needs to know about. */
export interface ExistingPlanRow {
  id: string;
  host_id: string;
  status: PlanStatus;
  audience: "men_only" | "women_only" | "family" | "mixed";
  starts_at: string;
  spots_taken: number;
}

/** Columns the host can write on `plans` (never host_id, counts or status: those are not the form's to set). */
export function toPlanRow(data: PlanData) {
  return {
    category_id: data.categoryId,
    city_id: data.cityId,
    title: data.title,
    description: data.description,
    starts_at: data.startsAt,
    ends_at: data.endsAt,
    is_multi_day: data.isMultiDay,
    area_name: data.areaName,
    capacity: data.capacity,
    cost_per_person_pkr: data.costPerPersonPkr,
    cost_note: data.costNote,
    audience: data.audience,
    join_mode: data.joinMode,
    skill_level: data.skillLevel,
  };
}

export interface PersistResult {
  planId: string;
  /** What the plan is after saving (`published` can become `full` at once for a tiny plan). */
  status: PlanStatus;
  created: boolean;
  /** True when this save is the one that took the plan from draft to live. */
  publishedNow: boolean;
  /** Saved as a draft instead of published: the host's ID has to be checked first. */
  hostCheckRequired: boolean;
}

/**
 * Writes a validated plan as the host, in the order the database expects (docs: packages/db README):
 * the plan row first, then its private meeting point, and only then the switch to `published`, so a
 * live plan always has its meeting point and a failure half-way leaves a draft, never a half-live plan.
 * Throws `MaholDbError` when the database refuses.
 */
export async function persistPlan(
  client: MaholClient,
  args: {
    hostId: string;
    existing: ExistingPlanRow | null;
    data: PlanData;
    intent: "draft" | "publish";
    /** Only used when the plan is created: the crew whose members are invited first. */
    crewId?: string | null;
  },
): Promise<PersistResult> {
  const { hostId, existing, data, intent, crewId } = args;
  const row = toPlanRow(data);

  let planId: string;
  if (existing === null) {
    const { data: inserted, error } = await client
      .from("plans")
      .insert({ ...row, host_id: hostId, status: "draft", ...(crewId ? { crew_id: crewId } : {}) })
      .select("id")
      .single();
    if (error) throw toMaholDbError(error);
    planId = inserted.id;
  } else {
    planId = existing.id;
    // Members joined under the published audience, so it is not sent once the plan has left draft.
    const { audience, ...rest } = row;
    const patch = existing.status === "draft" ? { ...rest, audience } : rest;
    const { data: updated, error } = await client
      .from("plans")
      .update(patch)
      .eq("id", planId)
      .select("id")
      .maybeSingle();
    if (error) throw toMaholDbError(error);
    if (!updated) throw new MaholDbError("plan_not_found", "plan_not_found", null, null);
  }

  // Only a plan that already has a private row, or one that now has something to put in it.
  if (existing !== null || data.meetingPoint !== null || data.mapsUrl !== null) {
    const { error } = await client
      .from("plan_private")
      .upsert(
        { plan_id: planId, meeting_point_text: data.meetingPoint, maps_url: data.mapsUrl },
        { onConflict: "plan_id" },
      );
    if (error) throw toMaholDbError(error);
  }

  let status: PlanStatus = existing?.status ?? "draft";
  let publishedNow = false;
  let hostCheckRequired = false;
  if (intent === "publish" && status === "draft") {
    const { data: live, error } = await client
      .from("plans")
      .update({ status: "published" })
      .eq("id", planId)
      .select("status")
      .maybeSingle();
    const failure = error ? toMaholDbError(error) : null;
    if (failure?.code === "host_check_required") {
      // Everything they wrote is stored by now. Say so with the plan's id, or the next try writes a second draft.
      hostCheckRequired = true;
    } else {
      if (failure) throw failure;
      if (!live) throw new MaholDbError("plan_not_found", "plan_not_found", null, null);
      status = live.status;
      publishedNow = true;
    }
  }

  return { planId, status, created: existing === null, publishedNow, hostCheckRequired };
}
