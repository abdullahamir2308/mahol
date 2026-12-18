import { describe, expect, it } from "vitest";
import {
  isAllowedPushEndpoint as functionAllows,
  PUSH_HOST_SUFFIXES as functionHosts,
} from "../../../../supabase/functions/_shared/push-endpoints.ts";
import { isAllowedPushEndpoint, PUSH_HOST_SUFFIXES } from "./endpoints";
import { deletePushSubscription, readJsonBody, savePushSubscription, type PushDb } from "./server";
import {
  MAX_SUBSCRIPTIONS_PER_USER,
  pushSubscriptionSchema,
  pushUnsubscribeSchema,
} from "./subscription";

const ME = "00000000-0000-4000-8000-000000000002";
const P256DH = "B".repeat(87);
const AUTH = "a".repeat(22);
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc";
const input = { endpoint: ENDPOINT, keys: { p256dh: P256DH, auth: AUTH } };

interface Call {
  op: "select" | "insert" | "delete";
  columns?: string;
  row?: Record<string, unknown>;
  filters: { kind: string; column: string; value: unknown }[];
  order?: string;
}

/** Answers each finished query from `respond`, and records it. */
function fakeDb(
  respond: (call: Call) => {
    data?: unknown;
    error?: { message: string; code?: string } | null;
  } = () => ({}),
) {
  const calls: Call[] = [];
  const result = (call: Call) => {
    calls.push({ ...call, filters: [...call.filters] });
    const answer = respond(call);
    return Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null });
  };
  const db: PushDb = {
    from: () => ({
      select(columns) {
        const call: Call = { op: "select", columns, filters: [] };
        const query: ReturnType<ReturnType<PushDb["from"]>["select"]> = {
          eq: (column, value) => (call.filters.push({ kind: "eq", column, value }), query),
          in: (column, value) => (call.filters.push({ kind: "in", column, value }), query),
          order: (column) => ((call.order = column), query),
          maybeSingle: () => result(call),
          then: (resolve, reject) => result(call).then(resolve, reject),
        };
        return query;
      },
      insert: (row) => result({ op: "insert", row, filters: [] }),
      delete() {
        const call: Call = { op: "delete", filters: [] };
        const query: ReturnType<ReturnType<PushDb["from"]>["delete"]> = {
          eq: (column, value) => (call.filters.push({ kind: "eq", column, value }), query),
          in: (column, value) => (call.filters.push({ kind: "in", column, value }), query),
          order: () => query,
          maybeSingle: () => result(call),
          then: (resolve, reject) => result(call).then(resolve, reject),
        };
        return query;
      },
    }),
  };
  return { db, calls };
}

describe("savePushSubscription", () => {
  it("stores a new subscription for the caller, with the contract's columns", async () => {
    const { db, calls } = fakeDb();
    expect(await savePushSubscription(db, ME, input, "Mozilla/5.0 (Android)")).toBe("saved");
    const insert = calls.find((c) => c.op === "insert");
    expect(insert?.row).toEqual({
      user_id: ME,
      kind: "webpush",
      endpoint: ENDPOINT,
      p256dh: P256DH,
      auth: AUTH,
      user_agent: "Mozilla/5.0 (Android)",
    });
  });

  it("names the caller in every query, so another account's rows can never be read, replaced or pruned", async () => {
    const rows = Array.from({ length: MAX_SUBSCRIPTIONS_PER_USER + 1 }, (_, i) => ({
      id: `row${i}`,
    }));
    const { db, calls } = fakeDb((call) => {
      if (call.op === "select" && call.columns === "id, p256dh, auth")
        return { data: { id: "row1", p256dh: "OLD", auth: "OLD" } };
      if (call.op === "select") return { data: rows };
      return {};
    });
    await savePushSubscription(db, ME, input, null);
    const queries = calls.filter((c) => c.op !== "insert");
    expect(queries.map((c) => c.op)).toEqual(["select", "delete", "select", "delete"]);
    for (const query of queries) {
      expect(query.filters, `${query.op} ${query.columns ?? ""}`).toContainEqual({
        kind: "eq",
        column: "user_id",
        value: ME,
      });
    }
  });

  it("does not write anything when the same subscription is already saved", async () => {
    const { db, calls } = fakeDb((call) =>
      call.op === "select" && call.columns === "id, p256dh, auth"
        ? { data: { id: "row1", p256dh: P256DH, auth: AUTH } }
        : {},
    );
    expect(await savePushSubscription(db, ME, input, null)).toBe("exists");
    expect(calls.map((c) => c.op)).toEqual(["select"]);
  });

  it("replaces a row whose keys changed for the same endpoint", async () => {
    const { db, calls } = fakeDb((call) =>
      call.op === "select" && call.columns === "id, p256dh, auth"
        ? { data: { id: "row1", p256dh: "OLD", auth: "OLD" } }
        : {},
    );
    expect(await savePushSubscription(db, ME, input, null)).toBe("saved");
    const ops = calls.map((c) => c.op);
    expect(ops.indexOf("delete")).toBeLessThan(ops.indexOf("insert"));
    expect(calls.find((c) => c.op === "delete")?.filters).toEqual([
      { kind: "eq", column: "id", value: "row1" },
      { kind: "eq", column: "user_id", value: ME },
    ]);
  });

  it("reports a conflict when the endpoint belongs to another account on a shared device", async () => {
    const { db } = fakeDb((call) =>
      call.op === "insert" ? { error: { message: "duplicate key", code: "23505" } } : {},
    );
    expect(await savePushSubscription(db, ME, input, null)).toBe("conflict");
  });

  it("keeps at most the newest subscriptions per account", async () => {
    const rows = Array.from({ length: MAX_SUBSCRIPTIONS_PER_USER + 3 }, (_, i) => ({
      id: `row${i}`,
    }));
    const { db, calls } = fakeDb((call) =>
      call.op === "select" && call.columns === "id" ? { data: rows } : {},
    );
    await savePushSubscription(db, ME, input, null);
    const prune = calls.filter((c) => c.op === "delete").at(-1);
    expect(prune?.filters).toEqual([
      { kind: "in", column: "id", value: ["row10", "row11", "row12"] },
      { kind: "eq", column: "user_id", value: ME },
    ]);
    expect(calls.find((c) => c.columns === "id")?.order).toBe("created_at");
  });

  it("does not prune when the account is under the limit", async () => {
    const { db, calls } = fakeDb((call) =>
      call.columns === "id" ? { data: [{ id: "row0" }] } : {},
    );
    await savePushSubscription(db, ME, input, null);
    expect(calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("truncates a very long user agent and tolerates none", async () => {
    const long = fakeDb();
    await savePushSubscription(long.db, ME, input, "x".repeat(1000));
    expect((long.calls.find((c) => c.op === "insert")?.row?.user_agent as string).length).toBe(256);
    const none = fakeDb();
    await savePushSubscription(none.db, ME, input, null);
    expect(none.calls.find((c) => c.op === "insert")?.row?.user_agent).toBeNull();
  });

  it("throws on other database errors, naming the operation and code only", async () => {
    const { db } = fakeDb((call) =>
      call.op === "insert" ? { error: { message: "secret detail", code: "42501" } } : {},
    );
    await expect(savePushSubscription(db, ME, input, null)).rejects.toThrow(
      "push_subscriptions insert failed: 42501",
    );
  });
});

describe("deletePushSubscription", () => {
  it("deletes only the caller's row for that endpoint", async () => {
    const { db, calls } = fakeDb();
    await deletePushSubscription(db, ME, ENDPOINT);
    expect(calls[0]).toMatchObject({
      op: "delete",
      filters: [
        { kind: "eq", column: "endpoint", value: ENDPOINT },
        { kind: "eq", column: "user_id", value: ME },
      ],
    });
  });

  it("surfaces database errors", async () => {
    const { db } = fakeDb(() => ({ error: { message: "nope", code: "XX000" } }));
    await expect(deletePushSubscription(db, ME, ENDPOINT)).rejects.toThrow("XX000");
  });
});

describe("readJsonBody (cross-site request protection)", () => {
  const request = (headers: Record<string, string>, body = "{}") =>
    new Request("https://mahol.test/api/push/subscription", { method: "POST", headers, body });
  const json = { "content-type": "application/json" };

  it("accepts a same-origin JSON request", async () => {
    expect(
      await readJsonBody(request({ ...json, origin: "https://mahol.test" }, '{"a":1}')),
    ).toEqual({
      ok: true,
      body: { a: 1 },
    });
    // Service workers and server-side callers may send no Origin header at all.
    expect((await readJsonBody(request(json))).ok).toBe(true);
    expect((await readJsonBody(request({ ...json, "sec-fetch-site": "same-origin" }))).ok).toBe(
      true,
    );
  });

  it("refuses requests from another origin or site", async () => {
    for (const headers of [
      { ...json, origin: "https://evil.example" },
      { ...json, origin: "null" },
      { ...json, "sec-fetch-site": "cross-site" },
      { ...json, "sec-fetch-site": "same-site" },
    ]) {
      expect(await readJsonBody(request(headers))).toMatchObject({ ok: false, status: 403 });
    }
  });

  it("refuses anything that is not JSON, including the types a cross-site form can send", async () => {
    for (const type of [
      "text/plain",
      "application/x-www-form-urlencoded",
      "multipart/form-data; boundary=x",
      "",
    ]) {
      expect(await readJsonBody(request(type ? { "content-type": type } : {}))).toMatchObject({
        ok: false,
        status: 415,
      });
    }
  });

  it("refuses oversized and malformed bodies", async () => {
    expect(await readJsonBody(request(json, "x".repeat(5000)))).toMatchObject({
      ok: false,
      status: 413,
    });
    expect(await readJsonBody(request(json, "{oops"))).toMatchObject({ ok: false, status: 400 });
  });
});

describe("subscription validation", () => {
  it("accepts what PushSubscription.toJSON() produces for real push services", () => {
    for (const endpoint of [
      "https://fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com/wp/xyz",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
      "https://web.push.apple.com/Qxyz",
    ]) {
      expect(pushSubscriptionSchema.safeParse({ ...input, endpoint }).success, endpoint).toBe(true);
    }
  });

  it("rejects endpoints that are not push services (the server posts to these)", () => {
    for (const endpoint of [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://fcm.googleapis.com.evil.example/x",
      "https://evilfcm.googleapis.com.example/x",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://169.254.169.254/latest/meta-data",
      "https://localhost/x",
      "ftp://fcm.googleapis.com/x",
      "not a url",
      "",
    ]) {
      expect(pushSubscriptionSchema.safeParse({ ...input, endpoint }).success, endpoint).toBe(
        false,
      );
    }
  });

  it("rejects malformed keys and extra-long endpoints", () => {
    expect(
      pushSubscriptionSchema.safeParse({ ...input, keys: { p256dh: "short", auth: AUTH } }).success,
    ).toBe(false);
    expect(
      pushSubscriptionSchema.safeParse({ ...input, keys: { p256dh: P256DH, auth: "!!" } }).success,
    ).toBe(false);
    expect(pushSubscriptionSchema.safeParse({ endpoint: ENDPOINT }).success).toBe(false);
    expect(
      pushSubscriptionSchema.safeParse({ ...input, endpoint: `${ENDPOINT}/${"a".repeat(3000)}` })
        .success,
    ).toBe(false);
    expect(pushUnsubscribeSchema.safeParse({}).success).toBe(false);
    expect(pushUnsubscribeSchema.safeParse({ endpoint: ENDPOINT }).success).toBe(true);
  });

  it("uses the same allow-list as the notify function", () => {
    expect([...PUSH_HOST_SUFFIXES]).toEqual([...functionHosts]);
    for (const endpoint of [
      ENDPOINT,
      "https://169.254.169.254/x",
      "http://fcm.googleapis.com/x",
      "https://web.push.apple.com/x",
      "bad",
    ]) {
      expect(isAllowedPushEndpoint(endpoint), endpoint).toBe(functionAllows(endpoint));
    }
  });
});
