import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  isAllowedPushEndpoint as functionAllows,
  PUSH_ENDPOINT_PATTERN as functionPattern,
} from "../../../../supabase/functions/_shared/push-endpoints.ts";
import { isAllowedPushEndpoint, PUSH_ENDPOINT_PATTERN } from "./endpoints";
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
  op: "rpc" | "select" | "delete";
  fn?: string;
  args?: Record<string, unknown>;
  columns?: string;
  filters: { kind: string; column: string; value: unknown }[];
  order?: { column: string; ascending?: boolean };
}
interface Answer {
  data?: unknown;
  error?: { message: string; code?: string } | null;
}

const ROW = { id: "sub1", user_id: ME, endpoint: ENDPOINT, kind: "webpush" };
/** What PostgREST answers when a function raises `raise exception 'endpoint_taken' using errcode = '42501'`. */
const endpointTaken = { error: { message: "endpoint_taken", code: "42501" } };
const uniqueViolation = {
  error: {
    message: 'duplicate key value violates unique constraint "push_subscriptions_endpoint_key"',
    code: "23505",
  },
};
const tooMany = { error: { message: "too_many_subscriptions", code: "P0001" } };

/**
 * A stand-in for the typed Supabase client: records every RPC and table query, and answers each
 * from `respond` (default: the RPC returns a row, queries return nothing).
 */
function fakeDb(respond: (call: Call) => Answer = () => ({})) {
  const calls: Call[] = [];
  const answer = (call: Call): Promise<{ data: unknown; error: unknown }> => {
    calls.push({ ...call, filters: [...call.filters] });
    const reply = respond(call);
    const fallback = call.op === "rpc" ? ROW : null;
    return Promise.resolve({ data: reply.data ?? fallback, error: reply.error ?? null });
  };
  const builder = (call: Call) => {
    const query: Record<string, unknown> = {
      eq: (column: string, value: unknown) => (
        call.filters.push({ kind: "eq", column, value }),
        query
      ),
      in: (column: string, value: unknown) => (
        call.filters.push({ kind: "in", column, value }),
        query
      ),
      order: (column: string, options?: { ascending?: boolean }) => (
        (call.order = { column, ...options }),
        query
      ),
      then: (resolve: never, reject: never) =>
        (answer(call) as Promise<unknown>).then(resolve, reject),
    };
    return query;
  };
  const db = {
    rpc: (fn: string, args: Record<string, unknown>) =>
      answer({ op: "rpc", fn, args, filters: [] }),
    from: () => ({
      select: (columns: string) => builder({ op: "select", columns, filters: [] }),
      delete: () => builder({ op: "delete", filters: [] }),
    }),
  } as unknown as PushDb;
  return { db, calls };
}

describe("savePushSubscription", () => {
  it("claims the subscription for the caller through claim_push_subscription", async () => {
    const { db, calls } = fakeDb();
    expect(await savePushSubscription(db, ME, input, "Mozilla/5.0 (Android)")).toBe("saved");
    expect(calls[0]).toEqual({
      op: "rpc",
      fn: "claim_push_subscription",
      args: {
        p_endpoint: ENDPOINT,
        p_p256dh: P256DH,
        p_auth: AUTH,
        p_user_agent: "Mozilla/5.0 (Android)",
      },
      filters: [],
    });
  });

  it("looks nothing up first: the database function decides whether to insert, refresh or take over", async () => {
    const { db, calls } = fakeDb();
    await savePushSubscription(db, ME, input, null);
    expect(calls.filter((c) => c.op === "select" && c.columns !== "id")).toEqual([]);
    expect(calls[0]?.op).toBe("rpc");
  });

  it("omits the user agent when there is none and caps a very long one at 512", async () => {
    const none = fakeDb();
    await savePushSubscription(none.db, ME, input, null);
    expect(none.calls[0]?.args).not.toHaveProperty("p_user_agent");
    const long = fakeDb();
    await savePushSubscription(long.db, ME, input, "x".repeat(1000));
    expect((long.calls[0]?.args?.p_user_agent as string).length).toBe(512);
  });

  it("keeps at most the newest subscriptions per account, scoped to the caller's Web Push rows", async () => {
    const rows = Array.from({ length: MAX_SUBSCRIPTIONS_PER_USER + 3 }, (_, i) => ({
      id: `row${i}`,
    }));
    const { db, calls } = fakeDb((call) => (call.op === "select" ? { data: rows } : {}));
    await savePushSubscription(db, ME, input, null);

    const list = calls.find((c) => c.op === "select");
    expect(list?.columns).toBe("id");
    expect(list?.filters).toEqual([
      { kind: "eq", column: "user_id", value: ME },
      { kind: "eq", column: "kind", value: "webpush" },
    ]);
    // last_seen_at, not created_at: claiming refreshes it, so the subscription just saved is newest.
    expect(list?.order).toEqual({ column: "last_seen_at", ascending: false });
    expect(calls.find((c) => c.op === "delete")?.filters).toEqual([
      { kind: "in", column: "id", value: ["row10", "row11", "row12"] },
      { kind: "eq", column: "user_id", value: ME },
    ]);
  });

  it("does not delete anything when the account is under the limit", async () => {
    const { db, calls } = fakeDb((call) =>
      call.op === "select" ? { data: [{ id: "row0" }] } : {},
    );
    expect(await savePushSubscription(db, ME, input, null)).toBe("saved");
    expect(calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("reports a conflict, and prunes nothing, when the endpoint belongs to another account", async () => {
    const { db, calls } = fakeDb((call) => (call.op === "rpc" ? endpointTaken : {}));
    expect(await savePushSubscription(db, ME, input, null)).toBe("conflict");
    expect(calls.map((c) => c.op)).toEqual(["rpc"]);
  });

  it("asks again after losing a race to insert the same new endpoint (23505)", async () => {
    let rpcs = 0;
    const { db, calls } = fakeDb((call) =>
      call.op === "rpc" && ++rpcs === 1 ? uniqueViolation : {},
    );
    expect(await savePushSubscription(db, ME, input, null)).toBe("saved");
    expect(calls.filter((c) => c.op === "rpc")).toHaveLength(2);
  });

  it("gives up with a conflict when the race keeps happening, and after a race still honours endpoint_taken", async () => {
    const stuck = fakeDb((call) => (call.op === "rpc" ? uniqueViolation : {}));
    expect(await savePushSubscription(stuck.db, ME, input, null)).toBe("conflict");
    expect(stuck.calls.filter((c) => c.op === "rpc")).toHaveLength(2);

    let rpcs = 0;
    const taken = fakeDb((call) =>
      call.op === "rpc" ? (++rpcs === 1 ? uniqueViolation : endpointTaken) : {},
    );
    expect(await savePushSubscription(taken.db, ME, input, null)).toBe("conflict");
  });

  it("makes room once when the account is at the database limit, then retries", async () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ id: `row${i}` }));
    let rpcs = 0;
    const { db, calls } = fakeDb((call) => {
      if (call.op === "rpc") return ++rpcs === 1 ? tooMany : {};
      return call.op === "select" ? { data: rows } : {};
    });
    expect(await savePushSubscription(db, ME, input, null)).toBe("saved");
    const firstDelete = calls.find((c) => c.op === "delete");
    // keeps MAX - 1 so the new row fits
    expect((firstDelete?.filters[0]?.value as string[]).length).toBe(
      12 - (MAX_SUBSCRIPTIONS_PER_USER - 1),
    );
    expect(calls.filter((c) => c.op === "rpc")).toHaveLength(2);
  });

  it("throws the database error when making room does not help", async () => {
    const { db } = fakeDb((call) => (call.op === "rpc" ? tooMany : {}));
    await expect(savePushSubscription(db, ME, input, null)).rejects.toMatchObject({
      name: "MaholDbError",
      code: "too_many_subscriptions",
    });
  });

  it("throws other database errors as MaholDbError, naming only the code", async () => {
    const { db } = fakeDb((call) =>
      call.op === "rpc" ? { error: { message: "account_inactive", code: "42501" } } : {},
    );
    await expect(savePushSubscription(db, ME, input, null)).rejects.toMatchObject({
      name: "MaholDbError",
      code: "account_inactive",
    });
  });

  it("does not hide a failure to list or prune, and names the operation and code only", async () => {
    const listFails = fakeDb((call) =>
      call.op === "select" ? { error: { message: "secret detail", code: "XX000" } } : {},
    );
    await expect(savePushSubscription(listFails.db, ME, input, null)).rejects.toThrow(
      "push_subscriptions list failed: XX000",
    );
    const rows = Array.from({ length: 11 }, (_, i) => ({ id: `row${i}` }));
    const pruneFails = fakeDb((call) =>
      call.op === "select"
        ? { data: rows }
        : call.op === "delete"
          ? { error: { message: "secret detail", code: "42501" } }
          : {},
    );
    await expect(savePushSubscription(pruneFails.db, ME, input, null)).rejects.toThrow(
      "push_subscriptions prune failed: 42501",
    );
  });

  it("lets a network failure propagate untouched", async () => {
    const { db } = fakeDb();
    (db as unknown as { rpc: () => Promise<never> }).rpc = () =>
      Promise.reject(new TypeError("fetch failed"));
    await expect(savePushSubscription(db, ME, input, null)).rejects.toThrow("fetch failed");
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

  it("uses the database's own allow-list: the same pattern as the CHECK constraint, character for character", () => {
    const migration = readFileSync(
      new URL(
        "../../../../supabase/migrations/20261219100100_p2_notifications.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const sql = /endpoint ~ '([^']+)'/.exec(migration)?.[1];
    expect(sql, "push_subscriptions_webpush_shape regex found in the migration").toBeDefined();
    // JS escapes "/" in a regex literal's source; the SQL string does not.
    const unescape = (pattern: RegExp) => pattern.source.replaceAll("\\/", "/");
    expect(unescape(PUSH_ENDPOINT_PATTERN)).toBe(sql);
    expect(unescape(functionPattern)).toBe(sql);

    // And the same answers for hosts on both sides of every rule.
    const database = new RegExp(sql as string);
    for (const endpoint of [
      ENDPOINT,
      "https://fcm.googleapis.com/",
      "https://fcm.googleapis.com",
      "https://fcm.googleapis.com.evil.example/x",
      "https://sub.fcm.googleapis.com/x",
      "https://updates.push.services.mozilla.com/wpush/v2/abc",
      "https://push.services.mozilla.com/x",
      "https://evil.push.services.mozilla.com/x",
      "https://wns2-par02p.notify.windows.com/w/?token=abc",
      "https://notify.windows.com/w/x",
      "https://a.b.notify.windows.com/x",
      "https://web.push.apple.com/Qxyz",
      "https://push.apple.com/x",
      "https://x.y.push.apple.com/x",
      "https://FCM.googleapis.com/x",
      "http://fcm.googleapis.com/x",
      "https://user:pw@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://169.254.169.254/x",
      "bad",
      "",
    ]) {
      expect(isAllowedPushEndpoint(endpoint), endpoint).toBe(database.test(endpoint));
      expect(functionAllows(endpoint), endpoint).toBe(database.test(endpoint));
    }
    expect(isAllowedPushEndpoint(undefined)).toBe(false);
    expect(isAllowedPushEndpoint(42)).toBe(false);
  });
});
