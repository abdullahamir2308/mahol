import { MaholDbError, type MaholClient } from "@mahol/db";
import { describe, expect, it, vi } from "vitest";
import { performJoin } from "./perform-join";

const PLAN = "b1e894ce-effd-48cd-b472-14a9ee37cbb2";

/** A client whose join_plan RPC answers with `result`. */
function clientWith(result: { data: unknown; error: unknown }) {
  const rpc = vi.fn().mockResolvedValue(result);
  return { client: { rpc } as unknown as MaholClient, rpc };
}

describe("performJoin", () => {
  it.each(["approved", "requested", "waitlisted"] as const)(
    "reports a %s membership",
    async (status) => {
      const { client, rpc } = clientWith({ data: { id: "m1", status }, error: null });
      expect(await performJoin(client, PLAN)).toEqual({ status: "done", member: status });
      expect(rpc).toHaveBeenCalledWith("join_plan", { p_plan_id: PLAN });
    },
  );

  it.each([
    "not_authenticated",
    "profile_incomplete",
    "plan_not_found",
    "already_host",
    "plan_not_joinable",
    "plan_started",
    "join_not_allowed",
    "account_inactive",
  ])("turns the database's %s error into a code the UI can show", async (code) => {
    const { client } = clientWith({ data: null, error: { message: code, code: "P0001" } });
    expect(await performJoin(client, PLAN)).toEqual({ status: "error", code });
  });

  it("an unrecognised database error becomes 'unknown' (shown as the generic message)", async () => {
    const { client } = clientWith({ data: null, error: { message: "connection reset" } });
    expect(await performJoin(client, PLAN)).toEqual({ status: "error", code: "unknown" });
  });

  it("a status join_plan should never return is an error, not a success", async () => {
    const { client } = clientWith({ data: { id: "m1", status: "declined" }, error: null });
    expect(await performJoin(client, PLAN)).toEqual({ status: "error", code: "invalid_state" });
  });

  it("an invalid plan id never reaches the database", async () => {
    const { client, rpc } = clientWith({ data: null, error: null });
    expect(await performJoin(client, "not-a-uuid")).toEqual({
      status: "error",
      code: "invalid_input",
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("unexpected failures are re-thrown for monitoring", async () => {
    const rpc = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    await expect(performJoin({ rpc } as unknown as MaholClient, PLAN)).rejects.toThrow(
      "fetch failed",
    );
    expect(new MaholDbError("unknown", "x", null, null)).toBeInstanceOf(Error);
  });
});
