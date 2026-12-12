// The Phase 1 event catalogue (docs/00-overview.md §13). `track` only accepts these names and these
// property shapes, and the runtime sanitiser only lets the listed property names through, so a
// call that slips past the types still cannot send anything else.
//
// Rules: names are `object_action`. Properties are PII-free: slugs, ids, counts, booleans and
// small enums. Never a phone number, name, email or free text. `distinct_id` is the Supabase user id.
//
// Adding an event: add it to `AnalyticsEvents` and to `ALLOWED_PROPERTIES` (the compiler checks the
// two agree), and to the §13 list in docs/00-overview.md.

/** Audience of a plan (docs/00-overview.md §3.4). `mixed` is behind a flag. */
export type Audience = "men_only" | "women_only" | "family" | "mixed";

/** Where a plan page view came from. */
export type PlanViewSource = "discover" | "share_link" | "my_plans" | "profile" | "direct";

/** How a plan was shared. */
export type ShareChannel = "whatsapp" | "copy_link" | "native_share" | "other";

/** Cost per person in PKR, bucketed so the exact price is never sent. Use `costBucket()`. */
export type CostBucket = "free" | "under_500" | "500_to_2000" | "over_2000";

export type AnalyticsEvents = {
  signup_started: undefined;
  otp_requested: undefined;
  otp_verified: undefined;
  onboarding_completed: { city: string; interests_count: number };
  plan_viewed: { plan_id: string; category: string; audience: Audience; source: PlanViewSource };
  plan_shared: { channel: ShareChannel };
  plan_created: undefined;
  plan_published: {
    category: string;
    capacity: number;
    cost_bucket: CostBucket;
    audience: Audience;
  };
  join_requested: undefined;
  join_approved: undefined;
  join_declined: undefined;
  membership_cancelled: { late: boolean };
};

export type EventName = keyof AnalyticsEvents;

/** Property type for an event: `undefined` for events that carry none. */
export type EventProps<E extends EventName> = AnalyticsEvents[E];

/** Property names of an event (none for events without properties). */
type PropKeys<E extends EventName> = EventProps<E> extends undefined ? never : keyof EventProps<E>;

/** Rest arguments of `track`: props are required exactly for the events that define them. */
export type TrackArgs<E extends EventName> =
  EventProps<E> extends undefined ? [props?: undefined] : [props: EventProps<E>];

/** Property names each event may carry. Anything else is dropped at runtime. */
export const ALLOWED_PROPERTIES = {
  signup_started: [],
  otp_requested: [],
  otp_verified: [],
  onboarding_completed: ["city", "interests_count"],
  plan_viewed: ["plan_id", "category", "audience", "source"],
  plan_shared: ["channel"],
  plan_created: [],
  plan_published: ["category", "capacity", "cost_bucket", "audience"],
  join_requested: [],
  join_approved: [],
  join_declined: [],
  membership_cancelled: ["late"],
} as const satisfies { [E in EventName]: readonly PropKeys<E>[] };

// Compile-time check that no property of an event is missing from its allow-list.
type MissingFromAllowList = {
  [E in EventName]: Exclude<PropKeys<E>, (typeof ALLOWED_PROPERTIES)[E][number]>;
}[EventName];
const _allowListIsComplete: [MissingFromAllowList] extends [never] ? true : never = true;
void _allowListIsComplete;

export const EVENT_NAMES = Object.keys(ALLOWED_PROPERTIES) as EventName[];

export function isEventName(value: string): value is EventName {
  return Object.hasOwn(ALLOWED_PROPERTIES, value);
}

/** Bucket for `plan_published.cost_bucket` from the per-person cost in PKR. */
export function costBucket(costPerPersonPkr: number): CostBucket {
  if (!(costPerPersonPkr > 0)) return "free";
  if (costPerPersonPkr < 500) return "under_500";
  if (costPerPersonPkr <= 2000) return "500_to_2000";
  return "over_2000";
}
