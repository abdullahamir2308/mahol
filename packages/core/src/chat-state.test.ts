import { describe, expect, it } from "vitest";
import type { ChatMessage } from "./chat";
import {
  buildChatRows,
  chatCursor,
  chatDayKey,
  chatReducer,
  initialChatState,
  type ChatAction,
  type ChatState,
} from "./chat-state";

const PLAN = "11111111-1111-4111-8111-111111111111";
const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SARA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** n-th message of a chat: one minute apart from 10:00:00 UTC on 2026-12-20. */
function msg(n: number, over: Partial<ChatMessage> = {}): ChatMessage {
  const at = new Date(Date.UTC(2026, 11, 20, 10, n, 0)).toISOString();
  return {
    id: id(n),
    planId: PLAN,
    senderId: SARA,
    kind: "user",
    body: `m${n}`,
    event: null,
    subjectId: null,
    createdAt: at,
    hidden: false,
    ...over,
  };
}

const run = (state: ChatState, ...actions: ChatAction[]) => actions.reduce(chatReducer, state);
const ids = (state: ChatState) => state.items.map((i) => i.id);

describe("initialChatState", () => {
  it("sorts oldest first and drops hidden rows", () => {
    const state = initialChatState([msg(3), msg(1), msg(2, { hidden: true })], true);
    expect(ids(state)).toEqual([id(1), id(3)]);
    expect(state.hasMore).toBe(true);
    expect(state.items.every((i) => i.status === "sent" && !i.local)).toBe(true);
  });
});

describe("realtime and dedupe", () => {
  it("appends new messages in order and ignores a repeat of the same id", () => {
    let state = initialChatState([msg(1), msg(2)], false);
    state = run(
      state,
      { type: "received", messages: [msg(4)] },
      { type: "received", messages: [msg(3)] },
    );
    expect(ids(state)).toEqual([id(1), id(2), id(3), id(4)]);
    state = run(state, { type: "received", messages: [msg(3), msg(3)] });
    expect(state.items).toHaveLength(4);
  });

  it("merges the realtime echo into the optimistic message by client id", () => {
    let state = initialChatState([msg(1)], false);
    state = run(state, {
      type: "queue",
      message: msg(9, { senderId: ME, createdAt: "2026-12-20T09:59:00.000Z" }),
    });
    // Pending messages stay at the bottom, whatever their local timestamp says.
    expect(ids(state)).toEqual([id(1), id(9)]);
    expect(state.items[1]).toMatchObject({ status: "pending", local: true });

    state = run(state, {
      type: "received",
      messages: [msg(9, { senderId: ME, createdAt: "2026-12-20T10:05:00.5+00:00" })],
    });
    expect(state.items).toHaveLength(2);
    expect(state.items[1]).toMatchObject({
      id: id(9),
      status: "sent",
      local: false,
      createdAt: "2026-12-20T10:05:00.5+00:00",
    });
  });

  it("removes a message that arrives hidden (a moderator saw the update)", () => {
    let state = initialChatState([msg(1), msg(2)], false);
    state = run(state, { type: "received", messages: [msg(2, { hidden: true })] });
    expect(ids(state)).toEqual([id(1)]);
  });

  it("keeps pending messages below sent ones when others write while we wait", () => {
    let state = initialChatState([msg(1)], false);
    state = run(
      state,
      { type: "queue", message: msg(7, { senderId: ME }) },
      { type: "received", messages: [msg(8)] },
    );
    expect(ids(state)).toEqual([id(1), id(8), id(7)]);
  });
});

describe("optimistic sending", () => {
  const mine = msg(5, { senderId: ME, createdAt: "2026-12-20T10:30:00.000Z" });

  it("walks pending -> sent, keeping the device clock until the server shows the row", () => {
    let state = run(initialChatState([], false), { type: "queue", message: mine });
    expect(state.items[0]).toMatchObject({ status: "pending", failure: null, local: true });
    state = run(state, { type: "sent", id: mine.id });
    expect(state.items[0]).toMatchObject({
      status: "sent",
      local: true,
      createdAt: mine.createdAt,
    });
  });

  it("does not queue the same id twice", () => {
    const state = run(
      initialChatState([], false),
      { type: "queue", message: mine },
      { type: "queue", message: mine },
    );
    expect(state.items).toHaveLength(1);
  });

  it("walks pending -> failed -> retry -> pending, and discards", () => {
    let state = run(initialChatState([], false), { type: "queue", message: mine });
    state = run(state, { type: "failed", id: mine.id, failure: "rate_limited" });
    expect(state.items[0]).toMatchObject({ status: "failed", failure: "rate_limited" });
    state = run(state, { type: "retry", id: mine.id });
    expect(state.items[0]).toMatchObject({ status: "pending", failure: null });
    // "retry" only applies to failed messages.
    expect(run(state, { type: "retry", id: mine.id })).toBe(state);
    state = run(
      state,
      { type: "failed", id: mine.id, failure: "forbidden" },
      { type: "remove", id: mine.id },
    );
    expect(state.items).toHaveLength(0);
  });

  it("never marks a delivered message as failed, and ignores unknown ids", () => {
    let state = run(
      initialChatState([], false),
      { type: "queue", message: mine },
      { type: "sent", id: mine.id },
    );
    state = run(state, { type: "failed", id: mine.id, failure: "network" });
    expect(state.items[0]!.status).toBe("sent");
    const before = state;
    expect(run(state, { type: "sent", id: id(99) })).toBe(before);
  });
});

describe("pagination upward", () => {
  it("prepends an older page without duplicating, and tracks hasMore", () => {
    let state = initialChatState([msg(6), msg(7), msg(8)], true);
    state = run(state, {
      type: "older",
      messages: [msg(3), msg(4), msg(5), msg(6)],
      hasMore: true,
    });
    expect(ids(state)).toEqual([id(3), id(4), id(5), id(6), id(7), id(8)]);
    expect(state.hasMore).toBe(true);
    state = run(state, { type: "older", messages: [msg(1), msg(2)], hasMore: false });
    expect(ids(state)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map(id));
    expect(state.hasMore).toBe(false);
  });

  it("drops hidden rows from an older page", () => {
    const state = run(initialChatState([msg(5)], true), {
      type: "older",
      messages: [msg(3, { hidden: true }), msg(4)],
      hasMore: false,
    });
    expect(ids(state)).toEqual([id(4), id(5)]);
  });

  it("builds the keyset cursor from the oldest message the server showed", () => {
    expect(chatCursor(initialChatState([], false))).toBeNull();
    const state = run(initialChatState([msg(4), msg(5)], true), {
      type: "queue",
      message: msg(1, { senderId: ME }),
    });
    expect(chatCursor(state)).toEqual({ createdAt: msg(4).createdAt, id: id(4) });
  });

  it("skips messages the device sent but the server hasn't shown yet", () => {
    const state = run(
      initialChatState([msg(4)], true),
      {
        type: "queue",
        message: msg(1, { senderId: ME }),
      },
      { type: "sent", id: id(1) },
    );
    expect(chatCursor(state)).toEqual({ createdAt: msg(4).createdAt, id: id(4) });
  });
});

describe("reconcile after a reconnect", () => {
  it("adds what was missed while offline", () => {
    const state = run(initialChatState([msg(1), msg(2)], false), {
      type: "reconcile",
      messages: [msg(1), msg(2), msg(3), msg(4)],
      complete: true,
    });
    expect(ids(state)).toEqual([id(1), id(2), id(3), id(4)]);
  });

  it("drops a message the server no longer shows (hidden by a moderator) inside the fetched range", () => {
    const local = initialChatState([msg(1), msg(2), msg(3), msg(4), msg(5)], true);
    // A full page of 3 (not complete): covers msg 3..5; msg 4 vanished; msg 1-2 are older and untouched.
    const state = run(local, {
      type: "reconcile",
      messages: [msg(3), msg(5), msg(6)],
      complete: false,
    });
    expect(ids(state)).toEqual([id(1), id(2), id(3), id(5), id(6)]);
    expect(state.hasMore).toBe(true);
  });

  it("treats a short page as the whole chat", () => {
    const local = initialChatState([msg(1), msg(2), msg(3)], true);
    const state = run(local, { type: "reconcile", messages: [msg(1), msg(3)], complete: true });
    expect(ids(state)).toEqual([id(1), id(3)]);
    expect(state.hasMore).toBe(false);
  });

  it("an empty page proves nothing, and never touches unsent messages", () => {
    let state = initialChatState([msg(1)], false);
    state = run(state, { type: "queue", message: msg(9, { senderId: ME }) });
    state = run(state, { type: "reconcile", messages: [], complete: true });
    expect(ids(state)).toEqual([id(1), id(9)]);
  });

  it("keeps messages newer than the fetched page (they arrived while it was in flight)", () => {
    const local = initialChatState([msg(1), msg(2), msg(3), msg(4)], false);
    const state = run(local, { type: "reconcile", messages: [msg(1), msg(2)], complete: false });
    expect(ids(state)).toEqual([id(1), id(2), id(3), id(4)]);
  });

  it("drops the newest message when it was hidden, because the fetch started after we knew it", () => {
    const local = initialChatState([msg(1), msg(2), msg(3)], false);
    const known = new Set([id(1), id(2), id(3)]);
    const state = run(local, {
      type: "reconcile",
      messages: [msg(1), msg(2)],
      complete: true,
      known,
    });
    expect(ids(state)).toEqual([id(1), id(2)]);
  });

  it("still keeps a newer message it did not know about when the fetch began", () => {
    // msg 4 arrived over Realtime while the page was in flight: absent from the page, not in `known`.
    const local = initialChatState([msg(1), msg(2), msg(3), msg(4)], false);
    const state = run(local, {
      type: "reconcile",
      messages: [msg(1), msg(2), msg(3)],
      complete: true,
      known: new Set([id(1), id(2), id(3)]),
    });
    expect(ids(state)).toEqual([id(1), id(2), id(3), id(4)]);
  });

  it("a known row older than a full page is not dropped just for being absent", () => {
    const local = initialChatState([msg(1), msg(2), msg(8)], true);
    const state = run(local, {
      type: "reconcile",
      messages: [msg(2), msg(7), msg(9)],
      complete: false,
      known: new Set([id(1), id(2), id(8)]),
    });
    // msg 8 sits inside the page's range and is gone; msg 1 is older than the page and stays.
    expect(ids(state)).toEqual([id(1), id(2), id(7), id(9)]);
  });

  it("starts over from the newest page when it shares nothing with what we hold (a long outage)", () => {
    const local = initialChatState([msg(1), msg(2), msg(3)], false);
    const state = run(local, {
      type: "reconcile",
      messages: [msg(40), msg(41), msg(42)],
      complete: false,
    });
    expect(ids(state)).toEqual([id(40), id(41), id(42)]);
    expect(state.hasMore).toBe(true);
  });

  it("does not start over when the page overlaps; a whole-chat page replaces what it spans", () => {
    const local = initialChatState([msg(1), msg(2), msg(3)], false);
    const overlapping = run(local, {
      type: "reconcile",
      messages: [msg(3), msg(4)],
      complete: false,
    });
    expect(ids(overlapping)).toEqual([id(1), id(2), id(3), id(4)]);
    expect(overlapping.hasMore).toBe(false);
    const whole = run(local, { type: "reconcile", messages: [msg(5)], complete: true });
    expect(ids(whole)).toEqual([id(5)]);
  });

  it("marks history as available when a full page arrives and nothing older is held", () => {
    const state = run(initialChatState([], false), {
      type: "reconcile",
      messages: [msg(10), msg(11)],
      complete: false,
    });
    expect(ids(state)).toEqual([id(10), id(11)]);
    expect(state.hasMore).toBe(true);
  });

  it("keeps a message the device just sent even if the page was fetched before it landed", () => {
    let state = initialChatState([msg(1)], false);
    state = run(
      state,
      { type: "queue", message: msg(9, { senderId: ME }) },
      { type: "sent", id: id(9) },
    );
    state = run(state, { type: "reconcile", messages: [msg(1)], complete: true });
    expect(ids(state)).toEqual([id(1), id(9)]);
  });

  it("an incomplete page with no rows changes nothing", () => {
    const local = initialChatState([msg(1), msg(2)], true);
    expect(ids(run(local, { type: "reconcile", messages: [], complete: false }))).toEqual([
      id(1),
      id(2),
    ]);
  });

  it("confirms a pending message the server already has (the answer was lost)", () => {
    let state = initialChatState([], false);
    state = run(state, { type: "queue", message: msg(9, { senderId: ME }) });
    state = run(state, { type: "reconcile", messages: [msg(9, { senderId: ME })], complete: true });
    expect(state.items[0]).toMatchObject({ status: "sent", local: false });
  });
});

describe("buildChatRows", () => {
  const TZ = "Asia/Karachi";

  it("puts a day divider on the first message and when the day changes in Pakistan time", () => {
    // 18:55 UTC is 23:55 in Karachi; 19:05 UTC is 00:05 the next day.
    const state = initialChatState(
      [
        msg(1, { createdAt: "2026-12-20T18:55:00Z" }),
        msg(2, { createdAt: "2026-12-20T19:05:00Z" }),
      ],
      false,
    );
    const rows = buildChatRows(state.items, TZ);
    expect(rows.map((r) => [r.dayKey, r.showDay])).toEqual([
      ["2026-12-20", true],
      ["2026-12-21", true],
    ]);
  });

  it("groups a run by one person within five minutes and labels it once", () => {
    const state = initialChatState(
      [
        msg(1, { createdAt: "2026-12-20T10:00:00Z" }),
        msg(2, { createdAt: "2026-12-20T10:02:00Z" }),
        msg(3, { createdAt: "2026-12-20T10:09:00Z" }),
        msg(4, { createdAt: "2026-12-20T10:10:00Z", senderId: ME }),
      ],
      false,
    );
    const rows = buildChatRows(state.items, TZ);
    expect(rows.map((r) => r.showSender)).toEqual([true, false, true, true]);
    expect(rows.map((r) => r.showTime)).toEqual([false, true, true, true]);
  });

  it("system messages break runs and never get a sender label", () => {
    const state = initialChatState(
      [
        msg(1, { createdAt: "2026-12-20T10:00:00Z" }),
        msg(2, {
          createdAt: "2026-12-20T10:01:00Z",
          kind: "system",
          senderId: null,
          body: "member_joined",
          event: "member_joined",
        }),
        msg(3, { createdAt: "2026-12-20T10:02:00Z" }),
      ],
      false,
    );
    const rows = buildChatRows(state.items, TZ);
    expect(rows.map((r) => r.showSender)).toEqual([true, false, true]);
    expect(rows.map((r) => r.showTime)).toEqual([true, true, true]);
  });

  it("copes with an empty list and unparseable timestamps", () => {
    expect(buildChatRows([], TZ)).toEqual([]);
    expect(chatDayKey("nonsense", TZ)).toBe("");
  });
});
