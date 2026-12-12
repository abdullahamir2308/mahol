import {
  perPersonCost,
  type PlanAudienceChoice,
  type PlanJoinMode,
  type PlanSkillLevel,
} from "@mahol/core";

/**
 * What the S6 form holds while the host fills it in. Text fields are plain strings (possibly empty),
 * times are UTC ISO instants (the date picker takes and returns UTC), and the cost is the TOTAL the
 * host expects to pay; the per-person price that is stored is derived from it with the capacity.
 */
export interface PlanFormValues {
  categoryId: string;
  cityId: string;
  title: string;
  description: string;
  skillLevel: PlanSkillLevel;
  startsAt: string | null;
  isMultiDay: boolean;
  endsAt: string | null;
  areaName: string;
  meetingPoint: string;
  mapsUrl: string;
  capacity: number | null;
  costTotal: number | null;
  costNote: string;
  joinMode: PlanJoinMode;
  /** null until the host chooses: the audience cannot be changed after publishing, so there is no default. */
  audience: PlanAudienceChoice | null;
}

export const DEFAULT_CAPACITY = 8;

export function emptyPlanValues(cityId: string): PlanFormValues {
  return {
    categoryId: "",
    cityId,
    title: "",
    description: "",
    skillLevel: "any",
    startsAt: null,
    isMultiDay: false,
    endsAt: null,
    areaName: "",
    meetingPoint: "",
    mapsUrl: "",
    capacity: DEFAULT_CAPACITY,
    costTotal: null,
    costNote: "",
    joinMode: "approval",
    audience: null,
  };
}

/** Per-person cost for the stored plan. Garbage in stays garbage out, so the rules report it. */
function perPerson(total: unknown, capacity: unknown): number {
  if (total === null || total === undefined) return 0;
  if (typeof total !== "number" || !Number.isFinite(total)) return Number.NaN;
  if (total < 0) return -1;
  return perPersonCost(total, typeof capacity === "number" ? capacity : null);
}

/**
 * The form values as the plan rules (`validatePlan` in @mahol/core) expect them. The browser and the
 * server action both call this, so a plan is judged the same way in both places.
 */
export function toRuleInput(values: Record<string, unknown>): Record<string, unknown> {
  const { costTotal, ...rest } = values;
  return { ...rest, costPerPersonPkr: perPerson(costTotal, values.capacity) };
}

/** The columns of a stored plan the form edits, plus its private meeting point. */
export interface StoredPlanForForm {
  id: string;
  status: "draft" | "published" | "full" | "cancelled" | "completed";
  category_id: string;
  city_id: string;
  title: string;
  description: string | null;
  skill_level: PlanSkillLevel;
  starts_at: string;
  ends_at: string | null;
  is_multi_day: boolean;
  area_name: string | null;
  capacity: number;
  cost_per_person_pkr: number;
  cost_note: string | null;
  join_mode: PlanJoinMode;
  audience: "men_only" | "women_only" | "family" | "mixed";
  spots_taken: number;
  meeting_point_text: string | null;
  maps_url: string | null;
}

/** Form values for editing a stored plan. `mixed` cannot be edited yet, so it opens with no choice. */
export function valuesFromStored(plan: StoredPlanForForm): PlanFormValues {
  return {
    categoryId: plan.category_id,
    cityId: plan.city_id,
    title: plan.title,
    description: plan.description ?? "",
    skillLevel: plan.skill_level,
    startsAt: plan.starts_at,
    isMultiDay: plan.is_multi_day,
    endsAt: plan.ends_at,
    areaName: plan.area_name ?? "",
    meetingPoint: plan.meeting_point_text ?? "",
    mapsUrl: plan.maps_url ?? "",
    capacity: plan.capacity,
    // Hosts think in totals; the stored price is per person, so show what everyone pays together.
    costTotal: plan.cost_per_person_pkr > 0 ? plan.cost_per_person_pkr * plan.capacity : null,
    costNote: plan.cost_note ?? "",
    joinMode: plan.join_mode,
    audience: plan.audience === "mixed" ? null : plan.audience,
  };
}
