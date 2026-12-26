/**
 * purge-verifications: deletes files from Storage once the database has queued them
 * (private.storage_deletions): host-verification files (CNIC photos, selfies; private.purge_verification_files,
 * 30 days after a decision and for abandoned uploads), and cover photos that were kept only because their
 * plan was reported (private.purge_report_snapshots).
 *
 * pg_cron runs both SQL jobs hourly; when something is due it POSTs here through pg_net with the
 * header `x-purge-secret` (Vault `purge_secret`, the function secret PURGE_SECRET). This function
 * then claims a batch of queue rows through claim_storage_deletions (service role only), removes the
 * objects with the Storage API using the service key from ITS OWN environment (the database never
 * holds that key), and marks the rows done through complete_storage_deletions.
 *
 * Free of Deno and Supabase imports so it can be unit tested; index.ts wires it up.
 *
 * Failure handling: a batch whose removal fails is left claimed (the database already counted the
 * attempt) and is offered again after 50 minutes, up to 24 attempts. Rows are only marked done after
 * Storage confirmed the removal, so a crash in between at worst deletes twice, which is harmless.
 * Logs carry counts only: object names contain user ids.
 */
import { createLogger, describeError, type Logger } from "../_shared/log.ts";
import { timingSafeEqual } from "../_shared/timing-safe.ts";

/** The buckets the database queues files of, most sensitive first. */
export const BUCKETS = ["host-verifications", "plan-covers"] as const;
/** Objects per Storage request. */
export const BATCH_SIZE = 100;
/** Batches per invocation, all buckets together, so one call stays well inside the function's time limit (1000 objects). */
export const MAX_BATCHES = 10;

export interface QueuedDeletion {
  id: number | string;
  name: string;
}

/** The database side (claim_storage_deletions / complete_storage_deletions, service role only). */
export interface PurgeStore {
  claim(bucket: string, limit: number): Promise<QueuedDeletion[]>;
  complete(ids: (number | string)[]): Promise<number>;
}

/** The Storage API side. Throws when the request failed; a missing object is not a failure. */
export interface PurgeStorage {
  remove(bucket: string, names: string[]): Promise<void>;
}

export interface PurgeDeps {
  /** PURGE_SECRET; without it the function refuses every request. */
  secret?: string;
  store: PurgeStore;
  storage: PurgeStorage;
  log?: Logger;
}

export interface PurgeResult {
  batches: number;
  claimed: number;
  removed: number;
  /** Objects whose removal failed; they stay queued and are retried later. */
  failed: number;
}

export async function runPurge(deps: PurgeDeps): Promise<PurgeResult> {
  const log = deps.log ?? createLogger("purge-verifications");
  const result: PurgeResult = { batches: 0, claimed: 0, removed: 0, failed: 0 };

  // Moves on to the next bucket when a batch isn't full.
  const buckets = [...BUCKETS];
  while (buckets[0] && result.batches < MAX_BATCHES) {
    const bucket = buckets[0];
    const rows = await deps.store.claim(bucket, BATCH_SIZE);
    if (rows.length < BATCH_SIZE) buckets.shift();
    if (rows.length === 0) continue;
    result.batches++;
    result.claimed += rows.length;

    try {
      await deps.storage.remove(
        bucket,
        rows.map((row) => row.name),
      );
    } catch (error) {
      result.failed += rows.length;
      log.error("purge.failed", { bucket, batch: result.batches, objects: rows.length, error: describeError(error) });
      // Storage is struggling: do not claim more (that would burn attempts). The next run retries.
      break;
    }
    result.removed += await deps.store.complete(rows.map((row) => row.id));
  }

  const level = result.failed > 0 ? "warn" : "info";
  log[level]("purge.completed", { ...result });
  return result;
}

function json(status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

export function createPurgeHandler(deps: PurgeDeps): (request: Request) => Promise<Response> {
  const log = deps.log ?? createLogger("purge-verifications");
  return async (request) => {
    if (request.method !== "POST") return json(405, { error: "method_not_allowed" }, { allow: "POST" });
    // Fail closed: an unset secret must never mean "open".
    if (!deps.secret) {
      log.error("purge.misconfigured", { problem: "PURGE_SECRET is not set" });
      return json(503, { error: "not_configured" });
    }
    const presented = request.headers.get("x-purge-secret") ?? "";
    if (!(await timingSafeEqual(presented, deps.secret))) {
      log.warn("purge.unauthorized");
      return json(401, { error: "unauthorized" });
    }
    try {
      const result = await runPurge({ ...deps, log });
      return json(200, { ...result });
    } catch (error) {
      log.error("purge.error", { error: describeError(error) });
      return json(500, { error: "internal_error" });
    }
  };
}
