import type { MaholClient } from "@mahol/db";
import { describe, expect, it, vi } from "vitest";
import { subscribeToChat, type RealtimeStatus } from "./realtime";

const PLAN = "11111111-1111-4111-8111-111111111111";

function fakeClient(auth: () => Promise<void>) {
  const log: string[] = [];
  let onStatus: ((s: string) => void) | undefined;
  let onSystem: ((e: unknown) => void) | undefined;
  let onChange: ((p: { new: unknown }) => void) | undefined;
  const channel = {
    on: vi.fn((type: string, filter: unknown, cb: (p: { new: unknown }) => void) => {
      if (type === "system") {
        onSystem = cb as (e: unknown) => void;
        return channel;
      }
      log.push(`on ${JSON.stringify(filter)}`);
      onChange = cb;
      return channel;
    }),
    subscribe: vi.fn((cb: (s: string) => void) => {
      log.push("subscribe");
      onStatus = cb;
      return channel;
    }),
  };
  const client = {
    realtime: {
      setAuth: vi.fn(async () => {
        log.push("setAuth");
        await auth();
      }),
    },
    channel: vi.fn((topic: string) => {
      log.push(`channel ${topic}`);
      return channel;
    }),
    removeChannel: vi.fn(async () => {
      log.push("removeChannel");
      return "ok";
    }),
  };
  return {
    client: client as unknown as MaholClient,
    log,
    raw: client,
    status: (s: string) => onStatus?.(s),
    system: (event: unknown) => onSystem?.(event),
    change: (row: unknown) => onChange?.({ new: row }),
  };
}

const handlers = () => ({
  onRow: vi.fn(),
  onStatus: vi.fn<(s: RealtimeStatus) => void>(),
  onReady: vi.fn(),
});
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("subscribeToChat", () => {
  it("hands over the access token before the channel joins", async () => {
    const f = fakeClient(async () => undefined);
    subscribeToChat(f.client, PLAN, 3, handlers());
    expect(f.log).toEqual(["setAuth"]);
    await tick();
    expect(f.log).toEqual([
      "setAuth",
      `channel plan-chat:${PLAN}:3`,
      `on ${JSON.stringify({ event: "*", schema: "public", table: "messages", filter: `plan_id=eq.${PLAN}` })}`,
      "subscribe",
    ]);
  });

  it("still joins when the token cannot be read, so the controller can back off and retry", async () => {
    const f = fakeClient(async () => {
      throw new Error("no session");
    });
    subscribeToChat(f.client, PLAN, 1, handlers());
    await tick();
    expect(f.raw.channel).toHaveBeenCalledOnce();
  });

  it("passes rows and the four statuses on, and ignores the rest", async () => {
    const f = fakeClient(async () => undefined);
    const h = handlers();
    subscribeToChat(f.client, PLAN, 1, h);
    await tick();
    f.change({ id: "m1" });
    expect(h.onRow).toHaveBeenCalledWith({ id: "m1" });
    for (const s of ["SUBSCRIBED", "CHANNEL_ERROR", "TIMED_OUT", "CLOSED", "JOINING"]) f.status(s);
    expect(h.onStatus.mock.calls.map((c) => c[0])).toEqual([
      "SUBSCRIBED",
      "CHANNEL_ERROR",
      "TIMED_OUT",
      "CLOSED",
    ]);
  });

  it("says when rows really arrive, which is later than SUBSCRIBED", async () => {
    const f = fakeClient(async () => undefined);
    const h = handlers();
    subscribeToChat(f.client, PLAN, 1, h);
    await tick();
    f.status("SUBSCRIBED");
    f.system({ extension: "postgres_changes", status: "error", message: "not yet" });
    f.system({ extension: "presence", status: "ok" });
    expect(h.onReady).not.toHaveBeenCalled();
    f.system({ extension: "postgres_changes", status: "ok", message: "Subscribed to PostgreSQL" });
    expect(h.onReady).toHaveBeenCalledOnce();
  });

  it("closing before the token arrives never opens the channel", async () => {
    const f = fakeClient(async () => undefined);
    const sub = subscribeToChat(f.client, PLAN, 1, handlers());
    sub.close();
    await tick();
    expect(f.raw.channel).not.toHaveBeenCalled();
    expect(f.raw.removeChannel).not.toHaveBeenCalled();
  });

  it("closing a joined subscription removes the channel", async () => {
    const f = fakeClient(async () => undefined);
    const sub = subscribeToChat(f.client, PLAN, 1, handlers());
    await tick();
    sub.close();
    expect(f.raw.removeChannel).toHaveBeenCalledOnce();
  });
});
