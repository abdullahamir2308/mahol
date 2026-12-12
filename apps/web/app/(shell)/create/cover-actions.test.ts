import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, type FakeResult, type RecordedCall } from "../plans/_lib/fake-supabase";

const HOST = "00000000-0000-4000-8000-000000000005";
const PLAN = "99999999-9999-4999-8999-999999999999";
const KEY = "abcDEF123_-xyz0000000";

const mocks = vi.hoisted(() => ({
  actor: null as unknown,
  revalidate: vi.fn(),
  exist: vi.fn(),
  remove: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@/lib/log", () => ({
  withActionContext: (_name: string, fn: unknown) => fn,
  logger: { warn: mocks.warn },
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("../plans/_lib/actor", () => ({ getActor: async () => mocks.actor }));
vi.mock("@/lib/covers/storage", () => ({
  coverVariantsExist: mocks.exist,
  removeStaleCovers: mocks.remove,
}));

const { setPlanCoverAction } = await import("./cover-actions");

function host(plan: Record<string, unknown> | null = { id: PLAN, host_id: HOST, status: "draft" }) {
  const db = fakeSupabase((call: RecordedCall): FakeResult | undefined => {
    if (call.op === "select") return { data: plan };
    if (call.op === "update") return { data: { id: PLAN } };
    return undefined;
  });
  mocks.actor = { ok: true, user: { id: HOST }, client: db.client };
  return db;
}

beforeEach(() => {
  mocks.actor = { ok: false, code: "not_authenticated" };
  mocks.revalidate.mockReset();
  mocks.exist.mockReset().mockResolvedValue(true);
  mocks.remove.mockReset().mockResolvedValue(0);
  mocks.warn.mockReset();
});

describe("setPlanCoverAction", () => {
  it("upload: checks both variants exist, stores the base path and colour, removes older objects", async () => {
    const db = host();
    const result = await setPlanCoverAction({
      planId: PLAN,
      cover: { kind: "upload", key: KEY, color: "#a1b2c3" },
    });
    expect(result).toEqual({ status: "ok" });
    expect(mocks.exist).toHaveBeenCalledWith(db.client, PLAN, `${PLAN}/${KEY}`);
    const update = db.calls.find((c) => c.op === "update");
    expect(update?.payload).toEqual({
      cover_path: `${PLAN}/${KEY}`,
      cover_preset: null,
      cover_color: "#A1B2C3",
    });
    expect(update?.filters).toContainEqual({ kind: "eq", column: "id", value: PLAN });
    expect(mocks.remove).toHaveBeenCalledWith(db.client, PLAN, `${PLAN}/${KEY}`);
    expect(mocks.revalidate).toHaveBeenCalledWith(`/p/${PLAN}`);
  });

  it("upload: refuses when the browser hasn't uploaded both variants", async () => {
    host();
    mocks.exist.mockResolvedValue(false);
    expect(
      await setPlanCoverAction({
        planId: PLAN,
        cover: { kind: "upload", key: KEY, color: "#A1B2C3" },
      }),
    ).toEqual({ status: "error", code: "upload_missing" });
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it("preset: the colour comes from the library, and every uploaded object is removed", async () => {
    const db = host();
    expect(
      await setPlanCoverAction({ planId: PLAN, cover: { kind: "preset", id: "sports/2" } }),
    ).toEqual({
      status: "ok",
    });
    const update = db.calls.find((c) => c.op === "update");
    expect(update?.payload).toMatchObject({ cover_path: null, cover_preset: "sports/2" });
    expect((update?.payload as { cover_color: string }).cover_color).toMatch(/^#[0-9A-F]{6}$/);
    expect(mocks.remove).toHaveBeenCalledWith(db.client, PLAN, null);
  });

  it("preset: an id that isn't in the library is refused", async () => {
    host();
    expect(
      await setPlanCoverAction({ planId: PLAN, cover: { kind: "preset", id: "sports/99" } }),
    ).toEqual({
      status: "error",
      code: "invalid_input",
    });
  });

  it("auto: clears all three columns", async () => {
    const db = host();
    await setPlanCoverAction({ planId: PLAN, cover: { kind: "auto" } });
    expect(db.calls.find((c) => c.op === "update")?.payload).toEqual({
      cover_path: null,
      cover_preset: null,
      cover_color: null,
    });
  });

  it("someone else's plan looks missing; cancelled/completed plans can't change", async () => {
    host({ id: PLAN, host_id: "someone-else", status: "draft" });
    expect(await setPlanCoverAction({ planId: PLAN, cover: { kind: "auto" } })).toEqual({
      status: "error",
      code: "plan_not_found",
    });
    host({ id: PLAN, host_id: HOST, status: "cancelled" });
    expect(await setPlanCoverAction({ planId: PLAN, cover: { kind: "auto" } })).toEqual({
      status: "error",
      code: "not_allowed",
    });
    host(null);
    expect(await setPlanCoverAction({ planId: PLAN, cover: { kind: "auto" } })).toMatchObject({
      code: "plan_not_found",
    });
  });

  it("rejects tampered input and signed-out callers", async () => {
    expect(await setPlanCoverAction({ planId: PLAN, cover: { kind: "auto" } })).toEqual({
      status: "error",
      code: "not_authenticated",
    });
    host();
    for (const bad of [
      { planId: "x", cover: { kind: "auto" } },
      { planId: PLAN, cover: { kind: "upload", key: "../../etc", color: "#A1B2C3" } },
      { planId: PLAN, cover: { kind: "url", src: "https://evil.example/a.png" } },
    ]) {
      expect(await setPlanCoverAction(bad)).toEqual({ status: "error", code: "invalid_input" });
    }
  });

  it("a failed cleanup is logged but the cover is still saved", async () => {
    host();
    mocks.remove.mockRejectedValue(new Error("storage down"));
    expect(await setPlanCoverAction({ planId: PLAN, cover: { kind: "auto" } })).toEqual({
      status: "ok",
    });
    expect(mocks.warn).toHaveBeenCalledWith("plan cover cleanup failed", { error: "storage down" });
  });
});
