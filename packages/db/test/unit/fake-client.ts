import type { MaholClient } from '../../src/client';

export type Call = [method: string, ...args: unknown[]];

export interface FakeResult {
  data: unknown;
  error: { message: string; code?: string; details?: string | null } | null;
}

/** One recorded query chain (from(table) ... await). */
export interface RecordedQuery {
  table: string;
  calls: Call[];
}

/**
 * Minimal stand-in for the supabase-js query builder: records every chained call and resolves
 * with the next queued result for that table (or RPC name).
 */
export function createFakeClient(results: Record<string, FakeResult[]>) {
  const queries: RecordedQuery[] = [];
  const rpcCalls: { fn: string; args: unknown }[] = [];

  const next = (key: string): FakeResult => {
    const queue = results[key];
    const result = queue?.shift();
    if (!result) throw new Error(`fake client: no result queued for ${key}`);
    return result;
  };

  const builder = (table: string) => {
    const recorded: RecordedQuery = { table, calls: [] };
    queries.push(recorded);
    let settled: FakeResult | null = null;
    const resolve = () => (settled ??= next(table));
    const proxy: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'gte', 'lt', 'or', 'order', 'limit']) {
      proxy[method] = (...args: unknown[]) => {
        recorded.calls.push([method, ...args]);
        return proxy;
      };
    }
    proxy.maybeSingle = () => {
      recorded.calls.push(['maybeSingle']);
      return proxy;
    };
    proxy.then = (onFulfilled: (v: FakeResult) => unknown, onRejected?: (e: unknown) => unknown) =>
      Promise.resolve().then(resolve).then(onFulfilled, onRejected);
    return proxy;
  };

  const client = {
    from: (table: string) => builder(table),
    rpc: (fn: string, args: unknown) => {
      rpcCalls.push({ fn, args });
      return Promise.resolve(next(`rpc:${fn}`));
    },
  };

  return { client: client as unknown as MaholClient, queries, rpcCalls };
}
