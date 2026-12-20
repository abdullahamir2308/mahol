import type { JoinMode, PlanAudience, PlanDetail, PlanStatus, PublicPlanFull } from "@mahol/db";
import type { Locale } from "@mahol/i18n";
import { displayName } from "./display";

export type SkillLevel = "any" | "beginner" | "intermediate" | "advanced";

/**
 * What the plan page shows, whichever read path produced it: the public function (logged out, or a
 * viewer who hasn't finished onboarding) or the full plan row (signed in, so RLS has already applied
 * the audience rules). Fields only the second path knows are null on the first.
 */
export interface PlanView {
  id: string;
  title: string;
  audience: PlanAudience;
  categoryName: string;
  /** For analytics only (slugs are not personal data). */
  categorySlug: string;
  cityName: string;
  areaName: string | null;
  startsAt: string;
  endsAt: string | null;
  costPerPersonPkr: number;
  costNote: string | null;
  capacity: number;
  spotsTaken: number;
  status: PlanStatus;
  joinMode: JoinMode | null;
  skillLevel: SkillLevel | null;
  /** Never part of the public read; only signed-in viewers get it. */
  description: string | null;
  /** `id` is known only on the signed-in path (report/block entry points, W2.5). */
  host: { id: string | null; name: string | null; verified: boolean };
  /** Cover fields as stored (resolved to a picture by lib/covers). */
  cover: { path: string | null; preset: string | null; color: string | null };
}

const pick = (row: { en: string; ur: string }, locale: Locale) =>
  locale === "ur" ? row.ur : row.en;

export function fromPublicPlan(plan: PublicPlanFull, locale: Locale): PlanView {
  return {
    id: plan.id,
    title: plan.title,
    audience: plan.audience,
    categoryName: pick({ en: plan.category_name_en, ur: plan.category_name_ur }, locale),
    categorySlug: plan.category_slug,
    cityName: pick({ en: plan.city_name_en, ur: plan.city_name_ur }, locale),
    areaName: plan.area_name,
    startsAt: plan.starts_at,
    endsAt: plan.ends_at,
    costPerPersonPkr: plan.cost_per_person_pkr,
    costNote: null,
    capacity: plan.capacity,
    spotsTaken: Math.max(0, plan.capacity - plan.spots_left),
    status: plan.spots_left <= 0 ? "full" : "published",
    joinMode: null,
    skillLevel: null,
    description: null,
    host: {
      id: null,
      name: displayName({
        first_name: plan.host_first_name,
        last_initial: plan.host_last_initial,
      }),
      verified: false,
    },
    cover: { path: plan.cover_path, preset: plan.cover_preset, color: plan.cover_color },
  };
}

export function fromPlanDetail(
  detail: PlanDetail,
  names: { category: string; categorySlug: string; city: string },
): PlanView {
  const { plan } = detail;
  return {
    id: plan.id,
    title: plan.title,
    audience: plan.audience,
    categoryName: names.category,
    categorySlug: names.categorySlug,
    cityName: names.city,
    areaName: plan.area_name,
    startsAt: plan.starts_at,
    endsAt: plan.ends_at,
    costPerPersonPkr: plan.cost_per_person_pkr,
    costNote: plan.cost_note,
    capacity: plan.capacity,
    spotsTaken: plan.spots_taken,
    status: plan.status,
    joinMode: plan.join_mode,
    skillLevel: plan.skill_level,
    description: plan.description?.trim() ? plan.description : null,
    host: {
      id: plan.host_id,
      name: displayName(detail.host),
      verified: detail.host?.is_verified_host ?? false,
    },
    cover: { path: plan.cover_path, preset: plan.cover_preset, color: plan.cover_color },
  };
}

export const spotsLeft = (view: Pick<PlanView, "capacity" | "spotsTaken">) =>
  Math.max(0, view.capacity - view.spotsTaken);

/** Only https links go into an href (the DB enforces it too; this is the second lock). */
export function safeMapsUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}
