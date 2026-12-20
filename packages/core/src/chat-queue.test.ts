import { describe, expect, it } from "vitest";
import { CHAT_QUEUE_MAX } from "./chat";
import {
  CHAT_QUEUE_MAX_AGE_MS,
  canQueue,
  chatQueueKey,
  dequeueChat,
  dropDelivered,
  enqueueChat,
  markChatAttempt,
  nextChatToSend,
  readChatQueue,
  requeueChat,
  writeChatQueue,
  type ChatQueueStore,
  type QueuedChatMessage,
} from "./chat-queue";

const PLAN = "11111111-1111-4111-8111-111111111111";
const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOW = Date.parse("2026-12-20T10:00:00Z");

function memoryStore(
  initial: Record<string, string> = {},
): ChatQueueStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const entry = (n: number, over: Partial<QueuedChatMessage> = {}): QueuedChatMessage => ({
  id: id(n),
  body: `message ${n}`,
  createdAt: new Date(NOW - 60_000).toISOString(),
  attempts: 0,
  failure: null,
  ...over,
});

describe("chatQueueKey", () => {
  it("is per plan and per user, so another account on a shared phone never flushes it", () => {
    expect(chatQueueKey(PLAN, USER)).toBe(`mahol:chat-queue:v1:${PLAN}:${USER}`);
    expect(chatQueueKey(PLAN, USER)).not.toBe(chatQueueKey(PLAN, id(2)));
    expect(chatQueueKey(PLAN, USER)).not.toBe(chatQueueKey(id(3), USER));
  });
});

describe("persistence", () => {
  const key = chatQueueKey(PLAN, USER);

  it("round-trips a queue through the store", () => {
    const store = memoryStore();
    writeChatQueue(store, key, [entry(1), entry(2, { attempts: 3, failure: "rate_limited" })]);
    expect(readChatQueue(store, key, NOW)).toEqual([
      entry(1),
      entry(2, { attempts: 3, failure: "rate_limited" }),
    ]);
  });

  it("removes the key when the queue empties", () => {
    const store = memoryStore();
    writeChatQueue(store, key, [entry(1)]);
    writeChatQueue(store, key, []);
    expect(store.data.has(key)).toBe(false);
  });

  it("reads nothing from a missing store, a missing key, bad JSON or the wrong shape", () => {
    expect(readChatQueue(null, key, NOW)).toEqual([]);
    expect(readChatQueue(undefined, key, NOW)).toEqual([]);
    expect(readChatQueue(memoryStore(), key, NOW)).toEqual([]);
    expect(readChatQueue(memoryStore({ [key]: "{not json" }), key, NOW)).toEqual([]);
    expect(readChatQueue(memoryStore({ [key]: '{"a":1}' }), key, NOW)).toEqual([]);
  });

  it("skips corrupt, empty-bodied, duplicate and stale entries", () => {
    const stale = entry(5, { createdAt: new Date(NOW - CHAT_QUEUE_MAX_AGE_MS - 1).toISOString() });
    const raw = JSON.stringify([
      entry(1),
      {
        id: "not-a-uuid",
        body: "x",
        createdAt: "2026-12-20T09:59:00Z",
        attempts: 0,
        failure: null,
      },
      entry(2, { body: "   " }),
      entry(1, { body: "same id again" }),
      stale,
      entry(3, { attempts: -1 }),
      "junk",
      entry(4),
    ]);
    expect(readChatQueue(memoryStore({ [key]: raw }), key, NOW).map((e) => e.id)).toEqual([
      id(1),
      id(4),
    ]);
  });

  it("keeps only the newest entries when the stored queue is too long", () => {
    const many = Array.from({ length: CHAT_QUEUE_MAX + 5 }, (_, i) => entry(i + 1));
    const read = readChatQueue(memoryStore({ [key]: JSON.stringify(many) }), key, NOW);
    expect(read).toHaveLength(CHAT_QUEUE_MAX);
    expect(read[0]!.id).toBe(id(6));
  });

  it("never throws when the store does (private mode, quota)", () => {
    const hostile: ChatQueueStore = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readChatQueue(hostile, key, NOW)).toEqual([]);
    expect(() => writeChatQueue(hostile, key, [entry(1)])).not.toThrow();
    expect(() => writeChatQueue(hostile, key, [])).not.toThrow();
    expect(() => writeChatQueue(null, key, [entry(1)])).not.toThrow();
  });
});

describe("queue operations", () => {
  it("enqueues in order and dedupes by client id", () => {
    let q = enqueueChat([], entry(1));
    q = enqueueChat(q, entry(2));
    q = enqueueChat(q, { ...entry(1), body: "retyped" });
    expect(q.map((e) => [e.id, e.body])).toEqual([
      [id(1), "message 1"],
      [id(2), "message 2"],
    ]);
    expect(q[0]).toMatchObject({ attempts: 0, failure: null });
  });

  it("stops accepting messages at the cap", () => {
    let q: QueuedChatMessage[] = [];
    for (let i = 1; i <= CHAT_QUEUE_MAX; i++) q = enqueueChat(q, entry(i));
    expect(canQueue(q)).toBe(false);
    expect(canQueue(q.slice(1))).toBe(true);
  });

  it("dequeues by id", () => {
    expect(dequeueChat([entry(1), entry(2)], id(1)).map((e) => e.id)).toEqual([id(2)]);
    expect(dequeueChat([entry(1)], id(9))).toHaveLength(1);
  });

  it("counts attempts; a lost connection leaves the entry waiting, any other failure parks it", () => {
    let q = [entry(1), entry(2)];
    q = markChatAttempt(q, id(1), "network");
    expect(q[0]).toMatchObject({ attempts: 1, failure: null });
    q = markChatAttempt(q, id(1), "rate_limited");
    expect(q[0]).toMatchObject({ attempts: 2, failure: "rate_limited" });
    expect(q[1]).toMatchObject({ attempts: 0, failure: null });
  });

  it("sends the oldest unparked entry first and skips parked ones", () => {
    expect(nextChatToSend([])).toBeNull();
    const q = [entry(1, { failure: "forbidden" }), entry(2), entry(3)];
    expect(nextChatToSend(q)?.id).toBe(id(2));
    expect(nextChatToSend([entry(1, { failure: "invalid" })])).toBeNull();
  });

  it("puts a parked entry back in line on retry", () => {
    const q = requeueChat([entry(1, { failure: "rate_limited", attempts: 2 })], id(1));
    expect(q[0]).toMatchObject({ failure: null, attempts: 2 });
    expect(nextChatToSend(q)?.id).toBe(id(1));
  });

  it("drops what the server already has (reload after a lost answer)", () => {
    const q = dropDelivered([entry(1), entry(2), entry(3)], new Set([id(1), id(3)]));
    expect(q.map((e) => e.id)).toEqual([id(2)]);
  });
});
