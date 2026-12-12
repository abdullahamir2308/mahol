import { addDays, karachiDate } from "./date-range";

/** One day of the feed: plans starting on that Karachi calendar day, in feed order. */
export interface DayGroup<T> {
  /** "YYYY-MM-DD" (Karachi). */
  key: string;
  /** today / tomorrow / another day, for the header wording. */
  relative: "today" | "tomorrow" | "other";
  items: T[];
}

/**
 * Groups plans (already sorted by start time) by Karachi calendar day for the sticky day headers
 * ("Today · Saturday", "Tomorrow · Sunday", "Fri, 18 Dec"). Order is kept as given.
 */
export function groupByDay<T extends { starts_at: string }>(
  plans: readonly T[],
  now: Date,
): DayGroup<T>[] {
  const today = karachiDate(now);
  const tomorrow = addDays(today, 1);
  const groups: DayGroup<T>[] = [];
  for (const plan of plans) {
    const instant = new Date(plan.starts_at);
    const key = Number.isNaN(instant.getTime()) ? "unknown" : karachiDate(instant);
    let group = groups.at(-1);
    if (!group || group.key !== key) {
      group = {
        key,
        relative: key === today ? "today" : key === tomorrow ? "tomorrow" : "other",
        items: [],
      };
      groups.push(group);
    }
    group.items.push(plan);
  }
  return groups;
}

/** "Filling fast": open plans with one or two spots left, soonest first. */
export function fillingFast<T extends { capacity: number; spots_taken: number; status: string }>(
  plans: readonly T[],
  limit = 6,
): T[] {
  return plans
    .filter((p) => p.status === "published" && p.capacity - p.spots_taken > 0)
    .filter((p) => p.capacity - p.spots_taken <= 2)
    .slice(0, limit);
}
