import { describe, expect, it, vi } from "vitest";
import {
  BATCH_SIZE,
  BUCKETS,
  createPurgeHandler,
  MAX_BATCHES,
  runPurge,
  type PurgeDeps,
  type PurgeStorage,
  type PurgeStore,
  type QueuedDeletion,
} from "../../../../supabase/functions/purge-verifications/handler.ts";
import {
  createPurgeStorage,
  createPurgeStore,
  type RpcClient,
  type StorageClient,
} from "../../../../supabase/functions/purge-verifications/store.ts";
import { captureLogs } from "../notify/fixtures";

const SECRET = "ab01".repeat(8);
const USER = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";

const rows = (count: number, from = 1): QueuedDeletion[] =>
  Array.from({ length: count }, (_, i) => ({
    id: from + i,
    name: `${USER}/file-${from + i}.jpg`,
  }));

/** An in-memory queue: claim hands out what is left of a bucket, complete records what was confirmed. */
function memory(
  queue: QueuedDeletion[],
  options: { failRemoveAt?: number[]; covers?: QueuedDeletion[] } = {},
) {
  const pending = [...queue];
  const covers = [...(options.covers ?? [])];
  const claims: { bucket: string; limit: number }[] = [];
  const removed: string[][] = [];
  const completed: (number | string)[] = [];
  let removeCalls = 0;
  const store: PurgeStore = {
    async claim(bucket, limit) {
      claims.push({ bucket, limit });
      return (bucket === "plan-covers" ? covers : pending).splice(0, limit);
    },
    async complete(ids) {
      completed.push(...ids);
      return ids.length;
    },
  };
  const storage: PurgeStorage = {
    async remove(bucket, names) {
      removeCalls += 1;
      expect(BUCKETS).toContain(bucket);
      if (options.failRemoveAt?.includes(removeCalls)) throw new Error("storage down");
      removed.push(names);
    },
  };
  return { store, storage, claims, removed, completed, pending };
}

function setup(
  queue: QueuedDeletion[],
  options?: { failRemoveAt?: number[]; secret?: string | null; covers?: QueuedDeletion[] },
) {
  const mem = memory(queue, options);
  const logs = captureLogs();
  const deps: PurgeDeps = {
    secret: options?.secret === null ? undefined : (options?.secret ?? SECRET),
    store: mem.store,
    storage: mem.storage,
    log: logs.log,
  };
  const handler = createPurgeHandler(deps);
  const call = (init: RequestInit = {}) =>
    handler(
      new Request("https://x.supabase.co/functions/v1/purge-verifications", {
        method: "POST",
        headers: { "x-purge-secret": SECRET },
        ...init,
      }),
    );
  return { ...mem, ...logs, deps, call };
}

describe("runPurge", () => {
  it("claims the verification bucket, removes the objects, then marks exactly those rows done", async () => {
    const { deps, claims, removed, completed } = setup(rows(3));
    expect(await runPurge(deps)).toEqual({ batches: 1, claimed: 3, removed: 3, failed: 0 });
    expect(claims).toEqual([
      { bucket: "host-verifications", limit: BATCH_SIZE },
      { bucket: "plan-covers", limit: BATCH_SIZE },
    ]);
    expect(removed).toEqual([rows(3).map((row) => row.name)]);
    expect(completed).toEqual([1, 2, 3]);
  });

  it("then empties the queue of cover photos kept for a report", async () => {
    const { deps, claims, removed, completed } = setup(rows(BATCH_SIZE), { covers: rows(2, 900) });
    expect(await runPurge(deps)).toEqual({
      batches: 2,
      claimed: BATCH_SIZE + 2,
      removed: BATCH_SIZE + 2,
      failed: 0,
    });
    expect(claims.map((c) => c.bucket)).toEqual([
      "host-verifications",
      "host-verifications",
      "plan-covers",
    ]);
    expect(removed[1]).toEqual(rows(2, 900).map((row) => row.name));
    expect(completed.slice(-2)).toEqual([900, 901]);
  });

  it("does nothing when the queue is empty", async () => {
    const { deps, removed, completed } = setup([]);
    expect(await runPurge(deps)).toEqual({ batches: 0, claimed: 0, removed: 0, failed: 0 });
    expect(removed).toEqual([]);
    expect(completed).toEqual([]);
  });

  it("keeps going while batches are full, one Storage request per batch", async () => {
    const { deps, removed, claims } = setup(rows(BATCH_SIZE * 2 + 5));
    const result = await runPurge(deps);
    expect(result).toMatchObject({
      batches: 3,
      claimed: BATCH_SIZE * 2 + 5,
      removed: BATCH_SIZE * 2 + 5,
    });
    expect(removed.map((names) => names.length)).toEqual([BATCH_SIZE, BATCH_SIZE, 5]);
    // The short batch ended this bucket without a pointless extra claim.
    expect(claims.filter((c) => c.bucket === "host-verifications")).toHaveLength(3);
  });

  it("stops after MAX_BATCHES so one call stays within the function's time limit", async () => {
    const { deps, pending } = setup(rows(BATCH_SIZE * (MAX_BATCHES + 2)));
    const result = await runPurge(deps);
    expect(result.batches).toBe(MAX_BATCHES);
    expect(pending).toHaveLength(BATCH_SIZE * 2); // left for the next hourly run
  });

  it("does not mark a batch done when Storage failed, and claims no more (attempts are not burned)", async () => {
    const { deps, completed, claims, lines } = setup(rows(BATCH_SIZE * 2), { failRemoveAt: [1] });
    const result = await runPurge(deps);
    expect(result).toEqual({ batches: 1, claimed: BATCH_SIZE, removed: 0, failed: BATCH_SIZE });
    expect(completed).toEqual([]);
    expect(claims).toHaveLength(1);
    expect(lines.find((line) => line.msg === "purge.failed")).toMatchObject({
      level: "error",
      objects: BATCH_SIZE,
    });
    expect(lines.at(-1)).toMatchObject({
      level: "warn",
      msg: "purge.completed",
      failed: BATCH_SIZE,
    });
  });

  it("keeps what an earlier batch already finished when a later batch fails", async () => {
    const { deps, completed } = setup(rows(BATCH_SIZE * 2), { failRemoveAt: [2] });
    const result = await runPurge(deps);
    expect(result).toEqual({
      batches: 2,
      claimed: BATCH_SIZE * 2,
      removed: BATCH_SIZE,
      failed: BATCH_SIZE,
    });
    expect(completed).toHaveLength(BATCH_SIZE);
  });

  it("logs counts only: object names contain user ids", async () => {
    const { deps, lines } = setup(rows(2), { failRemoveAt: [1] });
    await runPurge(deps);
    const text = JSON.stringify(lines);
    expect(text).not.toContain(USER);
    expect(text).not.toContain(".jpg");
  });
});

describe("createPurgeHandler", () => {
  it("runs the purge and reports the counts for a correct secret", async () => {
    const { call, removed } = setup(rows(2));
    const response = await call();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ batches: 1, claimed: 2, removed: 2, failed: 0 });
    expect(removed).toHaveLength(1);
  });

  it("answers 401 to a missing or wrong secret before touching the queue", async () => {
    const attempts: Record<string, string>[] = [
      {},
      { "x-purge-secret": "nope" },
      { "x-purge-secret": "" },
      { "x-notify-secret": SECRET },
    ];
    for (const headers of attempts) {
      const { call, claims, lines } = setup(rows(1));
      const response = await call({ headers });
      expect(response.status, JSON.stringify(headers)).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
      expect(claims).toEqual([]);
      expect(lines.at(-1)).toMatchObject({ level: "warn", msg: "purge.unauthorized" });
    }
  });

  it("fails closed with 503 when PURGE_SECRET is not configured, even if a header is sent", async () => {
    const { call, claims, lines } = setup(rows(1), { secret: null });
    const attempts: Record<string, string>[] = [
      { "x-purge-secret": SECRET },
      { "x-purge-secret": "" },
      {},
    ];
    for (const headers of attempts) {
      const response = await call({ headers });
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "not_configured" });
    }
    expect(claims).toEqual([]);
    expect(lines.at(-1)).toMatchObject({ level: "error", msg: "purge.misconfigured" });
  });

  it("only accepts POST", async () => {
    for (const method of ["GET", "PUT", "DELETE", "PATCH"]) {
      const { call, claims } = setup(rows(1));
      const response = await call({ method, headers: { "x-purge-secret": SECRET } });
      expect(response.status, method).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
      expect(claims).toEqual([]);
    }
  });

  it("answers 500 without details when the database cannot be reached, and logs what failed", async () => {
    const { deps, lines } = setup([]);
    const failing = createPurgeHandler({
      ...deps,
      store: {
        // What createPurgeStore throws: the operation and the database code, nothing else.
        claim: () => Promise.reject(new Error("claim_storage_deletions failed: 08006")),
        complete: async () => 0,
      },
    });
    const response = await failing(
      new Request("https://x.supabase.co/f", {
        method: "POST",
        headers: { "x-purge-secret": SECRET },
      }),
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "internal_error" });
    expect(lines.at(-1)).toMatchObject({ level: "error", msg: "purge.error" });
    expect(String(lines.at(-1)?.error)).toContain("claim_storage_deletions failed: 08006");
    expect(JSON.stringify(lines)).not.toContain(SECRET);
  });
});

describe("Supabase-backed adapters", () => {
  const rpcClient = (
    answer: (
      fn: string,
      args: Record<string, unknown>,
    ) => { data?: unknown; error?: { message: string; code?: string } | null },
  ) => {
    const calls: { fn: string; args: Record<string, unknown> }[] = [];
    const client: RpcClient = {
      rpc: (fn, args) => {
        calls.push({ fn, args });
        const reply = answer(fn, args);
        return Promise.resolve({ data: reply.data ?? null, error: reply.error ?? null });
      },
    };
    return { client, calls };
  };

  it("claims through claim_storage_deletions and renames the columns", async () => {
    const { client, calls } = rpcClient(() => ({
      data: [
        { id: 7, object_name: `${USER}/a.jpg` },
        { id: "8", object_name: `${USER}/b.jpg` },
      ],
    }));
    expect(await createPurgeStore(client).claim("host-verifications", 100)).toEqual([
      { id: 7, name: `${USER}/a.jpg` },
      { id: "8", name: `${USER}/b.jpg` },
    ]);
    expect(calls).toEqual([
      { fn: "claim_storage_deletions", args: { p_bucket: "host-verifications", p_limit: 100 } },
    ]);
  });

  it("treats an empty or odd answer as no rows", async () => {
    for (const data of [null, [], {}, "x"]) {
      const { client } = rpcClient(() => ({ data }));
      expect(await createPurgeStore(client).claim("host-verifications", 1)).toEqual([]);
    }
  });

  it("completes through complete_storage_deletions and returns the count; no ids, no call", async () => {
    const { client, calls } = rpcClient(() => ({ data: 2 }));
    const store = createPurgeStore(client);
    expect(await store.complete([1, 2])).toBe(2);
    expect(calls).toEqual([{ fn: "complete_storage_deletions", args: { p_ids: [1, 2] } }]);
    expect(await store.complete([])).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it("names the operation and the database code only when the database refuses", async () => {
    const { client } = rpcClient(() => ({
      error: { message: `permission denied for ${USER}/a.jpg`, code: "42501" },
    }));
    const store = createPurgeStore(client);
    await expect(store.claim("host-verifications", 1)).rejects.toThrow(
      "claim_storage_deletions failed: 42501",
    );
    await expect(store.complete([1])).rejects.toThrow("complete_storage_deletions failed: 42501");
    await expect(store.claim("host-verifications", 1)).rejects.not.toThrow(USER);
  });

  it("removes objects through the Storage API and keeps its message out of the error", async () => {
    const remove = vi.fn(async () => ({ data: [], error: null }));
    const client: StorageClient = { storage: { from: vi.fn(() => ({ remove })) } };
    await createPurgeStorage(client).remove("host-verifications", ["a", "b"]);
    expect(client.storage.from).toHaveBeenCalledWith("host-verifications");
    expect(remove).toHaveBeenCalledWith(["a", "b"]);

    const failing: StorageClient = {
      storage: {
        from: () => ({
          remove: async () => ({ data: null, error: { message: `cannot delete ${USER}/a.jpg` } }),
        }),
      },
    };
    const error = await createPurgeStorage(failing)
      .remove("host-verifications", ["a"])
      .catch((e: Error) => e);
    expect((error as Error).message).toBe("storage remove failed");
  });
});
