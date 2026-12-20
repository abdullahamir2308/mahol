import { z } from "zod";
import { uuidSchema } from "./ids";
import { PLAN_TITLE_MAX } from "./plans";

/**
 * Crews (S13, W2.4): a group that played together and wants to play again. The database creates
 * them (`create_crew_from_plan`) and enforces who is in; these are the inputs the web app validates
 * and the way "Create next plan for this crew" fills the plan form. Pure, no I/O.
 */

export const CREW_NAME_MAX = 60;

/** Optional crew name when playing again; empty means "use the plan's title" (the database does that). */
export const crewNameSchema = z
  .string()
  .nullish()
  .transform((value) => {
    const text = (value ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
    return text === "" ? null : text;
  })
  .pipe(z.string().max(CREW_NAME_MAX).nullable());

export const createCrewInputSchema = z.object({
  planId: uuidSchema,
  name: crewNameSchema,
});
export type CreateCrewInput = z.output<typeof createCrewInputSchema>;

export const crewIdInputSchema = z.object({ crewId: uuidSchema });

/** The plan a crew came from, as much of it as the next plan starts with. */
export interface CrewSourcePlan {
  categoryId: string;
  cityId: string;
  title: string;
  description: string | null;
  areaName: string | null;
  capacity: number;
  costPerPersonPkr: number;
  skillLevel: string;
  joinMode: string;
  audience: string;
}

export interface CrewPlanPrefill {
  categoryId: string;
  cityId: string;
  title: string;
  description: string;
  areaName: string;
  capacity: number;
  /** What the group paid per person; the form asks for the total, so it multiplies by `capacity`. */
  costTotal: number | null;
  skillLevel: string;
  joinMode: string;
  /** `mixed` plans cannot be created any more, so they start with no choice. */
  audience: string | null;
}

/**
 * Where the next plan of a crew starts: the same kind of plan as last time, with the crew's name as
 * the title. Never the date or the meeting point: the host sets a new time, and the exact spot of the
 * last plan stays private to that plan. Falls back to the last plan's title when the crew has no name.
 */
export function crewPlanPrefill(
  crew: { name: string; categoryId: string; cityId: string },
  source: CrewSourcePlan | null,
): CrewPlanPrefill {
  const title = (crew.name.trim() || source?.title || "").slice(0, PLAN_TITLE_MAX);
  if (!source) {
    return {
      categoryId: crew.categoryId,
      cityId: crew.cityId,
      title,
      description: "",
      areaName: "",
      capacity: 8,
      costTotal: null,
      skillLevel: "any",
      joinMode: "approval",
      audience: null,
    };
  }
  return {
    categoryId: crew.categoryId,
    cityId: crew.cityId,
    title,
    description: source.description ?? "",
    areaName: source.areaName ?? "",
    capacity: source.capacity,
    costTotal: source.costPerPersonPkr > 0 ? source.costPerPersonPkr * source.capacity : null,
    skillLevel: source.skillLevel,
    joinMode: source.joinMode,
    audience: source.audience === "mixed" ? null : source.audience,
  };
}
