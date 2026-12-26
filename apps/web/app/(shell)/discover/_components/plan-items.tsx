import { COVER_SIZES, planCover } from "@/lib/covers/image";
import type { DiscoverPlan, PublicProfile } from "@mahol/db";
import { PlanCard } from "@mahol/ui";
import Link from "next/link";
import { toCardAudience } from "@/app/p/[id]/_lib/display";
import type { RefItem } from "../_lib/data";

export interface PlanItemsContext {
  hosts: ReadonlyMap<string, PublicProfile>;
  city: RefItem | null;
  categories: readonly RefItem[];
}

/** PlanCard v2 props for a Discover plan (server-side: resolves and sizes the cover). */
export function discoverCardProps(
  plan: DiscoverPlan,
  { hosts, city, categories }: PlanItemsContext,
  options: {
    priority?: boolean;
    sizes?: string;
    /** Written on the card, where a list mixes cities. */
    cityName?: string;
  } = {},
) {
  const category = categories.find((c) => c.id === plan.category_id);
  const { cover, color } = planCover(
    {
      id: plan.id,
      categorySlug: category?.slug,
      coverPath: plan.cover_path,
      coverPreset: plan.cover_preset,
      coverColor: plan.cover_color,
    },
    options.sizes ?? COVER_SIZES.card,
  );
  const host = hosts.get(plan.host_id);
  const hostName = host?.first_name?.trim();
  return {
    href: `/p/${plan.id}?src=discover`,
    linkAs: Link,
    title: plan.title,
    startsAt: plan.starts_at,
    // The page heading already names the city; fall back to it when the host left the area empty.
    area: plan.area_name ?? options.cityName ?? city?.name ?? "",
    city: plan.area_name ? options.cityName : undefined,
    categoryLabel: category?.name,
    categorySlug: category?.slug,
    audience: toCardAudience(plan.audience),
    filled: plan.spots_taken,
    capacity: plan.capacity,
    costPerPerson: plan.cost_per_person_pkr,
    status: plan.status === "full" ? ("full" as const) : ("open" as const),
    // The roster is private to members; the host (when visible to this viewer) is the first face
    // and everyone holding a spot counts as going.
    going: hostName ? [{ id: plan.host_id, name: hostName }] : [],
    goingTotal: plan.spots_taken + 1,
    cover,
    coverColor: color,
    sizes: options.sizes ?? COVER_SIZES.card,
    priority: options.priority,
  };
}

/**
 * Plan cards as list items. Server-rendered both on first load (page.tsx) and for "show more"
 * (actions.tsx streams these back), so the cards never ship as client code.
 */
export function PlanItems({
  plans,
  context,
  priorityFirst = false,
}: {
  plans: readonly DiscoverPlan[];
  context: PlanItemsContext;
  /** The first card's photo is likely the LCP element on first load. */
  priorityFirst?: boolean;
}) {
  return (
    <>
      {plans.map((plan, i) => (
        <li key={plan.id} data-plan-card="">
          <PlanCard
            {...discoverCardProps(plan, context, { priority: priorityFirst && i === 0 })}
            headingLevel={3}
          />
        </li>
      ))}
    </>
  );
}
