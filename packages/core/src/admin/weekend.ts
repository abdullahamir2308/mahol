import { karachiDay } from "../plans";

/**
 * "Seed weekend" checklist (docs/phases/phase-2.md W2.6): for each city x category, how many live
 * plans start on the coming weekend against the target of 15 to 20. Pure; the counts come from
 * `admin_weekend_plan_counts` (every audience, so women_only and men_only plans are counted too).
 */

export const WEEKEND_TARGET_MIN = 15;
export const WEEKEND_TARGET_MAX = 20;

/** Pakistan has no daylight saving: Karachi is UTC+5 all year (design.md §2.6). */
const KARACHI_OFFSET = "+05:00";
const DAY_MS = 86_400_000;

export interface WeekendWindow {
  /** Saturday 00:00 Karachi, inclusive. */
  from: Date;
  /** Monday 00:00 Karachi, exclusive. */
  to: Date;
  /** "YYYY-MM-DD" of the Saturday and the Sunday, for display. */
  saturday: string;
  sunday: string;
}

function addDays(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * The coming weekend in Karachi (Saturday and Sunday). On a Saturday or Sunday it is the weekend that
 * is under way, so a plan starting later today still counts; from Monday it is the next one.
 */
export function weekendWindow(now: Date | number): WeekendWindow {
  const today = karachiDay(now);
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sunday .. 6 Saturday
  const saturday = weekday === 0 ? addDays(today, -1) : addDays(today, 6 - weekday);
  const from = new Date(`${saturday}T00:00:00${KARACHI_OFFSET}`);
  return {
    from,
    to: new Date(from.getTime() + 2 * DAY_MS),
    saturday,
    sunday: addDays(saturday, 1),
  };
}

export type WeekendCellStatus = "empty" | "needs_plans" | "on_target" | "over_target";

export function weekendCellStatus(count: number): WeekendCellStatus {
  if (count <= 0) return "empty";
  if (count < WEEKEND_TARGET_MIN) return "needs_plans";
  if (count <= WEEKEND_TARGET_MAX) return "on_target";
  return "over_target";
}

/** Plans still to add to reach the lower end of the target (0 once reached). */
export function plansToSeed(count: number): number {
  return Math.max(0, WEEKEND_TARGET_MIN - Math.max(0, count));
}

export interface WeekendCountRow {
  city_id: string;
  category_id: string;
  plans: number;
}

export interface ChecklistCity {
  id: string;
  label: string;
  slug: string;
}
export interface ChecklistCategory {
  id: string;
  label: string;
  slug: string;
}

export interface ChecklistCell {
  categoryId: string;
  count: number;
  status: WeekendCellStatus;
  toSeed: number;
}

export interface ChecklistRow {
  city: ChecklistCity;
  cells: ChecklistCell[];
  total: number;
  /** Cells that reached the target (15 or more). */
  cellsOnTarget: number;
}

/** One row per city with a cell per category, in the order given. */
export function buildChecklist(
  cities: readonly ChecklistCity[],
  categories: readonly ChecklistCategory[],
  counts: readonly WeekendCountRow[],
): ChecklistRow[] {
  const byKey = new Map<string, number>();
  for (const row of counts) {
    const key = `${row.city_id}|${row.category_id}`;
    byKey.set(key, (byKey.get(key) ?? 0) + row.plans);
  }
  return cities.map((city) => {
    const cells = categories.map((category): ChecklistCell => {
      const count = byKey.get(`${city.id}|${category.id}`) ?? 0;
      return {
        categoryId: category.id,
        count,
        status: weekendCellStatus(count),
        toSeed: plansToSeed(count),
      };
    });
    return {
      city,
      cells,
      total: cells.reduce((sum, cell) => sum + cell.count, 0),
      cellsOnTarget: cells.filter((cell) => cell.count >= WEEKEND_TARGET_MIN).length,
    };
  });
}
