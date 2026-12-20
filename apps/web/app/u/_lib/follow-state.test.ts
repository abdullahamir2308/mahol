import { chainStub, type StubCall } from "@/lib/testing/chain-stub";
import { describe, expect, it } from "vitest";
import { loadFollowState } from "./follow-state";

const ME = "00000000-0000-4000-8000-0000000000b1";
const THEM = "00000000-0000-4000-8000-0000000000b2";

function db(rows: { follows?: unknown; plan_members?: unknown; crew_members?: unknown }) {
  return chainStub((table: string, _calls: StubCall[]) => ({
    data: (rows as Record<string, unknown>)[table] ?? null,
  }));
}

describe("loadFollowState", () => {
  it("offers nothing on your own profile, without asking the database", async () => {
    const stub = db({});
    expect(await loadFollowState(stub.client, ME, ME)).toEqual({
      following: false,
      canFollow: false,
    });
    expect(stub.calls).toEqual([]);
  });

  it("offers Follow after a shared plan", async () => {
    expect(
      await loadFollowState(db({ plan_members: [{ plan_id: "p" }] }).client, ME, THEM),
    ).toEqual({
      following: false,
      canFollow: true,
    });
  });

  it("offers Follow after a shared crew", async () => {
    expect(
      await loadFollowState(db({ crew_members: [{ crew_id: "c" }] }).client, ME, THEM),
    ).toEqual({
      following: false,
      canFollow: true,
    });
  });

  it("offers nothing for a stranger", async () => {
    expect(await loadFollowState(db({}).client, ME, THEM)).toEqual({
      following: false,
      canFollow: false,
    });
  });

  it("keeps showing Following (so it can be undone) even when nothing is shared any more", async () => {
    expect(await loadFollowState(db({ follows: { id: "f" } }).client, ME, THEM)).toEqual({
      following: true,
      canFollow: true,
    });
  });

  it("looks at the other person's approved plans and crews only", async () => {
    const stub = db({});
    await loadFollowState(stub.client, ME, THEM);
    expect(stub.callsOf("eq")).toEqual(
      expect.arrayContaining([
        ["follower_id", ME],
        ["followee_id", THEM],
        ["user_id", THEM],
        ["status", "approved"],
      ]),
    );
  });

  it("throws on a database error", async () => {
    await expect(
      loadFollowState(chainStub({ error: { message: "boom" } }).client, ME, THEM),
    ).rejects.toThrow();
  });
});
