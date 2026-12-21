import { z } from "zod";
import { uuidSchema } from "./ids";
import type { MembershipStatus } from "./plans-membership";
import type { PlanLifecycleStatus } from "./plans";

/**
 * Plan chat rules (S10, docs/phases/phase-2.md W2.3). Pure, no I/O. The database is the authority
 * (RLS on `messages`, the 10 per minute limit and the keyword filter live in SQL, see
 * supabase/migrations/20261219100400_p2_chat.sql); these helpers keep the UI honest about the same
 * rules and turn raw errors into something a person can act on.
 */

/** `messages.body` check: 1..2000 characters after trimming. */
export const CHAT_BODY_MAX = 2000;
/** Messages per page, newest first from the server and shown oldest first. */
export const CHAT_PAGE_SIZE = 30;
/** Mirrors the database limit (`private.messages_before_insert`): 10 per user per minute. */
export const CHAT_RATE_LIMIT_PER_MINUTE = 10;
/** Chats stay readable and writable this long after a plan ends (`private.can_read_chat`). */
export const CHAT_RETENTION_DAYS = 14;
/** Resend queue size per plan and user. */
export const CHAT_QUEUE_MAX = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Characters as Postgres counts them (code points), not UTF-16 units: an emoji is one. */
export function chatLength(text: string): number {
  return [...text].length;
}

/** A message to send: trimmed, 1..2000 characters. */
export const chatBodySchema = z
  .string()
  .trim()
  .min(1, "empty")
  .refine((text) => chatLength(text) <= CHAT_BODY_MAX, "too_long");

/** Reasons offered for a message (a subset of the database's report reasons; `fake_profile` is for people). */
export const CHAT_REPORT_REASONS = [
  "harassment",
  "inappropriate",
  "spam",
  "dating_or_solicitation",
  "safety",
  "other",
] as const;
export type ChatReportReason = (typeof CHAT_REPORT_REASONS)[number];

export const CHAT_REPORT_DETAILS_MAX = 1000;

export const chatReportSchema = z.object({
  messageId: uuidSchema,
  reason: z.enum(CHAT_REPORT_REASONS),
  details: z
    .string()
    .trim()
    .refine((text) => chatLength(text) <= CHAT_REPORT_DETAILS_MAX, "too_long")
    .optional(),
});
export type ChatReportInput = z.infer<typeof chatReportSchema>;

// --- Messages ----------------------------------------------------------------------------------

export type ChatMessageKind = "user" | "system";

/** `messages.body` of a system message is its event key; the app renders the sentence. */
export const CHAT_SYSTEM_EVENTS = ["member_joined", "member_left", "plan_starting_soon"] as const;
export type ChatSystemEvent = (typeof CHAT_SYSTEM_EVENTS)[number];

export interface ChatMessage {
  id: string;
  planId: string;
  senderId: string | null;
  kind: ChatMessageKind;
  /** Text for user messages; the event key for system messages. */
  body: string;
  /** System messages: the event (`member_joined`, ...), else null. */
  event: string | null;
  /** System messages about a person: that person's id (`metadata.user_id`). */
  subjectId: string | null;
  /** Raw database timestamp (microsecond precision matters for the pagination cursor). */
  createdAt: string;
  hidden: boolean;
  /**
   * The sender deleted their account (W2.8): the body is a placeholder (`[deleted]`). Show a localised
   * "Message deleted" instead, never the body. Absent on messages this device is still sending.
   */
  anonymised?: boolean;
}

/** What Realtime and PostgREST give us for a `messages` row. Unknown columns are ignored. */
const rowSchema = z.object({
  id: uuidSchema,
  plan_id: uuidSchema,
  sender_id: uuidSchema.nullable().optional(),
  kind: z.enum(["user", "system"]),
  body: z.string(),
  metadata: z.unknown().optional(),
  hidden_at: z.string().nullable().optional(),
  created_at: z.string().min(1),
});

/** A row from the database as a ChatMessage, or null when it doesn't look like one. */
export function toChatMessage(row: unknown): ChatMessage | null {
  const parsed = rowSchema.safeParse(row);
  if (!parsed.success) return null;
  const r = parsed.data;
  const meta =
    r.metadata && typeof r.metadata === "object" && !Array.isArray(r.metadata)
      ? (r.metadata as Record<string, unknown>)
      : {};
  const subject = uuidSchema.safeParse(meta.user_id);
  return {
    id: r.id,
    planId: r.plan_id,
    senderId: r.sender_id ?? null,
    kind: r.kind,
    body: r.body,
    event: r.kind === "system" ? (typeof meta.event === "string" ? meta.event : r.body) : null,
    subjectId: subject.success ? subject.data : null,
    createdAt: r.created_at,
    hidden: Boolean(r.hidden_at),
    anonymised: r.kind === "user" && meta.anonymised === true,
  };
}

// --- Timestamps ---------------------------------------------------------------------------------

const TS_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)?$/;

interface Stamp {
  /** Whole seconds since the epoch. */
  seconds: number;
  /** Fraction digits padded to nine places, compared as text. */
  fraction: string;
}

/**
 * Parses a Postgres or JavaScript ISO timestamp without losing the microseconds that `Date` drops
 * (two messages can share a millisecond, and the pagination cursor must order them exactly).
 */
export function parseChatTimestamp(value: string): Stamp | null {
  const match = TS_RE.exec(value.trim());
  if (!match) {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : { seconds: Math.floor(ms / 1000), fraction: "000000000" };
  }
  const [, date, time, fraction = "", zone = "Z"] = match;
  let offset = zone;
  if (/^[+-]\d{2}$/.test(zone)) offset = `${zone}:00`;
  else if (/^[+-]\d{4}$/.test(zone)) offset = `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const ms = Date.parse(`${date}T${time}${offset}`);
  if (Number.isNaN(ms)) return null;
  return { seconds: Math.floor(ms / 1000), fraction: fraction.padEnd(9, "0").slice(0, 9) };
}

/** The instant of a database timestamp (millisecond precision), or null when it can't be read. */
export function chatDate(value: string): Date | null {
  const stamp = parseChatTimestamp(value);
  return stamp ? new Date(stamp.seconds * 1000 + Number(stamp.fraction.slice(0, 3))) : null;
}

/** Orders two database timestamps (negative: a is earlier). Unparseable values sort first. */
export function compareChatTimestamps(a: string, b: string): number {
  const x = parseChatTimestamp(a);
  const y = parseChatTimestamp(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  if (x.seconds !== y.seconds) return x.seconds - y.seconds;
  return x.fraction < y.fraction ? -1 : x.fraction > y.fraction ? 1 : 0;
}

/** Oldest first; the id breaks ties exactly as the keyset query does. */
export function compareChatMessages(
  a: Pick<ChatMessage, "createdAt" | "id">,
  b: Pick<ChatMessage, "createdAt" | "id">,
): number {
  return (
    compareChatTimestamps(a.createdAt, b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

// --- Access -------------------------------------------------------------------------------------

export type ChatBlockedReason = "not_joined" | "pending" | "waitlisted";

export type ChatAccess =
  /** Read and write. */
  | { kind: "open" }
  /** Readable, not writable (the plan was cancelled). */
  | { kind: "read_only"; reason: "cancelled" }
  /** More than 14 days after the plan ended: the database returns nothing. */
  | { kind: "closed"; closedAt: string }
  /** Not the host or an approved member. */
  | { kind: "blocked"; reason: ChatBlockedReason }
  /** Drafts have no chat. */
  | { kind: "unavailable" };

export interface ChatAccessInput {
  status: PlanLifecycleStatus;
  startsAt: string;
  endsAt: string | null;
  isHost: boolean;
  membership: MembershipStatus | null;
  now: Date | number;
}

/** When the chat closes: 14 days after the plan ends (its start when no end is set). */
export function chatClosesAt(plan: { startsAt: string; endsAt: string | null }): Date {
  return new Date(Date.parse(plan.endsAt ?? plan.startsAt) + CHAT_RETENTION_DAYS * DAY_MS);
}

/**
 * Mirrors `private.can_read_chat` and `can_post_chat`: the host and approved members, never on a
 * draft, until 14 days after the end; posting needs a published, full or completed plan.
 */
export function chatAccess(input: ChatAccessInput): ChatAccess {
  if (input.status === "draft") return { kind: "unavailable" };
  if (!input.isHost && input.membership !== "approved") {
    return {
      kind: "blocked",
      reason:
        input.membership === "requested"
          ? "pending"
          : input.membership === "waitlisted"
            ? "waitlisted"
            : "not_joined",
    };
  }
  const closesAt = chatClosesAt(input);
  const now = typeof input.now === "number" ? input.now : input.now.getTime();
  if (now > closesAt.getTime()) return { kind: "closed", closedAt: closesAt.toISOString() };
  if (input.status === "cancelled") return { kind: "read_only", reason: "cancelled" };
  return { kind: "open" };
}

// --- Send failures ------------------------------------------------------------------------------

export type ChatFailure =
  "rate_limited" | "forbidden" | "session" | "invalid" | "network" | "unknown";

/** The pieces of a supabase-js / PostgREST error the classifier looks at. */
export interface RawChatError {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  status?: number | null;
}

const NETWORK_RE =
  /failed to fetch|networkerror|network request failed|load failed|fetch failed|timeout|timed out|aborted|offline/i;

/**
 * Buckets a failed insert. `duplicate` means the message is already stored (a resend after a lost
 * answer): treat it as sent. `network` is worth retrying on its own; the rest need the person.
 */
export function classifyChatError(
  error: RawChatError | null | undefined,
): "duplicate" | ChatFailure {
  if (!error) return "unknown";
  const code = (error.code ?? "").toUpperCase();
  const message = error.message ?? "";
  // -1: no HTTP answer was reported at all; only an explicit 0 (fetch threw) means "no connection".
  const status = error.status ?? -1;

  if (code === "23505") return "duplicate";
  if (message === "rate_limited" || code === "PT429" || status === 429) return "rate_limited";
  if (status === 401 || /jwt|not_authenticated/i.test(message)) return "session";
  if (code === "42501" || status === 403 || /row-level security|permission denied/i.test(message)) {
    return "forbidden";
  }
  if (
    code === "23514" ||
    code === "22023" ||
    code === "22001" ||
    status === 400 ||
    status === 422
  ) {
    return "invalid";
  }
  if (status >= 500 || status === 0 || NETWORK_RE.test(message)) return "network";
  return "unknown";
}

/** Only a lost connection is retried without the person asking. */
export function retriesAutomatically(failure: ChatFailure): boolean {
  return failure === "network";
}

// --- Reconnect backoff --------------------------------------------------------------------------

export interface BackoffOptions {
  baseMs?: number;
  maxMs?: number;
  /** 0..1 share of the delay that is random ("equal jitter"); 0 gives the exact exponential delay. */
  jitter?: number;
  random?: () => number;
}

/** Delay before reconnect attempt `attempt` (0 is the first): 1 s, 2 s, 4 s ... capped at 30 s, with jitter. */
export function backoffDelay(attempt: number, options: BackoffOptions = {}): number {
  const { baseMs = 1000, maxMs = 30_000, jitter = 0.5, random = Math.random } = options;
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, Math.floor(attempt)));
  const spread = exp * Math.min(1, Math.max(0, jitter));
  return Math.round(exp - spread + random() * spread);
}
