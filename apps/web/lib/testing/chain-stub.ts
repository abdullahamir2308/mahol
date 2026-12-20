import type { MaholClient } from "@mahol/db";

/**
 * A stand-in for the Supabase query builder in unit tests: every method is chainable, each call is
 * recorded in order, and awaiting the chain answers with the result given. Unlike
 * `fakeSupabase` it also answers `count`, `or`, `is` and every other filter, which is what the
 * list and badge queries use. Not used by app code.
 */
export interface StubResult {
  data?: unknown;
  count?: number | null;
  error?: { message: string; code?: string; details?: string | null } | null;
}

export interface StubCall {
  method: string;
  args: unknown[];
}

export interface ChainStub {
  client: MaholClient;
  /** Every method call on every query, in order (`from` first). */
  calls: StubCall[];
  /** The calls of one method, for assertions. */
  callsOf(method: string): unknown[][];
}

export function chainStub(
  result: StubResult | ((table: string, calls: StubCall[]) => StubResult),
): ChainStub {
  const calls: StubCall[] = [];
  const queries: StubCall[][] = [];

  function open(table: string, first: StubCall) {
    const own: StubCall[] = [first];
    queries.push(own);
    calls.push(first);
    const builder: object = new Proxy(
      {},
      {
        get(_target, property) {
          if (property === "then") {
            const answer = typeof result === "function" ? result(table, own) : result;
            return (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
              Promise.resolve({
                data: answer.data ?? null,
                count: answer.count ?? null,
                error: answer.error ?? null,
              }).then(resolve, reject);
          }
          return (...args: unknown[]) => {
            own.push({ method: String(property), args });
            calls.push({ method: String(property), args });
            return builder;
          };
        },
      },
    );
    return builder;
  }

  const from = (table: string) => open(table, { method: "from", args: [table] });
  // A function call is answered like a table named "rpc:<name>".
  const rpc = (name: string, args?: unknown) =>
    open(`rpc:${name}`, { method: "rpc", args: [name, args] });

  const client = { from, rpc } as unknown as MaholClient;
  return {
    client,
    calls,
    callsOf: (method) => calls.filter((call) => call.method === method).map((call) => call.args),
  };
}
