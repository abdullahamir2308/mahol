import { chainStub } from "@/lib/testing/chain-stub";
import { decodeNotificationCursor, encodeNotificationCursor } from "@mahol/core";
import { MaholDbError } from "@mahol/db";
import { describe, expect, it } from "vitest";
import { countUnread, loadNotificationsPage } from "./load";

const USER = "00000000-0000-4000-8000-000000000001";
const row = (i: number) => ({
  id: `00000000-0000-4000-8000-0000000001${String(i).padStart(2, "0")}`,
  type: "plan_updated",
  payload: {},
  read_at: null,
  created_at: new Date(Date.UTC(2026, 11, 20, 12, 0, 60 - i)).toISOString(),
});

describe("loadNotificationsPage", () => {
  it("reads the person's own rows newest first, one more than a page", async () => {
    const stub = chainStub({ data: [row(1), row(2)] });
    await loadNotificationsPage(stub.client, USER, null, 20);
    expect(stub.callsOf("from")).toEqual([["notifications"]]);
    expect(stub.callsOf("eq")).toEqual([["user_id", USER]]);
    expect(stub.callsOf("order")).toEqual([
      ["created_at", { ascending: false }],
      ["id", { ascending: false }],
    ]);
    expect(stub.callsOf("limit")).toEqual([[21]]);
    expect(stub.callsOf("or")).toEqual([]);
  });

  it("returns the whole result and no cursor on the last page", async () => {
    const page = await loadNotificationsPage(
      chainStub({ data: [row(1), row(2)] }).client,
      USER,
      null,
      20,
    );
    expect(page.rows).toHaveLength(2);
    expect(page.nextCursor).toBeNull();
  });

  it("trims the extra row and points the cursor at the last row shown", async () => {
    const rows = [row(1), row(2), row(3)];
    const page = await loadNotificationsPage(chainStub({ data: rows }).client, USER, null, 2);
    expect(page.rows.map((r) => r.id)).toEqual([rows[0]!.id, rows[1]!.id]);
    expect(decodeNotificationCursor(page.nextCursor!)).toEqual({
      createdAt: rows[1]!.created_at,
      id: rows[1]!.id,
    });
  });

  it("continues strictly after the cursor, with no way to inject a filter", async () => {
    const stub = chainStub({ data: [] });
    const cursor = {
      createdAt: "2026-12-20T11:59:00.000Z",
      id: "00000000-0000-4000-8000-000000000199",
    };
    await loadNotificationsPage(stub.client, USER, cursor, 20);
    expect(stub.callsOf("or")).toEqual([
      [
        "created_at.lt.2026-12-20T11:59:00.000Z,and(created_at.eq.2026-12-20T11:59:00.000Z,id.lt.00000000-0000-4000-8000-000000000199)",
      ],
    ]);
    expect(decodeNotificationCursor(encodeNotificationCursor(cursor))).toEqual(cursor);
  });

  it("throws a typed error when the query fails", async () => {
    const stub = chainStub({ error: { message: "boom", code: "XX000" } });
    await expect(loadNotificationsPage(stub.client, USER, null)).rejects.toBeInstanceOf(
      MaholDbError,
    );
  });
});

describe("countUnread", () => {
  it("counts unread rows of the person without fetching them", async () => {
    const stub = chainStub({ count: 7 });
    expect(await countUnread(stub.client, USER)).toBe(7);
    expect(stub.callsOf("select")).toEqual([["id", { count: "exact", head: true }]]);
    expect(stub.callsOf("is")).toEqual([["read_at", null]]);
  });

  it("is 0 when logged out, without asking the database", async () => {
    const stub = chainStub({ count: 7 });
    expect(await countUnread(stub.client, null)).toBe(0);
    expect(stub.calls).toEqual([]);
  });

  it("is 0 on an error or a missing count: the badge never takes a page down", async () => {
    expect(await countUnread(chainStub({ error: { message: "x" } }).client, USER)).toBe(0);
    expect(await countUnread(chainStub({ count: null }).client, USER)).toBe(0);
  });
});
