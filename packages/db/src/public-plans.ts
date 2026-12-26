import { isUuid, type MaholClient, type PlanAudience } from "./client";
import { toMaholDbError } from "./errors";

/** Family plan (or any plan the signed-in viewer may see): public fields, never the meeting point. */
export interface PublicPlanFull {
  id: string;
  audience: PlanAudience;
  restricted: false;
  title: string;
  category_id: string;
  category_slug: string;
  category_name_en: string;
  category_name_ur: string;
  city_id: string;
  city_slug: string;
  city_name_en: string;
  city_name_ur: string;
  starts_at: string;
  area_name: string | null;
  ends_at: string | null;
  cost_per_person_pkr: number;
  capacity: number;
  spots_left: number;
  /** Null when the host is hidden from this viewer (hide_from_men, banned). */
  host_first_name: string | null;
  /** Always null for logged-out viewers (first name only); otherwise as host_first_name. */
  host_last_initial: string | null;
  /** Upload base path in the plan-covers bucket (`<plan_id>/<random>`); variants -800/-1600.webp. */
  cover_path: string | null;
  /** Curated library id `<category-slug>/<n>`; null with cover_path null = automatic. */
  cover_preset: string | null;
  /** `#RRGGBB` placeholder shown while the cover loads. */
  cover_color: string | null;
}

/**
 * A men_only/women_only plan seen by a viewer whose gender is unknown (logged out, or signed in
 * without finishing onboarding). Only id + audience are known; render "A plan for women/men.
 * Sign in to see it." Every other field is null on the wire; treat it as absent.
 */
export interface PublicPlanRestricted {
  id: string;
  audience: Extract<PlanAudience, "men_only" | "women_only">;
  restricted: true;
  title?: null;
  category_id?: null;
  category_slug?: null;
  category_name_en?: null;
  category_name_ur?: null;
  city_id?: null;
  city_slug?: null;
  city_name_en?: null;
  city_name_ur?: null;
  starts_at?: null;
  area_name?: null;
  ends_at?: null;
  cost_per_person_pkr?: null;
  capacity?: null;
  spots_left?: null;
  host_first_name?: null;
  host_last_initial?: null;
  /** Restricted plans never carry a cover: render the brand fallback. */
  cover_path?: null;
  cover_preset?: null;
  cover_color?: null;
}

export type PublicPlan = PublicPlanFull | PublicPlanRestricted;

export const PUBLIC_PREVIEW_DEFAULT_LIMIT = 3;
export const PUBLIC_PREVIEW_MAX_LIMIT = 10;

// The generated types can't express nullability of function result columns; the SQL contract
// (supabase/migrations/*_public_plan_access.sql) is what PublicPlan describes.
function asPublicPlans(rows: unknown): PublicPlan[] {
  return (Array.isArray(rows) ? rows : []) as PublicPlan[];
}

/**
 * Public plan for /p/[id] and /api/og; works logged out. Returns null for missing, draft,
 * cancelled or completed plans, and for signed-in users whose gender doesn't match the audience.
 * Gendered plans with an unknown viewer gender come back as PublicPlanRestricted.
 */
export async function getPublicPlan(
  client: MaholClient,
  planId: string,
): Promise<PublicPlan | null> {
  if (!isUuid(planId)) return null;
  const { data, error } = await client.rpc("get_public_plan", { p_plan_id: planId });
  if (error) throw toMaholDbError(error);
  return asPublicPlans(data)[0] ?? null;
}

/** Upcoming published family plans in a city for the logged-out landing page (max 10). */
export async function listPublicPlanPreviews(
  client: MaholClient,
  cityId: string,
  limit: number = PUBLIC_PREVIEW_DEFAULT_LIMIT,
): Promise<PublicPlanFull[]> {
  if (!isUuid(cityId)) return [];
  const safeLimit = Math.min(
    Math.max(Math.trunc(Number.isFinite(limit) ? limit : PUBLIC_PREVIEW_DEFAULT_LIMIT), 1),
    PUBLIC_PREVIEW_MAX_LIMIT,
  );
  const { data, error } = await client.rpc("list_public_plan_previews", {
    p_city_id: cityId,
    p_limit: safeLimit,
  });
  if (error) throw toMaholDbError(error);
  return asPublicPlans(data).filter((p): p is PublicPlanFull => !p.restricted);
}

/**
 * The next public family plans of all open cities, soonest first, for the logged-out landing page. One query,
 * however many cities there are.
 */
export async function listPublicPlansSoon(
  client: MaholClient,
  limit: number = PUBLIC_PREVIEW_DEFAULT_LIMIT,
): Promise<PublicPlanFull[]> {
  const { data, error } = await client.rpc("list_public_plans_soon", {
    p_limit: Math.min(Math.max(Math.trunc(limit), 1), PUBLIC_PREVIEW_MAX_LIMIT),
  });
  if (error) throw toMaholDbError(error);
  return asPublicPlans(data).filter((p): p is PublicPlanFull => !p.restricted);
}
