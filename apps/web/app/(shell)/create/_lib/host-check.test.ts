import { describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "../../plans/_lib/fake-supabase";
import { loadHostCheck } from "./host-check";

vi.mock("@/lib/log", () => ({ logger: { error: vi.fn() } }));

const ME = "00000000-0000-4000-8000-000000000005";
const db = (status: unknown, latest: unknown = null) =>
  fakeSupabase(
    () => ({ data: latest }),
    () => (status ? { data: status } : { error: { message: "down" } }),
  );

describe("loadHostCheck", () => {
  it.each([
    [{ needs_checked_id: false, checked: false }, null, null],
    [{ needs_checked_id: true, checked: true }, null, null],
    [{ needs_checked_id: true, checked: false }, null, "needed"],
    [{ needs_checked_id: true, checked: false }, { status: "rejected" }, "needed"],
    [{ needs_checked_id: true, checked: false }, { status: "pending" }, "pending"],
  ])("%j with latest request %j -> %s", async (status, latest, expected) => {
    expect(await loadHostCheck(db(status, latest).client, ME)).toBe(expected);
  });

  it("opens the form without a notice when the status can't be read", async () => {
    expect(await loadHostCheck(db(null).client, ME)).toBeNull();
  });
});
