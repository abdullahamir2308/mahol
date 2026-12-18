/**
 * Server side of push subscriptions. Every query runs as the signed-in user (publishable key, RLS):
 * the push_subscriptions policies let an owner insert, select and delete only their own rows. The
 * service-role key is used by the notify Edge Function and nowhere in the web app.
 */
import { MAX_SUBSCRIPTIONS_PER_USER, type PushSubscriptionInput } from "./subscription";

interface DbError {
  message: string;
  code?: string;
}
interface DbResult {
  data: unknown;
  error: DbError | null;
}
/** The slice of the supabase-js builder used here. TODO(W2.1 types): drop it for the generated types once push_subscriptions is in @mahol/db. */
interface DbQuery extends PromiseLike<DbResult> {
  eq(column: string, value: unknown): DbQuery;
  in(column: string, values: readonly unknown[]): DbQuery;
  order(column: string, options?: { ascending?: boolean }): DbQuery;
  maybeSingle(): PromiseLike<DbResult>;
}
interface DbTable {
  select(columns: string): DbQuery;
  insert(row: Record<string, unknown>): PromiseLike<DbResult>;
  delete(): DbQuery;
}
export interface PushDb {
  from(table: "push_subscriptions"): DbTable;
}

export type SaveResult = "saved" | "exists" | "conflict";

function fail(operation: string, error: DbError): never {
  throw new Error(`push_subscriptions ${operation} failed: ${error.code ?? error.message}`);
}

/**
 * Stores this browser's subscription for `userId`.
 *  saved     new row
 *  exists    the same subscription is already stored
 *  conflict  the endpoint belongs to another account (same browser, someone else signed in before).
 *            RLS hides that row, so the caller must create a fresh subscription instead.
 */
export async function savePushSubscription(
  db: PushDb,
  userId: string,
  input: PushSubscriptionInput,
  userAgent: string | null,
): Promise<SaveResult> {
  const table = db.from("push_subscriptions");

  // Every query names the caller explicitly: RLS already limits rows to the owner, and this keeps the
  // code correct (and unit-testable) without it, e.g. if a policy is ever widened for support tooling.
  const found = await table
    .select("id, p256dh, auth")
    .eq("endpoint", input.endpoint)
    .eq("user_id", userId)
    .maybeSingle();
  if (found.error) fail("select", found.error);
  const row = found.data as { id: string; p256dh: string; auth: string } | null;
  if (row) {
    if (row.p256dh === input.keys.p256dh && row.auth === input.keys.auth) return "exists";
    // Same endpoint, new keys (the browser re-subscribed): replace the row.
    const removed = await table.delete().eq("id", row.id).eq("user_id", userId);
    if (removed.error) fail("delete", removed.error);
  }

  const inserted = await table.insert({
    user_id: userId,
    kind: "webpush",
    endpoint: input.endpoint,
    p256dh: input.keys.p256dh,
    auth: input.keys.auth,
    user_agent: userAgent ? userAgent.slice(0, 256) : null,
  });
  if (inserted.error) {
    if (inserted.error.code === "23505") return "conflict"; // unique(endpoint) held by another account
    fail("insert", inserted.error);
  }

  // Keep the newest MAX_SUBSCRIPTIONS_PER_USER; dropping old ones also cleans up long-gone devices.
  const mine = await table
    .select("id")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (mine.error) fail("list", mine.error);
  const extra = (Array.isArray(mine.data) ? (mine.data as { id: string }[]) : [])
    .slice(MAX_SUBSCRIPTIONS_PER_USER)
    .map((r) => r.id);
  if (extra.length > 0) {
    const pruned = await table.delete().in("id", extra).eq("user_id", userId);
    if (pruned.error) fail("prune", pruned.error);
  }
  return "saved";
}

/** Removes this account's row for `endpoint`. Idempotent: unknown endpoints are fine. */
export async function deletePushSubscription(
  db: PushDb,
  userId: string,
  endpoint: string,
): Promise<void> {
  const result = await db
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", endpoint)
    .eq("user_id", userId);
  if (result.error) fail("delete", result.error);
}

const MAX_BODY_BYTES = 4096;

export type RequestCheck =
  { ok: true; body: unknown } | { ok: false; status: number; error: string };

/**
 * Guards a cookie-authenticated JSON endpoint against cross-site requests: the request must come
 * from this origin and carry application/json (which a cross-site form cannot send without a CORS
 * preflight we never answer). Without this a malicious page could register ITS push endpoint on a
 * signed-in user's account and read their notification text.
 */
export async function readJsonBody(request: Request): Promise<RequestCheck> {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return { ok: false, status: 403, error: "cross_origin" };
  }
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return { ok: false, status: 403, error: "cross_origin" };
  }
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return { ok: false, status: 415, error: "unsupported_media_type" };
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) return { ok: false, status: 413, error: "payload_too_large" };
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: "invalid_json" };
  }
}
