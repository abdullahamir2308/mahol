import { describe, expect, it } from "vitest";
import {
  createSupabaseStore,
  MAX_LAST_ERROR_LENGTH,
  truncateError,
  type DbClient,
  type DbQuery,
  type DbResult,
} from "../../../../supabase/functions/notify/store.ts";

interface Call {
  table: string;
  op: "select" | "update" | "delete";
  columns?: string;
  values?: Record<string, unknown>;
  filters: { kind: "eq" | "in"; column: string; value: unknown }[];
  terminal: "maybeSingle" | null;
}

/** Records every query the store builds and answers from a function, like PostgREST would. */
function fakeDb(answer: (call: Call) => Partial<DbResult> = () => ({ data: null })) {
  const calls: Call[] = [];
  const db: DbClient = {
    from(table) {
      const start = (
        op: Call["op"],
        values?: Record<string, unknown>,
        columns?: string,
      ): DbQuery => {
        const call: Call = { table, op, values, columns, filters: [], terminal: null };
        const finish = () => {
          calls.push({ ...call, filters: [...call.filters] });
          const result = answer(call);
          return Promise.resolve({ data: result.data ?? null, error: result.error ?? null });
        };
        const query: DbQuery = {
          select: (cols) => {
            call.columns = cols;
            return query;
          },
          eq: (column, value) => (call.filters.push({ kind: "eq", column, value }), query),
          in: (column, value) => (call.filters.push({ kind: "in", column, value }), query),
          maybeSingle: () => ((call.terminal = "maybeSingle"), finish()),
          then: (resolve, reject) => finish().then(resolve, reject),
        };
        return query;
      };
      return {
        select: (columns) => start("select", undefined, columns),
        update: (values) => start("update", values),
        delete: () => start("delete"),
      };
    },
  };
  return { db, calls };
}

describe("createSupabaseStore", () => {
  it("loads a notification by id", async () => {
    const row = { id: "n1", user_id: "u1", type: "chat_message", attempts: 0 };
    const { db, calls } = fakeDb(() => ({ data: row }));
    expect(await createSupabaseStore(db).getNotification("n1")).toEqual(row);
    expect(calls[0]).toMatchObject({
      table: "notifications",
      op: "select",
      terminal: "maybeSingle",
      filters: [{ kind: "eq", column: "id", value: "n1" }],
    });
    for (const column of [
      "deliver_after",
      "delivery_status",
      "attempts",
      "last_error",
      "payload",
    ]) {
      expect(calls[0]?.columns).toContain(column);
    }
  });

  it("returns null for a missing notification", async () => {
    expect(await createSupabaseStore(fakeDb().db).getNotification("nope")).toBeNull();
  });

  it("reads locale, preferences and the city's timezone from the profile", async () => {
    const { db, calls } = fakeDb(() => ({
      data: {
        locale: "ur",
        notification_prefs: { chat: false },
        cities: { timezone: "Asia/Karachi" },
      },
    }));
    expect(await createSupabaseStore(db).getRecipient("u1")).toEqual({
      locale: "ur",
      prefs: { chat: false },
      timezone: "Asia/Karachi",
    });
    expect(calls[0]).toMatchObject({
      table: "profiles",
      filters: [{ kind: "eq", column: "id", value: "u1" }],
    });
    expect(calls[0]?.columns).toBe("locale, notification_prefs, cities(timezone)");
  });

  it("tolerates a city embedded as an array, missing prefs, a missing city and an odd locale", async () => {
    const asArray = fakeDb(() => ({
      data: { locale: "en", notification_prefs: null, cities: [{ timezone: "Asia/Dubai" }] },
    }));
    expect(await createSupabaseStore(asArray.db).getRecipient("u1")).toEqual({
      locale: "en",
      prefs: null,
      timezone: "Asia/Dubai",
    });
    const sparse = fakeDb(() => ({ data: { locale: "fr", notification_prefs: [], cities: null } }));
    expect(await createSupabaseStore(sparse.db).getRecipient("u1")).toEqual({
      locale: "en",
      prefs: null,
      timezone: null,
    });
    expect(await createSupabaseStore(fakeDb().db).getRecipient("gone")).toBeNull();
  });

  it("lists only this user's web push subscriptions", async () => {
    const { db, calls } = fakeDb(() => ({
      data: [{ id: "s1", endpoint: "e", p256dh: "p", auth: "a", failed_count: 0 }],
    }));
    expect(await createSupabaseStore(db).listSubscriptions("u1")).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      table: "push_subscriptions",
      filters: [
        { kind: "eq", column: "user_id", value: "u1" },
        { kind: "eq", column: "kind", value: "webpush" },
      ],
    });
    expect(await createSupabaseStore(fakeDb().db).listSubscriptions("u1")).toEqual([]);
  });

  it("deletes and updates a subscription by id", async () => {
    const { db, calls } = fakeDb();
    const store = createSupabaseStore(db);
    await store.deleteSubscription("s1");
    await store.setSubscriptionFailedCount("s1", 2);
    expect(calls[0]).toMatchObject({
      table: "push_subscriptions",
      op: "delete",
      filters: [{ kind: "eq", column: "id", value: "s1" }],
    });
    expect(calls[1]).toMatchObject({
      table: "push_subscriptions",
      op: "update",
      values: { failed_count: 2 },
      filters: [{ kind: "eq", column: "id", value: "s1" }],
    });
  });

  it("claims an attempt with a compare-and-swap on attempts and status", async () => {
    const won = fakeDb(() => ({ data: [{ id: "n1" }] }));
    expect(await createSupabaseStore(won.db).claimAttempt("n1", 2)).toBe(true);
    expect(won.calls[0]).toMatchObject({
      table: "notifications",
      op: "update",
      values: { attempts: 3 },
      filters: [
        { kind: "eq", column: "id", value: "n1" },
        { kind: "eq", column: "attempts", value: 2 },
        { kind: "in", column: "delivery_status", value: ["pending", "failed"] },
      ],
    });
    const lost = fakeDb(() => ({ data: [] }));
    expect(await createSupabaseStore(lost.db).claimAttempt("n1", 2)).toBe(false);
  });

  it("writes only the patch it is given", async () => {
    const { db, calls } = fakeDb();
    await createSupabaseStore(db).updateNotification("n1", {
      delivery_status: "sent",
      sent_at: "2027-03-10T07:00:00.000Z",
      last_error: null,
    });
    expect(calls[0]).toMatchObject({
      table: "notifications",
      op: "update",
      values: { delivery_status: "sent", sent_at: "2027-03-10T07:00:00.000Z", last_error: null },
      filters: [{ kind: "eq", column: "id", value: "n1" }],
    });
  });

  it("keeps last_error to 1000 characters, and leaves shorter or empty values alone", async () => {
    const { db, calls } = fakeDb();
    const store = createSupabaseStore(db);
    await store.updateNotification("n1", { last_error: "x".repeat(5000) });
    await store.updateNotification("n1", { last_error: "y".repeat(1000) });
    await store.updateNotification("n1", { last_error: "short" });
    await store.updateNotification("n1", { last_error: null });
    await store.updateNotification("n1", { delivery_status: "sent" });
    const written = calls.map((call) => (call.values as { last_error?: string | null }).last_error);
    expect(written[0]).toHaveLength(MAX_LAST_ERROR_LENGTH);
    expect(written[0]?.endsWith("...")).toBe(true);
    expect(written[1]).toBe("y".repeat(1000));
    expect(written[2]).toBe("short");
    expect(written[3]).toBeNull();
    expect(written[4]).toBeUndefined();
  });

  it("does not cut an emoji in half when truncating", () => {
    // The emoji (two UTF-16 units) starts at index 996, so the cut at 997 would split it.
    const text = `${"a".repeat(996)}\u{1F600}${"b".repeat(50)}`;
    const cut = truncateError(text);
    expect(cut.length).toBeLessThanOrEqual(MAX_LAST_ERROR_LENGTH);
    expect(cut).toBe(`${"a".repeat(996)}...`);
    expect(() => encodeURIComponent(cut)).not.toThrow(); // throws on a lone surrogate
    expect(truncateError("abcdefghij", 8)).toBe("abcde...");
  });

  it("raises a short error that names the operation and the database code, nothing else", async () => {
    const { db } = fakeDb(() => ({
      error: { message: "connection to 10.0.0.1 refused", code: "08006" },
    }));
    const store = createSupabaseStore(db);
    await expect(store.getNotification("n1")).rejects.toThrow(
      "store.getNotification failed: 08006",
    );
    await expect(store.updateNotification("n1", {})).rejects.toThrow(
      "store.updateNotification failed: 08006",
    );
    await expect(store.claimAttempt("n1", 0)).rejects.toThrow("store.claimAttempt failed: 08006");
  });
});
