import { chatQueueKey, type ChatMessage, type ChatQueueStore } from "@mahol/core";
import type { MaholClient } from "@mahol/db";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatPage, ReportResult, SendResult } from "./api";
import type { RealtimeHandlers, RealtimeStatus } from "./realtime";
import {
  ChatRoomController,
  RECONCILE_EVERY_MS,
  type ChatRoomDeps,
  type ChatRoomOptions,
} from "./room-controller";

const PLAN = "11111111-1111-4111-8111-111111111111";
const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SARA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const T0 = Date.parse("2026-12-20T10:00:00Z");

function msg(n: number, over: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: id(n),
    planId: PLAN,
    senderId: SARA,
    kind: "user",
    body: `m${n}`,
    event: null,
    subjectId: null,
    createdAt: new Date(T0 + n * 60_000).toISOString(),
    hidden: false,
    ...over,
  };
}

/** The database's row for a message, as Realtime delivers it. */
function row(m: ChatMessage, hidden = false) {
  return {
    id: m.id,
    plan_id: m.planId,
    sender_id: m.senderId,
    kind: m.kind,
    body: m.body,
    metadata: {},
    hidden_at: hidden ? "2026-12-20T12:00:00Z" : null,
    created_at: m.createdAt,
  };
}

interface Sub {
  seq: number;
  handlers: RealtimeHandlers;
  closed: boolean;
}

function memoryStore(): ChatQueueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

function harness(options: Partial<ChatRoomOptions> = {}) {
  const subs: Sub[] = [];
  const store = memoryStore();
  const sends: Array<{ id: string; body: string }> = [];
  const sendResults: SendResult[] = [];
  let page: ChatPage = { messages: [], hasMore: false };
  const fetches: Array<{ before: unknown }> = [];
  let nextId = 100;
  let fetchFails = false;
  const names = new Map<string, string>();
  const reports: unknown[] = [];

  const deps: ChatRoomDeps = {
    getClient: async () => ({}) as MaholClient,
    subscribe: (_client, _plan, seq, handlers) => {
      const sub: Sub = { seq, handlers, closed: false };
      subs.push(sub);
      return {
        close() {
          sub.closed = true;
        },
      };
    },
    fetchPage: async (_client, _plan, opts) => {
      fetches.push({ before: opts?.before ?? null });
      if (fetchFails) throw new Error("offline");
      return page;
    },
    send: async (_client, message) => {
      sends.push({ id: message.id, body: message.body });
      return sendResults.shift() ?? { ok: true };
    },
    fetchNames: async (_client, ids) =>
      new Map(ids.flatMap((i) => (names.has(i) ? [[i, names.get(i)!]] : []))),
    report: async (_client, input): Promise<ReportResult> => {
      reports.push(input);
      return { ok: true };
    },
    hide: async () => true,
    storage: store,
    now: () => Date.now(),
    newId: () => id(nextId++),
    random: () => 0, // backoff = half the exponential delay: 500 ms, 1 s, 2 s ...
  };
  const controller = new ChatRoomController(
    {
      planId: PLAN,
      viewerId: ME,
      messages: [msg(1), msg(2)],
      hasMore: false,
      names: { [SARA]: "Sara K." },
      canPost: true,
      ...options,
    },
    deps,
  );
  return {
    controller,
    deps,
    subs,
    store,
    sends,
    sendResults,
    fetches,
    names,
    reports,
    setPage: (p: ChatPage) => (page = p),
    failFetches: (value: boolean) => (fetchFails = value),
    status: (status: RealtimeStatus, sub: Sub | undefined = subs.at(-1)) =>
      sub?.handlers.onStatus(status),
    key: chatQueueKey(PLAN, ME),
  };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe("ChatRoomController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 3_600_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("initial state", () => {
    it("starts from the page the server rendered, oldest first", () => {
      const { controller } = harness();
      const snap = controller.getSnapshot();
      expect(snap.items.map((i) => i.id)).toEqual([id(1), id(2)]);
      expect(snap.connection).toBe("connecting");
      expect(snap.waiting).toBe(0);
      expect(snap.names).toEqual({ [SARA]: "Sara K." });
    });

    it("notifies subscribers on every change", () => {
      const { controller } = harness();
      const listener = vi.fn();
      const off = controller.subscribe(listener);
      controller.setOnline(false);
      expect(listener).toHaveBeenCalledTimes(1);
      off();
      controller.setOnline(true);
      expect(listener).toHaveBeenCalledTimes(1);
    });
  });

  describe("sending", () => {
    it("shows the message at once, sends it with its own id, and marks it sent", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      const outcome = h.controller.send("  hello  ");
      expect(outcome).toEqual({ ok: true, id: id(100) });
      // Optimistic: on screen before the network answers.
      expect(h.controller.getSnapshot().items.at(-1)).toMatchObject({
        id: id(100),
        body: "hello",
        status: "pending",
        senderId: ME,
      });
      expect(JSON.parse(h.store.data.get(h.key)!)).toHaveLength(1);
      await settle();
      expect(h.sends).toEqual([{ id: id(100), body: "hello" }]);
      expect(h.controller.getSnapshot().items.at(-1)).toMatchObject({ status: "sent" });
      expect(h.store.data.has(h.key)).toBe(false);
    });

    it("rejects empty, oversized and read-only sends without touching the network", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      expect(h.controller.send("   ")).toEqual({ ok: false, reason: "empty" });
      expect(h.controller.send("x".repeat(2001))).toEqual({ ok: false, reason: "too_long" });
      const ro = harness({ canPost: false });
      ro.controller.start();
      expect(ro.controller.send("hi")).toEqual({ ok: false, reason: "read_only" });
      await settle();
      expect(h.sends).toEqual([]);
      expect(ro.sends).toEqual([]);
    });

    it("stops taking messages when the queue is full", async () => {
      const h = harness();
      h.controller.start();
      h.sendResults.push(
        ...Array.from({ length: 40 }, () => ({ ok: false as const, failure: "network" as const })),
      );
      await settle();
      let last: ReturnType<typeof h.controller.send> | undefined;
      for (let i = 0; i < 31; i++) last = h.controller.send(`m ${i}`);
      expect(last).toEqual({ ok: false, reason: "queue_full" });
    });

    it("sends several messages in the order they were written, one at a time", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.controller.send("one");
      h.controller.send("two");
      h.controller.send("three");
      await settle();
      expect(h.sends.map((s) => s.body)).toEqual(["one", "two", "three"]);
    });
  });

  describe("a flaky connection", () => {
    it("keeps the message pending, retries with backoff and reuses the same id (no duplicates)", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.sendResults.push({ ok: false, failure: "network" }, { ok: false, failure: "network" });
      h.controller.send("hello");
      await settle();
      expect(h.sends).toHaveLength(1);
      expect(h.controller.getSnapshot().items.at(-1)).toMatchObject({
        status: "pending",
        failure: null,
      });
      expect(h.controller.getSnapshot().waiting).toBe(1);

      await vi.advanceTimersByTimeAsync(500); // first backoff
      expect(h.sends).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(999); // second backoff is longer
      expect(h.sends).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(h.sends).toHaveLength(3);
      expect(new Set(h.sends.map((s) => s.id))).toEqual(new Set([id(100)]));
      expect(h.controller.getSnapshot().items.at(-1)).toMatchObject({ status: "sent" });
      expect(h.controller.getSnapshot().waiting).toBe(0);
    });

    it("waits while the browser is offline and sends as soon as it is back", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.controller.setOnline(false);
      expect(h.controller.getSnapshot().connection).toBe("offline");
      h.controller.send("while offline");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(h.sends).toEqual([]);
      expect(h.controller.getSnapshot()).toMatchObject({ waiting: 1 });

      h.controller.setOnline(true);
      await settle();
      expect(h.sends).toEqual([{ id: id(100), body: "while offline" }]);
      expect(h.controller.getSnapshot().waiting).toBe(0);
    });

    it("restores unsent messages after a reload and sends them; drops ones the server already has", async () => {
      const first = harness();
      // A reload: the old page left two messages in sessionStorage, one of which did arrive.
      first.store.data.set(
        first.key,
        JSON.stringify([
          {
            id: id(50),
            body: "never arrived",
            createdAt: new Date(T0 + 3_000_000).toISOString(),
            attempts: 2,
            failure: null,
          },
          {
            id: id(2),
            body: "m2",
            createdAt: new Date(T0 + 120_000).toISOString(),
            attempts: 1,
            failure: null,
          },
        ]),
      );
      first.controller.start();
      expect(first.controller.getSnapshot().items.map((i) => [i.id, i.status])).toEqual([
        [id(1), "sent"],
        [id(2), "sent"],
        [id(50), "pending"],
      ]);
      await settle();
      expect(first.sends).toEqual([{ id: id(50), body: "never arrived" }]);
    });

    it("restores a message that had failed as failed, without resending it", async () => {
      const h = harness();
      h.store.data.set(
        h.key,
        JSON.stringify([
          {
            id: id(51),
            body: "too fast",
            createdAt: new Date(T0 + 3_000_000).toISOString(),
            attempts: 1,
            failure: "rate_limited",
          },
        ]),
      );
      h.controller.start();
      await settle();
      expect(h.controller.getSnapshot().items.at(-1)).toMatchObject({
        id: id(51),
        status: "failed",
        failure: "rate_limited",
      });
      expect(h.sends).toEqual([]);
    });

    it("does not drop what is on screen when started twice (Strict Mode)", async () => {
      const h = harness();
      h.store.data.set(
        h.key,
        JSON.stringify([
          {
            id: id(52),
            body: "x",
            createdAt: new Date(T0 + 3_000_000).toISOString(),
            attempts: 0,
            failure: null,
          },
        ]),
      );
      h.sendResults.push({ ok: false, failure: "network" });
      h.controller.start();
      h.controller.stop();
      h.controller.start();
      await settle();
      expect(h.controller.getSnapshot().items.at(-1)).toMatchObject({
        id: id(52),
        status: "pending",
      });
    });
  });

  describe("failures that need the person", () => {
    it("parks everything behind a rate limit with the reason, and Retry sends again", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.sendResults.push({ ok: false, failure: "rate_limited" });
      h.controller.send("a");
      h.controller.send("b");
      await settle();
      const items = h.controller.getSnapshot().items.filter((i) => i.senderId === ME);
      expect(items.map((i) => [i.body, i.status, i.failure])).toEqual([
        ["a", "failed", "rate_limited"],
        ["b", "failed", "rate_limited"],
      ]);
      expect(h.sends).toHaveLength(1); // b was never tried: it would fail the same way
      // Nothing resends by itself.
      await vi.advanceTimersByTimeAsync(120_000);
      expect(h.sends).toHaveLength(1);

      h.controller.retry(id(100));
      await settle();
      expect(h.sends.map((s) => s.id)).toEqual([id(100), id(100)]);
      expect(h.controller.getSnapshot().items.find((i) => i.id === id(100))).toMatchObject({
        status: "sent",
      });
      expect(h.controller.getSnapshot().items.find((i) => i.id === id(101))).toMatchObject({
        status: "failed",
      });
    });

    it("parks a message the database refused, but keeps going with the next", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.sendResults.push({ ok: false, failure: "invalid" });
      h.controller.send("bad");
      h.controller.send("good");
      await settle();
      const mine = h.controller.getSnapshot().items.filter((i) => i.senderId === ME);
      // Unsent messages sit below the delivered ones.
      expect(mine.map((i) => [i.body, i.status])).toEqual([
        ["good", "sent"],
        ["bad", "failed"],
      ]);
    });

    it("a forbidden or expired session also parks the rest", async () => {
      for (const failure of ["forbidden", "session"] as const) {
        const h = harness();
        h.controller.start();
        await settle();
        h.sendResults.push({ ok: false, failure });
        h.controller.send("a");
        h.controller.send("b");
        await settle();
        const mine = h.controller.getSnapshot().items.filter((i) => i.senderId === ME);
        expect(mine.map((i) => i.failure)).toEqual([failure, failure]);
      }
    });

    it("Delete removes a failed message everywhere, including storage", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.sendResults.push({ ok: false, failure: "forbidden" });
      h.controller.send("a");
      await settle();
      h.controller.discard(id(100));
      expect(h.controller.getSnapshot().items.some((i) => i.id === id(100))).toBe(false);
      expect(h.store.data.has(h.key)).toBe(false);
    });
  });

  describe("realtime", () => {
    it("connects, goes live, and catches up with the newest page", async () => {
      const h = harness();
      h.setPage({ messages: [msg(1), msg(2), msg(3)], hasMore: false });
      h.controller.start();
      await settle();
      expect(h.subs).toHaveLength(1);
      h.status("SUBSCRIBED");
      await settle();
      expect(h.controller.getSnapshot().connection).toBe("live");
      expect(h.controller.getSnapshot().items.map((i) => i.id)).toEqual([id(1), id(2), id(3)]);
    });

    it("adds a message from another member and learns their name", async () => {
      const h = harness();
      const NEW = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
      h.names.set(NEW, "Hina M.");
      h.controller.start();
      await settle();
      h.subs[0]!.handlers.onRow(row(msg(3, { senderId: NEW })));
      await settle();
      const snap = h.controller.getSnapshot();
      expect(snap.items.map((i) => i.id)).toEqual([id(1), id(2), id(3)]);
      expect(snap.names[NEW]).toBe("Hina M.");
    });

    it("ignores rows for another plan and rows that aren't messages", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.subs[0]!.handlers.onRow({
        ...row(msg(3)),
        plan_id: "99999999-9999-4999-8999-999999999999",
      });
      h.subs[0]!.handlers.onRow({ junk: true });
      h.subs[0]!.handlers.onRow(null);
      expect(h.controller.getSnapshot().items).toHaveLength(2);
    });

    it("merges the echo of our own message into the pending one (no double bubble)", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.sendResults.push({ ok: false, failure: "network" });
      h.controller.send("hello");
      await settle();
      const mine = h.controller.getSnapshot().items.at(-1)!;
      expect(mine.status).toBe("pending");
      h.subs[0]!.handlers.onRow(row({ ...msg(3), id: mine.id, senderId: ME, body: "hello" }));
      const items = h.controller.getSnapshot().items;
      expect(items.filter((i) => i.body === "hello")).toHaveLength(1);
      expect(items.at(-1)).toMatchObject({ status: "sent", local: false });
      // Delivered: nothing is left to resend.
      expect(h.store.data.has(h.key)).toBe(false);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(h.sends).toHaveLength(1);
    });

    it("removes a message when an update says it was hidden", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.subs[0]!.handlers.onRow(row(msg(2), true));
      expect(h.controller.getSnapshot().items.map((i) => i.id)).toEqual([id(1)]);
    });

    it("rebuilds the channel with backoff after an error, then catches up again", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.status("SUBSCRIBED");
      await settle();
      h.status("CHANNEL_ERROR");
      expect(h.subs[0]!.closed).toBe(true);
      expect(h.controller.getSnapshot().connection).toBe("reconnecting");
      expect(h.subs).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(499);
      expect(h.subs).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(h.subs).toHaveLength(2);
      expect(h.subs[1]!.seq).not.toBe(h.subs[0]!.seq);

      // Fails again: the wait doubles.
      h.status("TIMED_OUT");
      await vi.advanceTimersByTimeAsync(999);
      expect(h.subs).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(h.subs).toHaveLength(3);

      h.setPage({ messages: [msg(1), msg(2), msg(3)], hasMore: false });
      h.status("SUBSCRIBED");
      await settle();
      expect(h.controller.getSnapshot().connection).toBe("live");
      expect(h.controller.getSnapshot().items).toHaveLength(3);
    });

    it("treats a closed socket like an error, and ignores news from a replaced channel", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      const old = h.subs[0]!;
      h.status("SUBSCRIBED", old);
      await settle();
      h.status("CLOSED", old);
      await vi.advanceTimersByTimeAsync(500);
      expect(h.subs).toHaveLength(2);
      // The old channel reporting after it was replaced changes nothing.
      old.handlers.onStatus("SUBSCRIBED");
      expect(h.controller.getSnapshot().connection).toBe("reconnecting");
    });

    it("shows a message written between joining the channel and rows arriving", async () => {
      const h = harness();
      h.setPage({ messages: [msg(1), msg(2)], hasMore: false });
      h.controller.start();
      await settle();
      h.status("SUBSCRIBED");
      await settle();
      // Sara writes now: Realtime isn't reading the database for this channel yet, so no row comes.
      h.setPage({ messages: [msg(1), msg(2), msg(3)], hasMore: false });
      h.subs[0]!.handlers.onReady();
      await settle();
      expect(h.controller.getSnapshot().items.map((item) => item.id)).toContain(id(3));
    });

    it("reads the page once more when rows start arriving during a read", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      const before = h.fetches.length;
      h.status("SUBSCRIBED"); // starts a read
      h.subs[0]!.handlers.onReady();
      h.subs[0]!.handlers.onReady();
      await settle();
      expect(h.fetches).toHaveLength(before + 2);
      // A replaced channel has no say.
      h.status("CLOSED");
      h.subs[0]!.handlers.onReady();
      await settle();
      expect(h.fetches).toHaveLength(before + 2);
    });

    it("builds a fresh channel when the browser comes back online", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.status("SUBSCRIBED");
      h.controller.setOnline(false);
      await vi.advanceTimersByTimeAsync(10_000);
      h.controller.setOnline(true);
      await settle();
      expect(h.subs[0]!.closed).toBe(true);
      expect(h.subs).toHaveLength(2);
    });

    it("doesn't hammer the server with reconnects while offline", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.controller.setOnline(false);
      h.status("CHANNEL_ERROR");
      await vi.advanceTimersByTimeAsync(120_000);
      expect(h.subs).toHaveLength(1);
    });

    it("closes the channel and stops all timers on stop()", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.status("SUBSCRIBED");
      await settle();
      h.controller.stop();
      expect(h.subs[0]!.closed).toBe(true);
      const calls = h.fetches.length;
      await vi.advanceTimersByTimeAsync(RECONCILE_EVERY_MS * 3);
      expect(h.fetches).toHaveLength(calls);
    });
  });

  describe("catching up", () => {
    it("drops a message a moderator hid, on the next scheduled read of the newest page", async () => {
      const h = harness({ messages: [msg(1), msg(2), msg(3)] });
      h.controller.start();
      await settle();
      h.status("SUBSCRIBED");
      await settle();
      // Hidden messages vanish from the server's answer; Realtime can't say so to other members.
      h.setPage({ messages: [msg(1), msg(3)], hasMore: false });
      await vi.advanceTimersByTimeAsync(RECONCILE_EVERY_MS);
      expect(h.controller.getSnapshot().items.map((i) => i.id)).toEqual([id(1), id(3)]);
    });

    it("skips the timed read while the tab is hidden or offline, and reads on return", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      const before = h.fetches.length;
      h.controller.setVisible(false);
      await vi.advanceTimersByTimeAsync(RECONCILE_EVERY_MS * 2);
      expect(h.fetches).toHaveLength(before);
      h.controller.setVisible(true);
      await settle();
      expect(h.fetches.length).toBeGreaterThan(before);
    });

    it("drops the newest message when a moderator hid it (the page no longer holds it)", async () => {
      const h = harness({ messages: [msg(1), msg(2), msg(3)] });
      h.controller.start();
      await settle();
      h.setPage({ messages: [msg(1), msg(2)], hasMore: false });
      await h.controller.reconcile();
      expect(h.controller.getSnapshot().items.map((i) => i.id)).toEqual([id(1), id(2)]);
    });

    it("survives a failing read and tries again at the next trigger", async () => {
      const h = harness();
      h.controller.start();
      await settle();
      h.failFetches(true);
      await h.controller.reconcile();
      h.failFetches(false);
      h.setPage({ messages: [msg(1), msg(2), msg(3)], hasMore: false });
      await h.controller.reconcile();
      expect(h.controller.getSnapshot().items).toHaveLength(3);
    });
  });

  describe("pagination upward", () => {
    it("loads the page before the oldest message and prepends it", async () => {
      const h = harness({ messages: [msg(5), msg(6)], hasMore: true });
      h.controller.start();
      await settle();
      h.setPage({ messages: [msg(3), msg(4)], hasMore: true });
      await h.controller.loadOlder();
      expect(h.fetches.at(-1)).toEqual({ before: { createdAt: msg(5).createdAt, id: id(5) } });
      const snap = h.controller.getSnapshot();
      expect(snap.items.map((i) => i.id)).toEqual([id(3), id(4), id(5), id(6)]);
      expect(snap.hasMore).toBe(true);
      expect(snap.loadingOlder).toBe(false);
    });

    it("does nothing when there is no more history, or while a load is running", async () => {
      const h = harness({ hasMore: false });
      h.controller.start();
      await settle();
      const before = h.fetches.length;
      await h.controller.loadOlder();
      expect(h.fetches).toHaveLength(before);

      const more = harness({ messages: [msg(5)], hasMore: true });
      more.controller.start();
      await settle();
      more.setPage({ messages: [msg(4)], hasMore: false });
      const calls = more.fetches.length;
      await Promise.all([more.controller.loadOlder(), more.controller.loadOlder()]);
      expect(more.fetches).toHaveLength(calls + 1);
    });

    it("flags a failed load so the person can try again", async () => {
      const h = harness({ messages: [msg(5)], hasMore: true });
      h.controller.start();
      await settle();
      h.failFetches(true);
      await h.controller.loadOlder();
      expect(h.controller.getSnapshot()).toMatchObject({
        olderFailed: true,
        loadingOlder: false,
        hasMore: true,
      });
      h.failFetches(false);
      h.setPage({ messages: [msg(4)], hasMore: false });
      await h.controller.loadOlder();
      expect(h.controller.getSnapshot()).toMatchObject({ olderFailed: false, hasMore: false });
    });
  });

  describe("moderation", () => {
    it("hides a message for everyone and removes it from the list", async () => {
      const h = harness();
      await expect(h.controller.hide(id(2))).resolves.toBe(true);
      expect(h.controller.getSnapshot().items.map((i) => i.id)).toEqual([id(1)]);
    });

    it("keeps the message when the moderator RPC refuses", async () => {
      const h = harness();
      h.deps.hide = async () => false;
      await expect(h.controller.hide(id(2))).resolves.toBe(false);
      expect(h.controller.getSnapshot().items).toHaveLength(2);
    });

    it("passes a report through and turns a client failure into a network result", async () => {
      const h = harness();
      const input = { messageId: id(1), reason: "spam" as const };
      await expect(h.controller.report(input)).resolves.toEqual({ ok: true });
      expect(h.reports).toEqual([input]);
      h.deps.getClient = async () => {
        throw new Error("chunk failed");
      };
      await expect(h.controller.report(input)).resolves.toEqual({ ok: false, failure: "network" });
    });
  });
});
