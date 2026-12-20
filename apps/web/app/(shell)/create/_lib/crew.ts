import {
  crewPlanPrefill,
  PLAN_AUDIENCES,
  PLAN_JOIN_MODES,
  PLAN_SKILL_LEVELS,
  uuidSchema,
  type CrewPlanPrefill,
  type PlanAudienceChoice,
} from "@mahol/core";
import { toMaholDbError, type MaholClient } from "@mahol/db";
import type { PlanFormValues } from "./form";

function oneOf<T extends string>(list: readonly T[], value: string, fallback: T): T {
  return (list as readonly string[]).includes(value) ? (value as T) : fallback;
}

/**
 * The create form's starting values for "Create next plan for this crew": the base values (the host's
 * own city, empty date) with what the crew's last plan was like laid over them. The date, time and
 * meeting point are always left for the host to choose.
 */
export function applyCrewPrefill(base: PlanFormValues, prefill: CrewPlanPrefill): PlanFormValues {
  return {
    ...base,
    categoryId: prefill.categoryId,
    cityId: prefill.cityId,
    title: prefill.title,
    description: prefill.description,
    areaName: prefill.areaName,
    capacity: prefill.capacity,
    costTotal: prefill.costTotal,
    skillLevel: oneOf(PLAN_SKILL_LEVELS, prefill.skillLevel, base.skillLevel),
    joinMode: oneOf(PLAN_JOIN_MODES, prefill.joinMode, base.joinMode),
    audience:
      prefill.audience === null
        ? null
        : (oneOf<PlanAudienceChoice>(
            PLAN_AUDIENCES,
            prefill.audience,
            "family",
          ) as PlanAudienceChoice),
  };
}

export interface CrewForCreate {
  id: string;
  name: string;
  prefill: CrewPlanPrefill;
}

/**
 * The crew named in `/create?crew=<id>`, with the plan it started from, or null when the value isn't
 * a crew id or the person isn't in that crew (RLS only shows crews they belong to). The form then
 * opens as a normal new plan.
 */
export async function loadCrewForCreate(
  client: MaholClient,
  crewParam: unknown,
): Promise<CrewForCreate | null> {
  const parsed = uuidSchema.safeParse(crewParam);
  if (!parsed.success) return null;
  const { data: crew, error } = await client
    .from("crews")
    .select("id, name, category_id, city_id, created_from_plan_id")
    .eq("id", parsed.data)
    .maybeSingle();
  if (error) throw toMaholDbError(error);
  if (!crew) return null;

  let source = null;
  if (crew.created_from_plan_id) {
    const { data, error: sourceError } = await client
      .from("plans")
      .select(
        "category_id, city_id, title, description, area_name, capacity, cost_per_person_pkr, skill_level, join_mode, audience",
      )
      .eq("id", crew.created_from_plan_id)
      .maybeSingle();
    if (sourceError) throw toMaholDbError(sourceError);
    source = data;
  }

  return {
    id: crew.id,
    name: crew.name,
    prefill: crewPlanPrefill(
      { name: crew.name, categoryId: crew.category_id, cityId: crew.city_id },
      source
        ? {
            categoryId: source.category_id,
            cityId: source.city_id,
            title: source.title,
            description: source.description,
            areaName: source.area_name,
            capacity: source.capacity,
            costPerPersonPkr: source.cost_per_person_pkr,
            skillLevel: source.skill_level,
            joinMode: source.join_mode,
            audience: source.audience,
          }
        : null,
    ),
  };
}
