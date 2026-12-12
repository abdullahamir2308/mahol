import { COVER_UPLOADS_PER_HOUR } from "@mahol/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, type FakeResult, type RecordedCall } from "../plans/_lib/fake-supabase";

const HOST = "00000000-0000-4000-8000-000000000005";
const PLAN = "99999999-9999-4999-8999-999999999999";
const KEY = "test-upload-key-0002";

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

const { createCoverUploadAction, setPlanCoverAction } = await import("./cover-actions");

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

  it("upload (JPEG): stores the .jpg base", async () => {
    const db = host();
    const result = await setPlanCoverAction({
      planId: PLAN,
      cover: { kind: "upload", key: KEY, color: "#a1b2c3", format: "jpeg" },
    });
    expect(result).toEqual({ status: "ok" });
    expect(mocks.exist).toHaveBeenCalledWith(db.client, PLAN, `${PLAN}/${KEY}.jpg`);
    expect(db.calls.find((c) => c.op === "update")?.payload).toMatchObject({
      cover_path: `${PLAN}/${KEY}.jpg`,
    });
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

describe("createCoverUploadAction", () => {
  function withStorage(db: ReturnType<typeof host>, fail = false) {
    const sign = vi.fn(async (path: string) =>
      fail
        ? { data: null, error: { message: "new row violates row-level security policy" } }
        : {
            data: {
              signedUrl: `https://x.supabase.co/storage/v1/object/upload/sign/plan-covers/${path}?token=t`,
              path,
              token: "t",
            },
            error: null,
          },
    );
    const from = vi.fn(() => ({ createSignedUploadUrl: sign }));
    (db.client as unknown as { storage: unknown }).storage = { from };
    return { sign, from };
  }

  it("signs both variants in the plan's folder with the host's own client, under a fresh random key", async () => {
    const db = host();
    const { sign, from } = withStorage(db);
    const result = await createCoverUploadAction({ planId: PLAN });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.key).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(from).toHaveBeenCalledWith("plan-covers");
    expect(sign.mock.calls.map(([path]) => path)).toEqual([
      `${PLAN}/${result.key}-800.webp`,
      `${PLAN}/${result.key}-1600.webp`,
    ]);
    expect(result.targets.map((t) => t.width)).toEqual([800, 1600]);
    const again = await createCoverUploadAction({ planId: PLAN });
    expect(again.status === "ok" && again.key).not.toBe(result.key);
  });

  it("refuses bad input, signed-out users, other people's plans and finished plans", async () => {
    expect(await createCoverUploadAction({ planId: "nope" })).toEqual({
      status: "error",
      code: "invalid_input",
    });
    expect(await createCoverUploadAction({ planId: PLAN })).toEqual({
      status: "error",
      code: "not_authenticated",
    });
    withStorage(host({ id: PLAN, host_id: "someone-else", status: "published" }));
    expect(await createCoverUploadAction({ planId: PLAN })).toEqual({
      status: "error",
      code: "plan_not_found",
    });
    withStorage(host({ id: PLAN, host_id: HOST, status: "completed" }));
    expect(await createCoverUploadAction({ planId: PLAN })).toEqual({
      status: "error",
      code: "not_allowed",
    });
  });

  it("reports a storage refusal (RLS) as failed", async () => {
    withStorage(host(), true);
    expect(await createCoverUploadAction({ planId: PLAN })).toEqual({
      status: "error",
      code: "failed",
    });
    expect(mocks.warn).toHaveBeenCalled();
  });

  it("JPEG (WebKit) uploads sign .jpg variants; an upper-case plan id is lowercased", async () => {
    const db = host();
    const { sign } = withStorage(db);
    const result = await createCoverUploadAction({ planId: PLAN.toUpperCase(), format: "jpeg" });
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(sign.mock.calls.map(([path]) => path)).toEqual([
      `${PLAN}/${result.key}-800.jpg`,
      `${PLAN}/${result.key}-1600.jpg`,
    ]);
    expect(db.calls.find((c) => c.op === "select")?.filters).toContainEqual({
      kind: "eq",
      column: "id",
      value: PLAN,
    });
    expect(await createCoverUploadAction({ planId: PLAN, format: "png" })).toEqual({
      status: "error",
      code: "invalid_input",
    });
  });

  it("limits each user to COVER_UPLOADS_PER_HOUR upload URLs per hour", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-12T10:00:00Z") });
    try {
      const other = "00000000-0000-4000-8000-000000000077";
      const db = host({ id: PLAN, host_id: other, status: "published" });
      mocks.actor = { ok: true, user: { id: other }, client: db.client };
      withStorage(db);
      for (let n = 0; n < COVER_UPLOADS_PER_HOUR; n++) {
        expect((await createCoverUploadAction({ planId: PLAN })).status).toBe("ok");
      }
      expect(await createCoverUploadAction({ planId: PLAN })).toEqual({
        status: "error",
        code: "rate_limited",
      });
      vi.setSystemTime(new Date("2026-12-12T11:00:01Z"));
      expect((await createCoverUploadAction({ planId: PLAN })).status).toBe("ok");
    } finally {
      vi.useRealTimers();
    }
  });
});
