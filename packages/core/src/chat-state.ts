import {
  compareChatMessages,
  parseChatTimestamp,
  type ChatFailure,
  type ChatMessage,
} from "./chat";

/**
 * The message list of one chat, as a reducer: realtime inserts, pages of history, optimistic sends
 * and moderation all merge into one ordered list, deduplicated by message id. Pure, no I/O.
 *
 * Why ids matter: the client picks the uuid of every message it sends (the database accepts it), so
 * the realtime echo, a resend after a lost answer and a refetch all land on the same row.
 */

export type ChatItemStatus = "sent" | "pending" | "failed";

export interface ChatItem extends ChatMessage {
  status: ChatItemStatus;
  /** Why a `failed` message failed (also kept on `pending` ones that are waiting for a connection). */
  failure: ChatFailure | null;
  /** `createdAt` is this device's clock: the server hasn't shown us the row yet. */
  local: boolean;
}

export interface ChatState {
  /** Sent messages oldest first, then pending and failed ones (the person's own, still in flight). */
  items: ChatItem[];
  /** There may be older messages on the server. */
  hasMore: boolean;
}

export type ChatAction =
  /** Realtime inserts and updates, or any rows the server just showed us. */
  | { type: "received"; messages: readonly ChatMessage[] }
  /** An older page (scrolling up). */
  | { type: "older"; messages: readonly ChatMessage[]; hasMore: boolean }
  /**
   * The newest page, fetched again after a reconnect or on a timer. Adds what was missed and drops
   * what the server no longer shows us in that range (hidden by a moderator, a blocked sender).
   * `complete`: the page held fewer rows than asked for, so it is the whole chat.
   * `known`: ids of the server rows held when the fetch STARTED. One of those missing from the page
   * is gone wherever it sorts, which is how the newest message disappears when it is hidden. A row
   * not in `known` may have arrived while the fetch was in flight, so only its position can speak.
   */
  | {
      type: "reconcile";
      messages: readonly ChatMessage[];
      complete: boolean;
      known?: ReadonlySet<string>;
    }
  | { type: "queue"; message: ChatMessage }
  | { type: "sent"; id: string }
  | { type: "failed"; id: string; failure: ChatFailure }
  | { type: "retry"; id: string }
  /** Gone for good: discarded by the sender, or hidden by a moderator. */
  | { type: "remove"; id: string };

const fromServer = (message: ChatMessage): ChatItem => ({
  ...message,
  status: "sent",
  failure: null,
  local: false,
});

const rank = (item: ChatItem): number => (item.status === "sent" ? 0 : 1);

function sorted(items: ChatItem[]): ChatItem[] {
  return [...items].sort((a, b) => rank(a) - rank(b) || compareChatMessages(a, b));
}

export function initialChatState(messages: readonly ChatMessage[], hasMore: boolean): ChatState {
  return {
    items: sorted(messages.filter((m) => !m.hidden).map(fromServer)),
    hasMore,
  };
}

function upsert(items: ChatItem[], messages: readonly ChatMessage[]): ChatItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  for (const message of messages) {
    if (message.hidden) byId.delete(message.id);
    else byId.set(message.id, fromServer(message));
  }
  return sorted([...byId.values()]);
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case "received":
      return { ...state, items: upsert(state.items, action.messages) };

    case "older": {
      const known = new Set(state.items.map((item) => item.id));
      const fresh = action.messages.filter((m) => !m.hidden && !known.has(m.id));
      return { items: upsert(state.items, fresh), hasMore: action.hasMore };
    }

    case "reconcile": {
      const fresh = action.messages.filter((m) => !m.hidden);
      const ordered = [...fresh].sort(compareChatMessages);
      const oldest = ordered[0] ?? null;
      const newest = ordered[ordered.length - 1] ?? null;
      const freshIds = new Set(fresh.map((m) => m.id));
      const fromServerRow = (item: ChatItem): boolean => item.status === "sent" && !item.local;

      // A full newest page that shares nothing with what we hold may hide a gap (a long outage):
      // start over from that page and let the person scroll up through the rest.
      const overlaps = state.items.some((item) => freshIds.has(item.id));
      const gap =
        !action.complete &&
        oldest !== null &&
        !overlaps &&
        state.items.some((item) => fromServerRow(item) && compareChatMessages(item, oldest) < 0);
      const base = gap ? state.items.filter((item) => !fromServerRow(item)) : state.items;

      // The page speaks only for the range it spans: rows after its newest message may have arrived
      // since it was fetched, and rows before its oldest are not in it unless it is the whole chat.
      const covered = (item: ChatItem): boolean =>
        oldest !== null &&
        newest !== null &&
        (compareChatMessages(item, newest) <= 0 || (action.known?.has(item.id) ?? false)) &&
        (action.complete || compareChatMessages(item, oldest) >= 0);
      const kept = base.filter(
        (item) => !fromServerRow(item) || freshIds.has(item.id) || !covered(item),
      );
      const olderKept =
        oldest !== null &&
        kept.some((item) => fromServerRow(item) && compareChatMessages(item, oldest) < 0);
      return {
        items: upsert(kept, fresh),
        hasMore: action.complete ? false : gap || state.hasMore || !olderKept,
      };
    }

    case "queue": {
      if (state.items.some((item) => item.id === action.message.id)) return state;
      const item: ChatItem = { ...action.message, status: "pending", failure: null, local: true };
      return { ...state, items: sorted([...state.items, item]) };
    }

    case "sent":
      return patch(state, action.id, (item) => ({ ...item, status: "sent", failure: null }));

    case "failed":
      return patch(state, action.id, (item) =>
        item.status === "sent" ? item : { ...item, status: "failed", failure: action.failure },
      );

    case "retry":
      return patch(state, action.id, (item) =>
        item.status === "failed" ? { ...item, status: "pending", failure: null } : item,
      );

    case "remove":
      return { ...state, items: state.items.filter((item) => item.id !== action.id) };
  }
}

function patch(state: ChatState, id: string, change: (item: ChatItem) => ChatItem): ChatState {
  let changed = false;
  const items = state.items.map((item) => {
    if (item.id !== id) return item;
    const next = change(item);
    if (next !== item) changed = true;
    return next;
  });
  return changed ? { ...state, items: sorted(items) } : state;
}

/** Where the next page of history starts: the oldest message the server has shown us. */
export function chatCursor(state: ChatState): { createdAt: string; id: string } | null {
  const oldest = state.items.find((item) => item.status === "sent" && !item.local);
  return oldest ? { createdAt: oldest.createdAt, id: oldest.id } : null;
}

// --- Rows for display ---------------------------------------------------------------------------

export interface ChatRow {
  item: ChatItem;
  /** A day divider goes above this row. */
  showDay: boolean;
  /** `YYYY-MM-DD` in the display time zone. */
  dayKey: string;
  /** The sender's name goes above this bubble (first of a run by the same person). */
  showSender: boolean;
  /** Last of its run: the time goes under this bubble. */
  showTime: boolean;
}

/** Messages by the same person closer together than this share one name label. */
export const CHAT_RUN_MS = 5 * 60 * 1000;

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

/** The calendar day of an instant in a time zone, as `YYYY-MM-DD`. */
export function chatDayKey(timestamp: string, timeZone: string): string {
  let formatter = dayFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dayFormatters.set(timeZone, formatter);
  }
  const stamp = parseChatTimestamp(timestamp);
  return stamp ? formatter.format(new Date(stamp.seconds * 1000)) : "";
}

function gapMs(a: string, b: string): number {
  const x = parseChatTimestamp(a);
  const y = parseChatTimestamp(b);
  return x && y ? Math.abs(y.seconds - x.seconds) * 1000 : Number.POSITIVE_INFINITY;
}

/** Day dividers, sender labels and times for a list of items (oldest first). */
export function buildChatRows(items: readonly ChatItem[], timeZone: string): ChatRow[] {
  const days = items.map((item) => chatDayKey(item.createdAt, timeZone));
  // Same person, same day, a few minutes apart: one run, one name label, one time.
  const sameRun = (a: number, b: number): boolean => {
    const first = items[a];
    const second = items[b];
    return (
      first !== undefined &&
      second !== undefined &&
      first.kind === "user" &&
      second.kind === "user" &&
      first.senderId === second.senderId &&
      days[a] === days[b] &&
      gapMs(first.createdAt, second.createdAt) < CHAT_RUN_MS
    );
  };
  return items.map((item, index) => ({
    item,
    dayKey: days[index] ?? "",
    showDay: index === 0 || days[index - 1] !== days[index],
    showSender: item.kind === "user" && !sameRun(index - 1, index),
    showTime: !sameRun(index, index + 1),
  }));
}
