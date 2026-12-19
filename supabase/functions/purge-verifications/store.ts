/**
 * Supabase-backed halves of purge-verifications: the queue (two service-role-only SQL functions) and
 * the Storage API. Written against minimal structural types so unit tests can fake them; index.ts
 * passes a supabase-js client. The queue lives in the `private` schema, which the Data API does not
 * expose, hence the two functions in `public` (migration 20261219110000).
 */
import type { PurgeStorage, PurgeStore, QueuedDeletion } from "./handler.ts";

interface RpcResult {
  data: unknown;
  error: { message: string; code?: string } | null;
}
export interface RpcClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<RpcResult>;
}
export interface StorageClient {
  storage: {
    from(bucket: string): {
      remove(paths: string[]): PromiseLike<{ data: unknown; error: { message: string } | null }>;
    };
  };
}

/** Error text names the operation and the database code only (a message may quote object names). */
function fail(operation: string, error: { message: string; code?: string }): never {
  throw new Error(`${operation} failed: ${error.code ?? "error"}`);
}

export function createPurgeStore(client: RpcClient): PurgeStore {
  return {
    async claim(bucket, limit): Promise<QueuedDeletion[]> {
      const { data, error } = await client.rpc("claim_storage_deletions", {
        p_bucket: bucket,
        p_limit: limit,
      });
      if (error) fail("claim_storage_deletions", error);
      const rows = Array.isArray(data) ? (data as { id: number | string; object_name: string }[]) : [];
      return rows.map((row) => ({ id: row.id, name: row.object_name }));
    },
    async complete(ids) {
      if (ids.length === 0) return 0;
      const { data, error } = await client.rpc("complete_storage_deletions", { p_ids: ids });
      if (error) fail("complete_storage_deletions", error);
      return typeof data === "number" ? data : 0;
    },
  };
}

export function createPurgeStorage(client: StorageClient): PurgeStorage {
  return {
    async remove(bucket, names) {
      const { error } = await client.storage.from(bucket).remove(names);
      // Storage's own message can include object names; keep it out of the thrown text.
      if (error) throw new Error("storage remove failed");
    },
  };
}
