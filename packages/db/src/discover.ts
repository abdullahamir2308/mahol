import { isUuid, type MaholClient, type PlanStatus } from "./client";
import { afterCursorFilter, decodeCursor, encodeCursor, isTimestamp } from "./cursor";
import { toMaholDbError } from "./errors";

/** Columns a plan card needs. The exact meeting point is never here (it lives in plan_private). */
export const DISCOVER_COLUMNS =
  "id, host_id, category_id, city_id, title, starts_at, ends_at, is_multi_day, area_name, capacity, spots_taken, waitlist_count, cost_per_person_pkr, cost_note, audience, join_mode, skill_level, status, cover_path, cover_preset, cover_color" as const;

export const DISCOVER_DEFAULT_LIMIT = 20;
export const DISCOVER_MAX_LIMIT = 50;

export interface DiscoverParams {
  cityId: string;
  categoryId?: string | null;
  /** Inclusive lower bound on starts_at. Defaults to now. */
  from?: Date | string | null;
  /** Exclusive upper bound on starts_at. */
  to?: Date | string | null;
  /** Opaque cursor from a previous page's `nextCursor`. Invalid cursors restart from the top. */
  cursor?: string | null;
  limit?: number;
  /** Include plans that are full (waitlist still open). Default true. */
  includeFull?: boolean;
}

export interface DiscoverQuery {
  cityId: string;
  categoryId: string | null;
  fromIso: string;
  toIso: string | null;
  statuses: PlanStatus[];
  limit: number;
  after: ReturnType<typeof decodeCursor>;
}

function toIso(value: Date | string, field: string): string {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new RangeError(`discover: invalid ${field}`);
    return value.toISOString();
  }
  if (!isTimestamp(value)) throw new RangeError(`discover: invalid ${field}`);
  return value;
}

/** Validate and normalise discover parameters (pure; exported for tests and server code). */
export function buildDiscoverQuery(params: DiscoverParams, now: Date = new Date()): DiscoverQuery {
  if (!isUuid(params.cityId)) throw new RangeError("discover: cityId must be a uuid");
  if (params.categoryId != null && !isUuid(params.categoryId)) {
    throw new RangeError("discover: categoryId must be a uuid");
  }
  const fromIso = toIso(params.from ?? now, "from");
  const toIsoValue = params.to == null ? null : toIso(params.to, "to");
  if (toIsoValue !== null && Date.parse(toIsoValue) <= Date.parse(fromIso)) {
    throw new RangeError("discover: `to` must be after `from`");
  }
  const requested = params.limit ?? DISCOVER_DEFAULT_LIMIT;
  const limit = Math.min(
    Math.max(Math.trunc(Number.isFinite(requested) ? requested : DISCOVER_DEFAULT_LIMIT), 1),
    DISCOVER_MAX_LIMIT,
  );

  return {
    cityId: params.cityId,
    categoryId: params.categoryId ?? null,
    fromIso,
    toIso: toIsoValue,
    statuses: params.includeFull === false ? ["published"] : ["published", "full"],
    limit,
    after: decodeCursor(params.cursor),
  };
}

/**
 * Discover plans in a city, ordered by (starts_at, id), with keyset pagination.
 * Audience rules are enforced by RLS: rows the viewer may not see are never returned.
 */
export async function discoverPlans(
  client: MaholClient,
  params: DiscoverParams,
  now: Date = new Date(),
) {
  const q = buildDiscoverQuery(params, now);

  let query = client
    .from("plans")
    .select(DISCOVER_COLUMNS)
    .eq("city_id", q.cityId)
    .in("status", q.statuses)
    .gte("starts_at", q.fromIso);

  if (q.toIso) query = query.lt("starts_at", q.toIso);
  if (q.categoryId) query = query.eq("category_id", q.categoryId);
  if (q.after) query = query.or(afterCursorFilter(q.after));

  const { data, error } = await query
    .order("starts_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(q.limit + 1);

  if (error) throw toMaholDbError(error);

  const rows = data ?? [];
  const items = rows.slice(0, q.limit);
  const last = items.at(-1);
  const nextCursor =
    rows.length > q.limit && last ? encodeCursor({ startsAt: last.starts_at, id: last.id }) : null;

  return { items, nextCursor };
}

export type DiscoverPage = Awaited<ReturnType<typeof discoverPlans>>;
export type DiscoverPlan = DiscoverPage["items"][number];
