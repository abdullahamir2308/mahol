import { isUuid, type MaholClient, type PlanAudience } from './client';
import { toMaholDbError } from './errors';

/** Fields every public plan row has (also the full shape of a restricted row). */
interface PublicPlanBase {
  id: string;
  category_id: string;
  category_slug: string;
  category_name_en: string;
  category_name_ur: string;
  city_id: string;
  city_slug: string;
  city_name_en: string;
  city_name_ur: string;
  starts_at: string;
  audience: PlanAudience;
}

/** Family plan (or any plan the signed-in viewer may see): public fields, never the meeting point. */
export interface PublicPlanFull extends PublicPlanBase {
  restricted: false;
  title: string;
  area_name: string | null;
  ends_at: string | null;
  cost_per_person_pkr: number;
  capacity: number;
  spots_left: number;
  /** Null when the host is hidden from this viewer (hide_from_men, banned). */
  host_first_name: string | null;
  host_last_initial: string | null;
}

/**
 * Logged-out view of a men_only/women_only plan: only category, city, time and audience.
 * Render a "sign in to see this plan" card; never fill in missing fields.
 */
export interface PublicPlanRestricted extends PublicPlanBase {
  restricted: true;
  title: null;
  area_name: null;
  ends_at: null;
  cost_per_person_pkr: null;
  capacity: null;
  spots_left: null;
  host_first_name: null;
  host_last_initial: null;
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
 * cancelled or completed plans, and (signed in) for plans whose audience the viewer may not see.
 */
export async function getPublicPlan(client: MaholClient, planId: string): Promise<PublicPlan | null> {
  if (!isUuid(planId)) return null;
  const { data, error } = await client.rpc('get_public_plan', { p_plan_id: planId });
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
  const { data, error } = await client.rpc('list_public_plan_previews', { p_city_id: cityId, p_limit: safeLimit });
  if (error) throw toMaholDbError(error);
  return asPublicPlans(data).filter((p): p is PublicPlanFull => !p.restricted);
}
