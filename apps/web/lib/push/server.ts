/**
 * Server side of push subscriptions. Every query runs as the signed-in user (publishable key, RLS);
 * the service-role key is used by the notify Edge Function and nowhere in the web app.
 *
 * Saving goes through the database function claim_push_subscription (W2.1, packages/db
 * `claimPushSubscription`): it upserts by endpoint, and moves an endpoint from another account only
 * when the caller presents that subscription's own p256dh and auth, which only the browser that holds
 * the subscription has (a shared device after switching accounts). Otherwise it raises `endpoint_taken`.
 */
import { claimPushSubscription, MaholDbError, type MaholClient } from "@mahol/db";
import { MAX_SUBSCRIPTIONS_PER_USER, type PushSubscriptionInput } from "./subscription";

/** The typed Supabase client of the signed-in user. Tests pass a fake cast to this type. */
export type PushDb = MaholClient;

export type SaveResult = "saved" | "conflict";

/** unique_violation: two requests inserted the same new endpoint at once and this one lost. */
const UNIQUE_VIOLATION = "23505";

/**
 * Stores this browser's subscription for `userId`.
 *  saved     the row now belongs to this account (new, refreshed, or taken over on a shared device)
 *  conflict  the endpoint belongs to another account and the keys do not prove it is the same
 *            browser subscription (`endpoint_taken`), or two requests kept racing on it. The
 *            caller must create a fresh subscription instead.
 */
export async function savePushSubscription(
  db: PushDb,
  userId: string,
  input: PushSubscriptionInput,
  userAgent: string | null,
): Promise<SaveResult> {
  const subscription = {
    endpoint: input.endpoint,
    p256dh: input.keys.p256dh,
    auth: input.keys.auth,
    userAgent,
  };

  let raced = false;
  let pruned = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await claimPushSubscription(db, subscription);
      await pruneOldSubscriptions(db, userId, MAX_SUBSCRIPTIONS_PER_USER);
      return "saved";
    } catch (error) {
      if (!(error instanceof MaholDbError)) throw error;
      if (error.code === "endpoint_taken") return "conflict";
      if (error.sqlState === UNIQUE_VIOLATION) {
        // The other request created the row first. Asking again takes the update path (same
        // account: refreshed; another account: endpoint_taken unless the keys match).
        if (raced) return "conflict";
        raced = true;
        continue;
      }
      if (error.code === "too_many_subscriptions" && !pruned) {
        // The database allows 20 per account (Web Push and mobile together). Make room, once.
        pruned = true;
        await pruneOldSubscriptions(db, userId, MAX_SUBSCRIPTIONS_PER_USER - 1);
        continue;
      }
      throw error;
    }
  }
  return "conflict";
}

/**
 * Keeps this account's newest `keep` Web Push subscriptions (by last_seen_at, which registering
 * refreshes); dropping old ones also cleans up long-gone devices. Mobile (expo) rows are not touched.
 */
async function pruneOldSubscriptions(db: PushDb, userId: string, keep: number): Promise<void> {
  const mine = await db
    .from("push_subscriptions")
    .select("id")
    .eq("user_id", userId)
    .eq("kind", "webpush")
    .order("last_seen_at", { ascending: false });
  if (mine.error) fail("list", mine.error);
  const extra = (mine.data ?? []).slice(keep).map((row) => row.id);
  if (extra.length === 0) return;
  const removed = await db
    .from("push_subscriptions")
    .delete()
    .in("id", extra)
    .eq("user_id", userId);
  if (removed.error) fail("prune", removed.error);
}

function fail(operation: string, error: { code?: string; message: string }): never {
  throw new Error(`push_subscriptions ${operation} failed: ${error.code ?? error.message}`);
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
