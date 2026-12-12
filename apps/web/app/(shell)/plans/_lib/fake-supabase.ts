import type { MaholClient } from "@mahol/db";

/**
 * A stand-in for the Supabase client in unit tests. It records every query and answers from a
 * function the test gives it, so server actions run for real (validation, ordering of writes,
 * error mapping) without a database. Not used by app code.
 */

export interface RecordedCall {
  table: string;
  op: "select" | "insert" | "update" | "upsert" | "delete";
  /** The rows or patch written, for insert, update and upsert. */
  payload?: unknown;
  /** Options passed to upsert (`onConflict`). */
  options?: unknown;
  /** The columns of the last `select(...)`. */
  columns?: string;
  filters: { kind: string; column: string; value: unknown }[];
  terminal: "single" | "maybeSingle" | null;
}

export interface FakeResult {
  data?: unknown;
  error?: { message: string; code?: string; details?: string | null } | null;
}

export interface FakeClient {
  client: MaholClient;
  calls: RecordedCall[];
  rpcCalls: { name: string; args: unknown }[];
}

/**
 * `respond` answers each finished query; `respondRpc` answers each rpc. Anything not answered is an
 * empty success (`data: null`), like a query that matched no rows.
 */
export function fakeSupabase(
  respond: (call: RecordedCall) => FakeResult | undefined,
  respondRpc: (name: string, args: unknown) => FakeResult | undefined = () => undefined,
): FakeClient {
  const calls: RecordedCall[] = [];
  const rpcCalls: { name: string; args: unknown }[] = [];

  function from(table: string) {
    const call: RecordedCall = { table, op: "select", filters: [], terminal: null };
    let started = false;
    const finish = (): Promise<{ data: unknown; error: unknown }> => {
      calls.push({ ...call, filters: [...call.filters] });
      const result = respond(call) ?? {};
      return Promise.resolve({ data: result.data ?? null, error: result.error ?? null });
    };
    const begin = (op: RecordedCall["op"], payload?: unknown, options?: unknown) => {
      call.op = op;
      call.payload = payload;
      call.options = options;
      started = true;
    };
    const filter = (kind: string) => (column: string, value: unknown) => {
      call.filters.push({ kind, column, value });
      return builder;
    };
    const builder: Record<string, unknown> = {
      select(columns?: string) {
        call.columns = columns;
        // `insert(...).select()` keeps the insert; a bare select is a read.
        if (!started) call.op = "select";
        return builder;
      },
      insert: (payload: unknown) => (begin("insert", payload), builder),
      update: (payload: unknown) => (begin("update", payload), builder),
      upsert: (payload: unknown, options?: unknown) => (begin("upsert", payload, options), builder),
      delete: () => (begin("delete"), builder),
      eq: filter("eq"),
      in: filter("in"),
      gt: filter("gt"),
      lt: filter("lt"),
      order: () => builder,
      limit: () => builder,
      single: () => ((call.terminal = "single"), finish()),
      maybeSingle: () => ((call.terminal = "maybeSingle"), finish()),
      then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
        finish().then(resolve, reject),
    };
    return builder;
  }

  const client = {
    from,
    rpc(name: string, args: unknown) {
      rpcCalls.push({ name, args });
      const result = respondRpc(name, args) ?? {};
      return Promise.resolve({ data: result.data ?? null, error: result.error ?? null });
    },
  } as unknown as MaholClient;

  return { client, calls, rpcCalls };
}
