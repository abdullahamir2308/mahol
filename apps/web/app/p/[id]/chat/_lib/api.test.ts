import type { MaholClient } from "@mahol/db";
import { describe, expect, it, vi } from "vitest";
import {
  cursorTimestamp,
  displayName,
  fetchChatNames,
  fetchChatPage,
  hideChatMessage,
  olderThan,
  reportChatMessage,
  sendChatMessage,
} from "./api";

const PLAN = "11111111-1111-4111-8111-111111111111";
const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function row(n: number, over: Record<string, unknown> = {}) {
  return {
    id: id(n),
    plan_id: PLAN,
    sender_id: ME,
    kind: "user",
    body: `m${n}`,
    metadata: {},
    hidden_at: null,
    created_at: `2026-12-20T10:${String(n).padStart(2, "0")}:00.123456+00:00`,
    ...over,
  };
}

/** A PostgREST-style query builder that records the calls and resolves to a fixed answer. */
function fakeClient(answer: { data?: unknown; error?: unknown; status?: number }) {
  const calls: Array<[string, ...unknown[]]> = [];
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "order", "limit", "or", "insert"]) {
    builder[method] = (...args: unknown[]) => {
      calls.push([method, ...args]);
      return builder;
    };
  }
  builder.then = (resolve: (value: unknown) => unknown) =>
    resolve({ data: null, error: null, status: 200, ...answer });
  const client = {
    from: (table: string) => {
      calls.push(["from", table]);
      return builder;
    },
    rpc: vi.fn(),
  };
  return { client: client as unknown as MaholClient, calls, rpc: client.rpc };
}

describe("keyset cursor", () => {
  it("writes +00:00 as Z so no plus sign has to survive the query string", () => {
    expect(cursorTimestamp("2026-12-20T10:00:00.123456+00:00")).toBe("2026-12-20T10:00:00.123456Z");
    expect(cursorTimestamp("2026-12-20T10:00:00+00")).toBe("2026-12-20T10:00:00Z");
    expect(cursorTimestamp("2026-12-20T10:00:00.5Z")).toBe("2026-12-20T10:00:00.5Z");
  });

  it("asks for rows strictly before (created_at, id)", () => {
    expect(olderThan({ createdAt: "2026-12-20T10:00:00.1+00:00", id: id(4) })).toBe(
      `created_at.lt.2026-12-20T10:00:00.1Z,and(created_at.eq.2026-12-20T10:00:00.1Z,id.lt.${id(4)})`,
    );
  });
});

describe("fetchChatPage", () => {
  it("asks for the newest page, one extra row to learn whether more exist", async () => {
    const { client, calls } = fakeClient({ data: [row(3), row(2), row(1)] });
    const page = await fetchChatPage(client, PLAN, { limit: 3 });
    expect(calls).toContainEqual(["from", "messages"]);
    expect(calls).toContainEqual(["eq", "plan_id", PLAN]);
    expect(calls).toContainEqual(["is", "hidden_at", null]);
    expect(calls).toContainEqual(["order", "created_at", { ascending: false }]);
    expect(calls).toContainEqual(["order", "id", { ascending: false }]);
    expect(calls).toContainEqual(["limit", 4]);
    expect(calls.some(([m]) => m === "or")).toBe(false);
    expect(page.hasMore).toBe(false);
    expect(page.messages.map((m) => m.id)).toEqual([id(1), id(2), id(3)]);
  });

  it("reports more history when the extra row comes back, and drops it", async () => {
    const { client } = fakeClient({ data: [row(4), row(3), row(2), row(1)] });
    const page = await fetchChatPage(client, PLAN, { limit: 3 });
    expect(page.hasMore).toBe(true);
    expect(page.messages.map((m) => m.id)).toEqual([id(2), id(3), id(4)]);
  });

  it("pages upward from a cursor", async () => {
    const { client, calls } = fakeClient({ data: [] });
    await fetchChatPage(client, PLAN, {
      before: { createdAt: "2026-12-20T10:05:00+00:00", id: id(5) },
    });
    expect(calls).toContainEqual([
      "or",
      olderThan({ createdAt: "2026-12-20T10:05:00+00:00", id: id(5) }),
    ]);
    expect(calls).toContainEqual(["limit", 31]);
  });

  it("skips rows that are not messages or are hidden", async () => {
    const { client } = fakeClient({
      data: [row(3), { nonsense: true }, row(2, { hidden_at: "2026-12-20T11:00:00Z" }), row(1)],
    });
    const page = await fetchChatPage(client, PLAN);
    expect(page.messages.map((m) => m.id)).toEqual([id(1), id(3)]);
  });

  it("throws a database error as MaholDbError", async () => {
    const { client } = fakeClient({ error: { message: "boom", code: "XX000", details: null } });
    await expect(fetchChatPage(client, PLAN)).rejects.toMatchObject({
      name: "MaholDbError",
      message: "boom",
    });
  });
});

describe("sendChatMessage", () => {
  const message = { id: id(1), planId: PLAN, body: "  salam  " };

  it("inserts the id the client chose, trimmed, and nothing the server sets itself", async () => {
    const { client, calls } = fakeClient({});
    await expect(sendChatMessage(client, message)).resolves.toEqual({ ok: true });
    expect(calls).toContainEqual(["from", "messages"]);
    expect(calls).toContainEqual(["insert", { id: id(1), plan_id: PLAN, body: "salam" }]);
  });

  it("counts a duplicate id as sent (the first attempt arrived)", async () => {
    const { client } = fakeClient({
      error: {
        code: "23505",
        message: 'duplicate key value violates unique constraint "messages_pkey"',
      },
      status: 409,
    });
    await expect(sendChatMessage(client, message)).resolves.toEqual({ ok: true });
  });

  it("explains the ten-a-minute limit", async () => {
    const { client } = fakeClient({
      error: { code: "PT429", message: "rate_limited" },
      status: 429,
    });
    await expect(sendChatMessage(client, message)).resolves.toEqual({
      ok: false,
      failure: "rate_limited",
    });
  });

  it("separates a lost connection from a refusal", async () => {
    const offline = fakeClient({
      error: { code: "", message: "TypeError: Failed to fetch" },
      status: 0,
    });
    await expect(sendChatMessage(offline.client, message)).resolves.toEqual({
      ok: false,
      failure: "network",
    });
    const refused = fakeClient({
      error: {
        code: "42501",
        message: 'new row violates row-level security policy for table "messages"',
      },
      status: 403,
    });
    await expect(sendChatMessage(refused.client, message)).resolves.toEqual({
      ok: false,
      failure: "forbidden",
    });
    const expired = fakeClient({
      error: { code: "PGRST303", message: "JWT expired" },
      status: 401,
    });
    await expect(sendChatMessage(expired.client, message)).resolves.toEqual({
      ok: false,
      failure: "session",
    });
  });

  it("treats a thrown fetch as a lost connection", async () => {
    const client = {
      from: () => ({
        insert: () => {
          throw new TypeError("Failed to fetch");
        },
      }),
    } as unknown as MaholClient;
    await expect(sendChatMessage(client, message)).resolves.toEqual({
      ok: false,
      failure: "network",
    });
  });

  it("never sends an empty or oversized body", async () => {
    const { client, calls } = fakeClient({});
    await expect(sendChatMessage(client, { ...message, body: "   " })).resolves.toEqual({
      ok: false,
      failure: "invalid",
    });
    await expect(sendChatMessage(client, { ...message, body: "x".repeat(2001) })).resolves.toEqual({
      ok: false,
      failure: "invalid",
    });
    expect(calls).toEqual([]);
  });
});

describe("names", () => {
  it("shows first name and last initial, or nothing for a hidden profile", () => {
    expect(displayName({ first_name: "Ali", last_initial: "R" })).toBe("Ali R.");
    expect(displayName({ first_name: " Sana ", last_initial: null })).toBe("Sana");
    expect(displayName({ first_name: null, last_initial: "K" })).toBeNull();
    expect(displayName(undefined)).toBeNull();
  });

  it("looks people up through get_public_profiles and leaves out the ones it won't show", async () => {
    const { client, rpc } = fakeClient({});
    rpc.mockResolvedValue({
      data: [
        { id: id(1), first_name: "Ali", last_initial: "R" },
        { id: id(2), first_name: null, last_initial: null },
      ],
      error: null,
    });
    const names = await fetchChatNames(client, [id(1), id(2), id(3)]);
    expect(rpc).toHaveBeenCalledWith("get_public_profiles", { p_ids: [id(1), id(2), id(3)] });
    expect([...names]).toEqual([[id(1), "Ali R."]]);
  });

  it("does not call the database for nobody", async () => {
    const { client, rpc } = fakeClient({});
    expect((await fetchChatNames(client, [])).size).toBe(0);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("reportChatMessage", () => {
  const input = { messageId: id(7), reason: "harassment" as const, details: "  rude  " };

  it("calls report_content for a message", async () => {
    const { client, rpc } = fakeClient({});
    rpc.mockResolvedValue({ data: { id: id(9) }, error: null });
    await expect(reportChatMessage(client, input)).resolves.toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("report_content", {
      p_target_type: "message",
      p_target_id: id(7),
      p_reason: "harassment",
      p_details: "rude",
    });
  });

  it.each([
    ["rate_limited", "rate_limited"],
    ["target_not_found", "target_not_found"],
    ["forbidden", "unknown"],
    ["TypeError: Failed to fetch", "network"],
  ])("maps %s to %s", async (message, failure) => {
    const { client, rpc } = fakeClient({});
    rpc.mockResolvedValue({ data: null, error: { message } });
    await expect(reportChatMessage(client, input)).resolves.toEqual({ ok: false, failure });
  });

  it("rejects a reason that isn't offered for messages", async () => {
    const { client, rpc } = fakeClient({});
    const bad = { messageId: id(7), reason: "fake_profile" } as unknown as Parameters<
      typeof reportChatMessage
    >[1];
    await expect(reportChatMessage(client, bad)).resolves.toEqual({
      ok: false,
      failure: "unknown",
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("hideChatMessage", () => {
  it("is true when the moderator RPC succeeds and false when it refuses", async () => {
    const ok = fakeClient({});
    ok.rpc.mockResolvedValue({ data: null, error: null });
    await expect(hideChatMessage(ok.client, id(1))).resolves.toBe(true);
    expect(ok.rpc).toHaveBeenCalledWith("hide_message", { p_message_id: id(1), p_hidden: true });
    const denied = fakeClient({});
    denied.rpc.mockResolvedValue({ data: null, error: { message: "forbidden" } });
    await expect(hideChatMessage(denied.client, id(1))).resolves.toBe(false);
  });
});
