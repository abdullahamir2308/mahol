import type { DiscoverPlan, PublicProfile } from "@mahol/db";
import { PlanCard } from "@mahol/ui";
import Link from "next/link";
import { displayName, toCardAudience } from "@/app/p/[id]/_lib/display";
import type { RefItem } from "../_lib/data";

/**
 * Plan cards as list items. Server-rendered both on first load (page.tsx) and for "show more"
 * (actions.tsx streams these back), so the cards never ship as client code.
 */
export function PlanItems({
  plans,
  hosts,
  city,
  categories,
}: {
  plans: readonly DiscoverPlan[];
  hosts: ReadonlyMap<string, PublicProfile>;
  city: RefItem | null;
  categories: readonly RefItem[];
}) {
  const categoryName = new Map(categories.map((c) => [c.id, c.name] as const));
  return (
    <>
      {plans.map((plan) => (
        <li key={plan.id}>
          <PlanCard
            href={`/p/${plan.id}?src=discover`}
            linkAs={Link}
            headingLevel={2}
            title={plan.title}
            startsAt={plan.starts_at}
            // The page heading already names the city; fall back to it when the host left the area empty.
            area={plan.area_name ?? city?.name ?? ""}
            categoryLabel={categoryName.get(plan.category_id)}
            audience={toCardAudience(plan.audience)}
            filled={plan.spots_taken}
            capacity={plan.capacity}
            costPerPerson={plan.cost_per_person_pkr}
            hostFirstName={displayName(hosts.get(plan.host_id)) ?? undefined}
            status={plan.status === "full" ? "full" : "open"}
          />
        </li>
      ))}
    </>
  );
}
