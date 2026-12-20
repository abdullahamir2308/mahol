import { z } from "zod";
import { CHAT_QUEUE_MAX, chatBodySchema, type ChatFailure } from "./chat";
import { uuidSchema } from "./ids";

/**
 * The resend queue of one chat (flaky 3G, docs/phases/phase-2.md W2.3): messages the person wrote
 * that the server has not confirmed yet. It lives in `sessionStorage` per plan and user, so a
 * reload or a dropped tab doesn't lose them, and every entry keeps its client-chosen message id so
 * sending twice can't post twice. Pure functions over an injected store; no I/O of their own.
 */

/** The slice of `Storage` the queue needs (so tests and non-browser code can pass a Map). */
export interface ChatQueueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface QueuedChatMessage {
  /** The message id, chosen by the client. */
  id: string;
  body: string;
  /** When the person pressed send (ISO, device clock). */
  createdAt: string;
  /** Delivery attempts so far. */
  attempts: number;
  /** Set when the last attempt failed in a way that needs the person (not a plain lost connection). */
  failure: ChatFailure | null;
}

const failureSchema = z.enum([
  "rate_limited",
  "forbidden",
  "session",
  "invalid",
  "network",
  "unknown",
]);

const entrySchema = z.object({
  id: uuidSchema,
  body: chatBodySchema,
  createdAt: z.string().min(1),
  attempts: z.number().int().min(0).max(1000),
  failure: failureSchema.nullable(),
});

const VERSION = 1;
/** Entries older than this are dropped on load: a message nobody sent for half a day is stale. */
export const CHAT_QUEUE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export function chatQueueKey(planId: string, userId: string): string {
  return `mahol:chat-queue:v${VERSION}:${planId}:${userId}`;
}

/** Reads the queue; anything corrupt, foreign or stale is ignored (never throws). */
export function readChatQueue(
  store: ChatQueueStore | null | undefined,
  key: string,
  now: Date | number = Date.now(),
): QueuedChatMessage[] {
  if (!store) return [];
  let raw: string | null;
  try {
    raw = store.getItem(key);
  } catch {
    return [];
  }
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const nowMs = typeof now === "number" ? now : now.getTime();
  const seen = new Set<string>();
  const out: QueuedChatMessage[] = [];
  for (const candidate of parsed) {
    const entry = entrySchema.safeParse(candidate);
    if (!entry.success || seen.has(entry.data.id)) continue;
    const age = nowMs - Date.parse(entry.data.createdAt);
    if (Number.isFinite(age) && age > CHAT_QUEUE_MAX_AGE_MS) continue;
    seen.add(entry.data.id);
    out.push(entry.data);
  }
  return out.slice(-CHAT_QUEUE_MAX);
}

/** Saves the queue; an empty queue removes the key. Storage that is full or blocked is ignored. */
export function writeChatQueue(
  store: ChatQueueStore | null | undefined,
  key: string,
  queue: readonly QueuedChatMessage[],
): void {
  if (!store) return;
  try {
    if (queue.length === 0) store.removeItem(key);
    else store.setItem(key, JSON.stringify(queue));
  } catch {
    // Private mode or a full quota: the queue still works in memory for this page.
  }
}

/** True when another message can be queued. */
export function canQueue(queue: readonly QueuedChatMessage[]): boolean {
  return queue.length < CHAT_QUEUE_MAX;
}

/** Appends a message; an id that is already queued is left alone (the same send, twice). */
export function enqueueChat(
  queue: readonly QueuedChatMessage[],
  message: Pick<QueuedChatMessage, "id" | "body" | "createdAt">,
): QueuedChatMessage[] {
  if (queue.some((entry) => entry.id === message.id)) return [...queue];
  return [...queue, { ...message, attempts: 0, failure: null }];
}

export function dequeueChat(queue: readonly QueuedChatMessage[], id: string): QueuedChatMessage[] {
  return queue.filter((entry) => entry.id !== id);
}

/** Records an attempt. `failure` null means "still waiting, try again" (a lost connection). */
export function markChatAttempt(
  queue: readonly QueuedChatMessage[],
  id: string,
  failure: ChatFailure | null,
): QueuedChatMessage[] {
  return queue.map((entry) =>
    entry.id === id
      ? { ...entry, attempts: entry.attempts + 1, failure: failure === "network" ? null : failure }
      : entry,
  );
}

/** Puts a failed entry back in line ("Retry"). */
export function requeueChat(queue: readonly QueuedChatMessage[], id: string): QueuedChatMessage[] {
  return queue.map((entry) => (entry.id === id ? { ...entry, failure: null } : entry));
}

/** The next entry to send: the oldest one that is not parked on a failure. */
export function nextChatToSend(queue: readonly QueuedChatMessage[]): QueuedChatMessage | null {
  return queue.find((entry) => entry.failure === null) ?? null;
}

/** Drops entries the server already has (the answer was lost, the message was not). */
export function dropDelivered(
  queue: readonly QueuedChatMessage[],
  deliveredIds: ReadonlySet<string>,
): QueuedChatMessage[] {
  return queue.filter((entry) => !deliveredIds.has(entry.id));
}
