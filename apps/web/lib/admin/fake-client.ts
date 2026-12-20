import type { MaholClient } from "@mahol/db";

/**
 * A stand-in Supabase client for the admin unit tests. Any chain of query methods is recorded and the
 * test's handler answers once the query is awaited. Not used by app code.
 */
export interface FakeCall {
  /** Table for `from(...)`, function name for `rpc(...)`, bucket for storage. */
  kind: "from" | "rpc" | "storage";
  name: string;
  /** rpc arguments, or the storage call's `{ paths, ttl }`. */
  args?: unknown;
  /** Chained query methods in order, e.g. `["eq", ["status", "open"]]`. */
  chain: [string, unknown[]][];
}

export interface FakeAnswer {
  data?: unknown;
  error?: { message: string; code?: string; details?: string | null } | null;
  count?: number | null;
}

export function chainClient(handler: (call: FakeCall) => FakeAnswer | undefined) {
  const calls: FakeCall[] = [];
  const answer = (call: FakeCall) => {
    calls.push(call);
    const result = handler(call) ?? {};
    return { data: result.data ?? null, error: result.error ?? null, count: result.count ?? null };
  };

  const client = {
    from(name: string) {
      const call: FakeCall = { kind: "from", name, chain: [] };
      const proxy: unknown = new Proxy(() => undefined, {
        get(_target, prop) {
          if (prop === "then") {
            return (resolve: (v: unknown) => unknown, reject?: (r: unknown) => unknown) =>
              Promise.resolve(answer(call)).then(resolve, reject);
          }
          return (...args: unknown[]) => {
            call.chain.push([String(prop), args]);
            return proxy;
          };
        },
      });
      return proxy;
    },
    rpc(name: string, args?: unknown) {
      return Promise.resolve(answer({ kind: "rpc", name, args, chain: [] }));
    },
    storage: {
      from(bucket: string) {
        return {
          createSignedUrls(paths: string[], ttl: number) {
            const { data, error } = answer({
              kind: "storage",
              name: bucket,
              args: { paths, ttl },
              chain: [],
            });
            return Promise.resolve({ data, error });
          },
        };
      },
    },
  } as unknown as MaholClient;

  return { client, calls };
}

/** The args of a chained method (first call), for assertions: `arg(call, "eq")` -> ["status", "open"]. */
export function chained(call: FakeCall, method: string): unknown[] | undefined {
  return call.chain.find(([name]) => name === method)?.[1];
}
