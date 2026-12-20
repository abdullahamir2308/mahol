import type * as SaveModule from "./_lib/save";
import { MaholDbError } from "@mahol/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase, type FakeResult, type RecordedCall } from "../plans/_lib/fake-supabase";

const HOST = "00000000-0000-4000-8000-000000000005";
const PLAN = "99999999-9999-4999-8999-999999999999";
const CITY = "11111111-1111-4111-8111-111111111111";
const CATEGORY = "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e";

const mocks = vi.hoisted(() => ({
  actor: null as unknown,
  track: vi.fn(),
  revalidate: vi.fn(),
  persist: vi.fn(),
  after: vi.fn((fn: () => unknown) => void fn()),
}));

vi.mock("@/lib/log", () => ({ withActionContext: (_name: string, fn: unknown) => fn }));
vi.mock("@/lib/analytics/server", () => ({ trackServer: mocks.track }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("../plans/_lib/actor", () => ({ getActor: async () => mocks.actor }));
vi.mock("./_lib/share-payload", () => ({
  buildSharePayload: async (id: string, title: string) => ({
    url: `https://mahol.test/p/${id}`,
    title,
    message: "m",
    whatsappHref: "https://wa.me/?text=m",
  }),
}));
vi.mock("./_lib/save", async (importOriginal) => {
  const original = await importOriginal<typeof SaveModule>();
  return { ...original, persistPlan: mocks.persist };
});

const { savePlanAction } = await import("./actions");

function values(over: Record<string, unknown> = {}) {
  return {
    categoryId: CATEGORY,
    cityId: CITY,
    title: "Sunday cricket",
    description: "",
    skillLevel: "any",
    startsAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    isMultiDay: false,
    endsAt: null,
    areaName: "F-9",
    meetingPoint: "Gate 2",
    mapsUrl: "",
    capacity: 8,
    costTotal: 4000,
    costNote: "",
    joinMode: "approval",
    audience: "family",
    ...over,
  };
}

function signIn(
  gender: "male" | "female",
  respond: (call: RecordedCall) => FakeResult | undefined = () => undefined,
) {
  const db = fakeSupabase((call) => {
    if (call.table === "categories") return { data: { slug: "sports" } };
    return respond(call);
  });
  mocks.actor = {
    ok: true,
    user: { id: HOST },
    profile: { gender },
    client: db.client,
  };
  return db;
}

beforeEach(() => {
  mocks.actor = { ok: false, code: "not_authenticated" };
  mocks.track.mockReset();
  mocks.revalidate.mockReset();
  mocks.after.mockClear();
  mocks.persist.mockReset().mockResolvedValue({
    planId: PLAN,
    status: "published",
    created: true,
    publishedNow: true,
  });
});

describe("savePlanAction: input and sign-in", () => {
  it("refuses a malformed submission without touching the database", async () => {
    signIn("male");
    expect(await savePlanAction({ intent: "nope", values: {} })).toEqual({
      status: "error",
      code: "save_failed",
    });
    expect(await savePlanAction("hello")).toEqual({ status: "error", code: "save_failed" });
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("asks for sign-in when there is no session, and for a finished profile too", async () => {
    expect(await savePlanAction({ intent: "draft", values: values() })).toEqual({
      status: "error",
      code: "not_authenticated",
    });
    mocks.actor = { ok: false, code: "profile_incomplete" };
    expect(await savePlanAction({ intent: "draft", values: values() })).toMatchObject({
      code: "not_authenticated",
    });
    expect(mocks.persist).not.toHaveBeenCalled();
  });
});

describe("savePlanAction: a plan for a crew", () => {
  const CREW = "88888888-8888-4888-8888-888888888888";

  it("passes the crew on when saving a new plan", async () => {
    signIn("male");
    await savePlanAction({ intent: "publish", values: values(), crewId: CREW });
    expect(mocks.persist.mock.calls[0]?.[1]).toMatchObject({ crewId: CREW });
  });

  it("passes no crew when none was given", async () => {
    signIn("male");
    await savePlanAction({ intent: "publish", values: values() });
    expect(mocks.persist.mock.calls[0]?.[1]).toMatchObject({ crewId: null });
  });

  it("refuses a crew id that is not a uuid before writing anything", async () => {
    signIn("male");
    expect(await savePlanAction({ intent: "publish", values: values(), crewId: "nope" })).toEqual({
      status: "error",
      code: "save_failed",
    });
    expect(mocks.persist).not.toHaveBeenCalled();
  });
});

describe("savePlanAction: publishing a new plan", () => {
  it("validates, saves as the signed-in host, tracks, and returns the share sheet", async () => {
    signIn("male");
    const result = await savePlanAction({ intent: "publish", values: values() });

    expect(result).toEqual({
      status: "saved",
      planId: PLAN,
      planStatus: "published",
      publishedNow: true,
      share: {
        url: `https://mahol.test/p/${PLAN}`,
        title: "Sunday cricket",
        message: "m",
        whatsappHref: "https://wa.me/?text=m",
      },
    });
    const call = mocks.persist.mock.calls[0]?.[1];
    expect(call).toMatchObject({
      hostId: HOST,
      existing: null,
      intent: "publish",
      data: { title: "Sunday cricket", capacity: 8, costPerPersonPkr: 500, audience: "family" },
    });
    expect(mocks.track).toHaveBeenCalledWith(HOST, "plan_created");
    expect(mocks.track).toHaveBeenCalledWith(HOST, "plan_published", {
      category: "sports",
      capacity: 8,
      cost_bucket: expect.any(String),
      audience: "family",
    });
    expect(mocks.revalidate).toHaveBeenCalledWith("/plans");
  });

  it("returns the field errors and writes nothing when the plan breaks a rule", async () => {
    signIn("male");
    const result = await savePlanAction({
      intent: "publish",
      values: values({ title: "", capacity: 1, areaName: "" }),
    });
    expect(result).toMatchObject({
      status: "invalid",
      errors: {
        title: expect.any(String),
        capacity: expect.any(String),
        areaName: expect.any(String),
      },
    });
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("will not let a man host a women-only plan (and a woman a men-only plan)", async () => {
    signIn("male");
    expect(
      await savePlanAction({ intent: "publish", values: values({ audience: "women_only" }) }),
    ).toMatchObject({ status: "invalid", errors: { audience: expect.any(String) } });
    signIn("female");
    expect(
      await savePlanAction({ intent: "publish", values: values({ audience: "men_only" }) }),
    ).toMatchObject({ status: "invalid", errors: { audience: expect.any(String) } });
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("lets a woman host a women-only plan", async () => {
    signIn("female");
    expect(
      (await savePlanAction({ intent: "publish", values: values({ audience: "women_only" }) }))
        .status,
    ).toBe("saved");
  });

  it("makes a Women's circles plan women-only", async () => {
    const db = fakeSupabase((call) =>
      call.table === "categories" ? { data: { slug: "womens-circles" } } : undefined,
    );
    mocks.actor = {
      ok: true,
      user: { id: HOST },
      profile: { gender: "female" },
      client: db.client,
    };
    expect(
      await savePlanAction({ intent: "publish", values: values({ audience: "family" }) }),
    ).toMatchObject({ status: "invalid", errors: { audience: "audience_must_be_women_only" } });
  });

  it("treats a category id that is not a uuid as no category", async () => {
    signIn("male");
    expect(
      await savePlanAction({ intent: "publish", values: values({ categoryId: "sports" }) }),
    ).toMatchObject({ status: "invalid", errors: { categoryId: expect.any(String) } });
  });
});

describe("savePlanAction: drafts", () => {
  it("saves a draft without the place filled in, tracks creation only, and has no share sheet", async () => {
    signIn("male");
    mocks.persist.mockResolvedValue({
      planId: PLAN,
      status: "draft",
      created: true,
      publishedNow: false,
    });
    const result = await savePlanAction({
      intent: "draft",
      // Where it happens is not needed yet: a draft only needs what the database requires.
      values: values({ areaName: "", meetingPoint: "", description: "" }),
    });
    expect(result).toEqual({
      status: "saved",
      planId: PLAN,
      planStatus: "draft",
      publishedNow: false,
      share: null,
    });
    expect(mocks.track).toHaveBeenCalledTimes(1);
    expect(mocks.track).toHaveBeenCalledWith(HOST, "plan_created");
  });
});

describe("savePlanAction: drafts still need the basics", () => {
  it("asks for what the database requires even for a draft", async () => {
    signIn("male");
    const result = await savePlanAction({
      intent: "draft",
      values: { title: "Sunday cricket", categoryId: CATEGORY },
    });
    expect(result).toMatchObject({
      status: "invalid",
      errors: {
        audience: "audience_required",
        startsAt: "starts_required",
        cityId: "city_required",
      },
    });
    expect(mocks.persist).not.toHaveBeenCalled();
  });
});

describe("savePlanAction: a stored plan", () => {
  const stored = (over: Record<string, unknown> = {}) => ({
    id: PLAN,
    host_id: HOST,
    status: "draft",
    audience: "family",
    starts_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    spots_taken: 0,
    ...over,
  });
  const withStored = (row: unknown) =>
    signIn("male", (call) => (call.table === "plans" ? { data: row } : undefined));

  it("publishes a draft the host owns", async () => {
    withStored(stored());
    expect(
      (await savePlanAction({ planId: PLAN, intent: "publish", values: values() })).status,
    ).toBe("saved");
    expect(mocks.persist.mock.calls[0]?.[1]).toMatchObject({
      existing: expect.objectContaining({ id: PLAN }),
      intent: "publish",
    });
  });

  it("someone else's plan looks exactly like a missing one", async () => {
    withStored(stored({ host_id: "00000000-0000-4000-8000-0000000000ff" }));
    expect(await savePlanAction({ planId: PLAN, intent: "publish", values: values() })).toEqual({
      status: "error",
      code: "plan_not_found",
    });
    withStored(null);
    expect(await savePlanAction({ planId: PLAN, intent: "draft", values: values() })).toEqual({
      status: "error",
      code: "plan_not_found",
    });
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("will not edit a finished plan", async () => {
    withStored(stored({ status: "completed" }));
    expect(await savePlanAction({ planId: PLAN, intent: "draft", values: values() })).toEqual({
      status: "error",
      code: "not_allowed",
    });
  });

  it("saving changes to a live plan is checked like a publish and never 'publishes' again", async () => {
    withStored(stored({ status: "published" }));
    mocks.persist.mockResolvedValue({
      planId: PLAN,
      status: "published",
      created: false,
      publishedNow: false,
    });
    const invalid = await savePlanAction({
      planId: PLAN,
      intent: "draft",
      values: values({ areaName: "" }),
    });
    expect(invalid).toMatchObject({ status: "invalid", errors: { areaName: expect.any(String) } });

    const saved = await savePlanAction({ planId: PLAN, intent: "publish", values: values() });
    expect(saved).toMatchObject({ status: "saved", publishedNow: false, share: null });
    expect(mocks.persist.mock.calls.at(-1)?.[1]).toMatchObject({ intent: "draft" });
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("will not change the audience of a live plan", async () => {
    withStored(stored({ status: "published", audience: "family" }));
    expect(
      await savePlanAction({
        planId: PLAN,
        intent: "publish",
        values: values({ audience: "men_only" }),
      }),
    ).toMatchObject({ status: "invalid", errors: { audience: "audience_locked" } });
    expect(mocks.persist).not.toHaveBeenCalled();
  });

  it("will not take the capacity below the people already in", async () => {
    withStored(stored({ status: "published", spots_taken: 6 }));
    expect(
      await savePlanAction({ planId: PLAN, intent: "publish", values: values({ capacity: 4 }) }),
    ).toMatchObject({ status: "invalid", errors: { capacity: "capacity_below_taken" } });
  });
});

describe("savePlanAction: the database has the last word", () => {
  it("shows a guard error on the field it belongs to", async () => {
    signIn("male");
    mocks.persist.mockRejectedValue(
      new MaholDbError("starts_in_past", "starts_in_past", null, null),
    );
    expect(await savePlanAction({ intent: "publish", values: values() })).toEqual({
      status: "invalid",
      errors: { startsAt: "starts_in_past" },
    });
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("shows 'not allowed' for a row-level-security refusal", async () => {
    signIn("male");
    mocks.persist.mockRejectedValue(new MaholDbError("unknown", "denied", "42501", null));
    expect(await savePlanAction({ intent: "publish", values: values() })).toEqual({
      status: "error",
      code: "not_allowed",
    });
  });

  it("rethrows anything unexpected so it is logged and reported", async () => {
    signIn("male");
    mocks.persist.mockRejectedValue(new Error("connection reset"));
    await expect(savePlanAction({ intent: "publish", values: values() })).rejects.toThrow(
      "connection reset",
    );
  });

  it("throws when a lookup fails instead of guessing", async () => {
    const db = fakeSupabase((call) =>
      call.table === "categories" ? { error: { message: "boom", code: "XX000" } } : undefined,
    );
    mocks.actor = { ok: true, user: { id: HOST }, profile: { gender: "male" }, client: db.client };
    await expect(savePlanAction({ intent: "publish", values: values() })).rejects.toMatchObject({
      name: "MaholDbError",
    });
  });
});
