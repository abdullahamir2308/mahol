import type { PublicPlan } from "@mahol/db";

/** The strings an OG card needs, already resolved from the catalog (English: see route.tsx). */
export interface OgText {
  genericTitle: string;
  genericSubtitle: string;
  full: string;
  free: string;
  spotsLeft: (count: number) => string;
  /** "6:00 PM" style date and time, Pakistan time. */
  when: (date: Date) => string;
  cost: (pkr: number) => string;
}

export type OgCard =
  | { kind: "generic"; title: string; subtitle: string }
  | {
      kind: "plan";
      title: string;
      category: string;
      when: string;
      where: string;
      spots: { filled: number; total: number; label: string };
      cost: string;
    };

/**
 * The default OG font only has Latin glyphs. Anything else (Urdu text, emoji) would render as boxes,
 * or make the renderer fetch emoji images from a CDN, so such titles fall back to the category name.
 */
const RENDERABLE = /^[ -~ -ɏ‐-‧‰-⁞₨€₹]*$/;

export function isOgRenderable(text: string): boolean {
  return RENDERABLE.test(text);
}

export function truncate(text: string, max: number): string {
  const chars = [...text.trim()];
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max - 1).join("")}…`;
}

/**
 * What the preview image says. Built only from the logged-out view of a plan, so it holds nothing
 * private; a missing plan and a restricted (women-only / men-only) plan both get the generic card.
 */
export function buildOgCard(plan: PublicPlan | null, text: OgText): OgCard {
  if (!plan || plan.restricted) {
    return { kind: "generic", title: text.genericTitle, subtitle: text.genericSubtitle };
  }

  const title = isOgRenderable(plan.title) ? plan.title : plan.category_name_en;
  const where = [plan.area_name, plan.city_name_en]
    .filter((part): part is string => Boolean(part) && isOgRenderable(part as string))
    .join(", ");
  const left = Math.max(0, plan.spots_left);

  return {
    kind: "plan",
    title: truncate(title, 70),
    category: plan.category_name_en,
    when: text.when(new Date(plan.starts_at)),
    where: truncate(where, 60),
    spots: {
      filled: Math.max(0, plan.capacity - left),
      total: plan.capacity,
      label: left === 0 ? text.full : text.spotsLeft(left),
    },
    cost: plan.cost_per_person_pkr > 0 ? text.cost(plan.cost_per_person_pkr) : text.free,
  };
}
