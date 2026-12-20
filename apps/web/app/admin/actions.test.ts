import { MaholDbError } from "@mahol/db";
import type * as DbModule from "@mahol/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { chainClient, type FakeCall } from "@/lib/admin/fake-client";

const UUID = "11111111-1111-4111-8111-111111111111";
const UUID2 = "22222222-2222-4222-8222-222222222222";

const mocks = vi.hoisted(() => ({
  actor: null as unknown,
  revalidate: vi.fn(),
  moderateReport: vi.fn(),
  decideHostVerification: vi.fn(),
  setUserStatus: vi.fn(),
  setUserRole: vi.fn(),
  findHosts: vi.fn(),
  createPlanForHost: vi.fn(),
  setRateLimitOverrides: vi.fn(),
  loadRateLimitOverrides: vi.fn(),
}));

vi.mock("@/lib/log", () => ({ withActionContext: (_name: string, fn: unknown) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/admin/access", () => ({ getAdminActor: async () => mocks.actor }));
vi.mock("@/lib/admin/queries", () => ({ loadRateLimitOverrides: mocks.loadRateLimitOverrides }));
vi.mock("@/lib/admin/rpc", () => ({
  findHosts: mocks.findHosts,
  createPlanForHost: mocks.createPlanForHost,
  setRateLimitOverrides: mocks.setRateLimitOverrides,
}));
vi.mock("@mahol/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  moderateReport: mocks.moderateReport,
  decideHostVerification: mocks.decideHostVerification,
  setUserStatus: mocks.setUserStatus,
  setUserRole: mocks.setUserRole,
}));

const { moderateReportAction } = await import("./reports/actions");
const { decideVerificationAction } = await import("./verifications/actions");
const { setUserStatusAction, setUserRoleAction } = await import("./users/actions");
const { toggleLiveAction, saveRateLimitsAction } = await import("./settings/actions");
const { findHostsAction, createPlanForHostAction, validateBulkPlansAction, createBulkPlansAction } =
  await import("./ambassador/actions");

type Handler = (
  call: FakeCall,
) => { data?: unknown; error?: { message: string } | null } | undefined;

function signInAs(role: "moderator" | "ambassador" | "admin", handler: Handler = () => undefined) {
  const db = chainClient(handler);
  mocks.actor = { ok: true, ctx: { role, user: { id: UUID }, client: db.client } };
  return db;
}

beforeEach(() => {
  mocks.actor = { ok: false, code: "not_authenticated" };
  for (const fn of Object.values(mocks))
    if (typeof fn === "function" && "mockReset" in fn) fn.mockReset();
  mocks.moderateReport.mockResolvedValue({});
  mocks.decideHostVerification.mockResolvedValue({});
  mocks.setUserStatus.mockResolvedValue(undefined);
  mocks.setUserRole.mockResolvedValue(undefined);
  mocks.setRateLimitOverrides.mockResolvedValue(undefined);
  mocks.loadRateLimitOverrides.mockResolvedValue({});
});

const refusals = [
  ["not signed in", { ok: false, code: "not_authenticated" }],
  ["the wrong role", { ok: false, code: "forbidden" }],
] as const;

describe("moderateReportAction", () => {
  it.each(refusals)("refuses when %s, and touches nothing", async (_label, actor) => {
    mocks.actor = actor;
    const result = await moderateReportAction({ reportId: UUID, action: "warn" });
    expect(result).toEqual({ ok: false, code: actor.code });
    expect(mocks.moderateReport).not.toHaveBeenCalled();
  });

  it("rejects input that does not fit the schema", async () => {
    signInAs("moderator");
    for (const input of [
      null,
      { reportId: "nope", action: "warn" },
      { reportId: UUID, action: "delete_everything" },
      { reportId: UUID, action: "warn", extra: true },
      { reportId: UUID, action: "warn", note: "x".repeat(1001) },
    ]) {
      expect(await moderateReportAction(input)).toEqual({ ok: false, code: "invalid" });
    }
    expect(mocks.moderateReport).not.toHaveBeenCalled();
  });

  it("records the decision through the database function and refreshes the console", async () => {
    const { client } = signInAs("moderator");
    expect(
      await moderateReportAction({ reportId: UUID, action: "suspend", note: "  Repeat offender " }),
    ).toEqual({ ok: true });
    expect(mocks.moderateReport).toHaveBeenCalledWith(client, UUID, "suspend", "Repeat offender");
    expect(mocks.revalidate).toHaveBeenCalledWith("/admin", "layout");
  });

  it("turns a database refusal into an error key and does not refresh", async () => {
    signInAs("moderator");
    mocks.moderateReport.mockRejectedValue(
      new MaholDbError("invalid_state", "invalid_state", null, null),
    );
    expect(await moderateReportAction({ reportId: UUID, action: "warn" })).toEqual({
      ok: false,
      code: "invalid_state",
    });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});

describe("decideVerificationAction", () => {
  it.each(refusals)("refuses when %s", async (_label, actor) => {
    mocks.actor = actor;
    expect(await decideVerificationAction({ verificationId: UUID, approve: true })).toEqual({
      ok: false,
      code: actor.code,
    });
    expect(mocks.decideHostVerification).not.toHaveBeenCalled();
  });

  it("a rejection needs a reason; an approval does not", async () => {
    const { client } = signInAs("moderator");
    expect(await decideVerificationAction({ verificationId: UUID, approve: false })).toEqual({
      ok: false,
      code: "invalid",
    });
    expect(
      await decideVerificationAction({ verificationId: UUID, approve: false, reason: "   " }),
    ).toEqual({ ok: false, code: "invalid" });
    expect(mocks.decideHostVerification).not.toHaveBeenCalled();

    expect(
      await decideVerificationAction({
        verificationId: UUID,
        approve: false,
        reason: "Blurry photo",
      }),
    ).toEqual({ ok: true });
    expect(mocks.decideHostVerification).toHaveBeenLastCalledWith(
      client,
      UUID,
      false,
      "Blurry photo",
    );
    expect(await decideVerificationAction({ verificationId: UUID, approve: true })).toEqual({
      ok: true,
    });
    expect(mocks.decideHostVerification).toHaveBeenLastCalledWith(client, UUID, true, null);
  });
});

describe("user actions", () => {
  it("changes a status with a reason", async () => {
    const { client } = signInAs("moderator");
    expect(
      await setUserStatusAction({ userId: UUID2, status: "suspended", reason: "Spam" }),
    ).toEqual({ ok: true });
    expect(mocks.setUserStatus).toHaveBeenCalledWith(client, UUID2, "suspended", "Spam");
  });

  it("refuses a status that does not exist", async () => {
    signInAs("moderator");
    expect(await setUserStatusAction({ userId: UUID2, status: "deleted" })).toEqual({
      ok: false,
      code: "invalid",
    });
  });

  it("only an admin may assign roles, and never the admin role", async () => {
    signInAs("moderator");
    expect(await setUserRoleAction({ userId: UUID2, role: "moderator" })).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(mocks.setUserRole).not.toHaveBeenCalled();

    const { client } = signInAs("admin");
    expect(await setUserRoleAction({ userId: UUID2, role: "admin" })).toEqual({
      ok: false,
      code: "invalid",
    });
    expect(await setUserRoleAction({ userId: UUID2, role: "ambassador" })).toEqual({ ok: true });
    expect(mocks.setUserRole).toHaveBeenCalledWith(client, UUID2, "ambassador");
  });

  it("answers forbidden from the database when a moderator targets staff", async () => {
    signInAs("moderator");
    mocks.setUserStatus.mockRejectedValue(
      new MaholDbError("forbidden", "forbidden", "staff accounts need an admin", null),
    );
    expect(await setUserStatusAction({ userId: UUID2, status: "banned" })).toEqual({
      ok: false,
      code: "forbidden",
    });
  });
});

describe("settings actions", () => {
  it("toggles a city as the signed-in admin (RLS decides) and reports a row that was not written", async () => {
    let call: FakeCall | undefined;
    signInAs("admin", (c) => {
      call = c;
      return { data: [{ id: UUID }] };
    });
    expect(await toggleLiveAction({ kind: "city", id: UUID, isLive: true })).toEqual({ ok: true });
    expect(call?.name).toBe("cities");
    expect(call?.chain.find(([m]) => m === "update")?.[1]).toEqual([{ is_live: true }]);

    signInAs("admin", () => ({ data: [] }));
    expect(await toggleLiveAction({ kind: "category", id: UUID, isLive: false })).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(await toggleLiveAction({ kind: "planet", id: UUID, isLive: false })).toEqual({
      ok: false,
      code: "invalid",
    });
  });

  it("saves rate limits, keeping overrides this form does not manage", async () => {
    signInAs("admin");
    mocks.loadRateLimitOverrides.mockResolvedValue({ plan_create: 5, legacy_limit: 9 });
    const result = await saveRateLimitsAction({
      plan_create: "77",
      join: "",
      msg: "",
      report: "",
      family_link: "",
      verification: "",
    });
    expect(result).toEqual({ ok: true });
    expect(mocks.setRateLimitOverrides).toHaveBeenCalledWith(expect.anything(), {
      legacy_limit: 9,
      plan_create: 77,
    });
  });

  it("names the fields with a bad number and saves nothing", async () => {
    signInAs("admin");
    const result = await saveRateLimitsAction({
      plan_create: "0",
      join: "abc",
      msg: "",
      report: "",
      family_link: "",
      verification: "",
    });
    expect(result).toEqual({ ok: false, code: "invalid", fields: ["plan_create", "join"] });
    expect(mocks.setRateLimitOverrides).not.toHaveBeenCalled();
  });

  it("refuses everything for a moderator", async () => {
    mocks.actor = { ok: false, code: "forbidden" };
    expect(await toggleLiveAction({ kind: "city", id: UUID, isLive: true })).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await saveRateLimitsAction({ plan_create: "5" })).toEqual({
      ok: false,
      code: "forbidden",
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Ambassador
// ---------------------------------------------------------------------------------------------
const FUTURE = new Date(Date.now() + 5 * 86_400_000).toISOString();
const CITY = { id: "33333333-3333-4333-8333-333333333333", slug: "lahore" };
const CATEGORY = { id: "44444444-4444-4444-8444-444444444444", slug: "sports" };
const HOST_F = {
  id: UUID2,
  first_name: "Hina",
  last_initial: "S",
  gender: "female",
  city_id: CITY.id,
  phone_last4: "0004",
};

function reference(call: FakeCall) {
  if (call.name === "cities") return { data: [CITY] };
  if (call.name === "categories") return { data: [{ slug: CATEGORY.slug, id: CATEGORY.id }] };
  return undefined;
}

const planValues = (over: Record<string, unknown> = {}) => ({
  categoryId: CATEGORY.id,
  cityId: CITY.id,
  title: "Sunday cricket",
  description: "",
  skillLevel: "any",
  startsAt: FUTURE,
  isMultiDay: false,
  endsAt: null,
  areaName: "Gulberg",
  meetingPoint: "Gate 2",
  mapsUrl: "",
  capacity: 8,
  costPerPersonPkr: 0,
  costNote: "",
  joinMode: "approval",
  audience: "family",
  ...over,
});

describe("findHostsAction", () => {
  it("searches by first name and shows only what the picker needs", async () => {
    signInAs("ambassador");
    mocks.findHosts.mockResolvedValue([HOST_F]);
    const result = await findHostsAction({ query: "Hin" });
    expect(mocks.findHosts).toHaveBeenCalledWith(expect.anything(), { query: "Hin", limit: 20 });
    expect(result).toEqual({
      ok: true,
      hosts: [
        { id: UUID2, name: "Hina S.", gender: "female", cityId: CITY.id, phoneLast4: "0004" },
      ],
    });
  });

  it("refuses an empty query and a moderator", async () => {
    signInAs("ambassador");
    expect(await findHostsAction({ query: "  " })).toEqual({ ok: false, code: "invalid" });
    mocks.actor = { ok: false, code: "forbidden" };
    expect(await findHostsAction({ query: "Hin" })).toEqual({ ok: false, code: "forbidden" });
  });
});

describe("createPlanForHostAction", () => {
  const input = (values = planValues()) => ({ hostId: UUID2, values });

  it("creates the plan under the host after judging it with the host's gender", async () => {
    signInAs("ambassador", (c) =>
      c.name === "categories" ? { data: { slug: "sports" } } : undefined,
    );
    mocks.findHosts.mockResolvedValue([HOST_F]);
    mocks.createPlanForHost.mockResolvedValue("plan-1");
    expect(await createPlanForHostAction(input())).toEqual({ ok: true, planId: "plan-1" });
    expect(mocks.findHosts).toHaveBeenCalledWith(expect.anything(), { ids: [UUID2], limit: 1 });
    expect(mocks.createPlanForHost).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        hostId: UUID2,
        categoryId: CATEGORY.id,
        title: "Sunday cricket",
        audience: "family",
        capacity: 8,
      }),
    );
    expect(mocks.revalidate).toHaveBeenCalled();
  });

  it("uses the host's gender, not the ambassador's: a woman cannot host men only", async () => {
    signInAs("ambassador", (c) =>
      c.name === "categories" ? { data: { slug: "sports" } } : undefined,
    );
    mocks.findHosts.mockResolvedValue([HOST_F]);
    const result = await createPlanForHostAction(input(planValues({ audience: "men_only" })));
    expect(result).toEqual({
      ok: false,
      code: "invalid",
      errors: { audience: "audience_not_allowed" },
    });
    expect(mocks.createPlanForHost).not.toHaveBeenCalled();
  });

  it("answers host_not_allowed when the host is not verified, active or found", async () => {
    signInAs("ambassador");
    mocks.findHosts.mockResolvedValue([]);
    expect(await createPlanForHostAction(input())).toEqual({ ok: false, code: "host_not_allowed" });
    expect(mocks.createPlanForHost).not.toHaveBeenCalled();
  });

  it("returns every field problem so the form can show them", async () => {
    signInAs("ambassador", (c) =>
      c.name === "categories" ? { data: { slug: "sports" } } : undefined,
    );
    mocks.findHosts.mockResolvedValue([HOST_F]);
    const result = await createPlanForHostAction(
      input(
        planValues({
          title: "",
          capacity: 1,
          startsAt: "2020-01-01T10:00:00.000Z",
          audience: null,
        }),
      ),
    );
    expect(result).toMatchObject({ ok: false, code: "invalid" });
    expect((result as { errors: Record<string, string> }).errors).toMatchObject({
      title: "title_required",
      capacity: "capacity_too_small",
      startsAt: "starts_in_past",
      audience: "audience_required",
    });
  });

  it("maps a duplicate refusal from the database", async () => {
    signInAs("ambassador", (c) =>
      c.name === "categories" ? { data: { slug: "sports" } } : undefined,
    );
    mocks.findHosts.mockResolvedValue([HOST_F]);
    mocks.createPlanForHost.mockRejectedValue(
      new MaholDbError("unknown", "duplicate_plan", null, null),
    );
    expect(await createPlanForHostAction(input())).toEqual({ ok: false, code: "duplicate_plan" });
  });

  it("refuses a moderator, and a body that is not an id plus values", async () => {
    mocks.actor = { ok: false, code: "forbidden" };
    expect(await createPlanForHostAction(input())).toEqual({ ok: false, code: "forbidden" });
    signInAs("ambassador");
    expect(await createPlanForHostAction({ hostId: "nope", values: {} })).toEqual({
      ok: false,
      code: "invalid",
    });
  });
});

describe("bulk plans", () => {
  const row = (n: number, over: Record<string, string> = {}) => ({
    row: n,
    values: {
      host: "+923000000004",
      city: "lahore",
      category: "sports",
      title: `Plan ${n}`,
      starts_at: FUTURE,
      area: "Gulberg",
      meeting_point: "Gate 2",
      capacity: "8",
      audience: "family",
      ...over,
    },
  });
  const knownHost = (phones: readonly string[] | undefined) =>
    phones?.includes("923000000004") ? [HOST_F] : [];

  beforeEach(() => {
    mocks.findHosts.mockImplementation(async (_c: unknown, args: { phones?: string[] }) =>
      knownHost(args.phones),
    );
  });

  it("a dry run reports every row and creates nothing", async () => {
    signInAs("ambassador", reference);
    const result = await validateBulkPlansAction({
      rows: [
        row(2),
        row(3, { host: "+923999999999" }),
        row(4, { city: "atlantis" }),
        row(5, { capacity: "1" }),
      ],
    });
    expect(result).toMatchObject({ ok: true, okCount: 1, errorCount: 3 });
    const rows = (
      result as { rows: { row: number; ok: boolean; errors: { column: string; code: string }[] }[] }
    ).rows;
    expect(rows.find((r) => r.row === 3)?.errors).toEqual([
      { column: "host", code: "host_not_found" },
    ]);
    expect(rows.find((r) => r.row === 4)?.errors).toEqual([
      { column: "city", code: "city_unknown" },
    ]);
    expect(rows.find((r) => r.row === 5)?.errors).toEqual([
      { column: "capacity", code: "capacity_too_small" },
    ]);
    expect(mocks.createPlanForHost).not.toHaveBeenCalled();
  });

  it("creates only the valid rows, and checks them again on the server", async () => {
    signInAs("ambassador", reference);
    mocks.createPlanForHost.mockImplementation(
      async (_c: unknown, plan: { title: string }) => `id-${plan.title}`,
    );
    const result = await createBulkPlansAction({
      rows: [row(2), row(3, { host: "+923999999999" }), row(4)],
    });
    expect(result).toMatchObject({ ok: true, createdCount: 2, okCount: 2, errorCount: 1 });
    expect(mocks.createPlanForHost).toHaveBeenCalledTimes(2);
    const titles = mocks.createPlanForHost.mock.calls.map(
      ([, plan]) => (plan as { title: string }).title,
    );
    expect(titles).toEqual(["Plan 2", "Plan 4"]);
    const rows = (result as { rows: { row: number; created?: unknown }[] }).rows;
    expect(rows.find((r) => r.row === 3)?.created).toBeUndefined();
    expect(rows.find((r) => r.row === 2)?.created).toEqual({ planId: "id-Plan 2" });
  });

  it("a repeat is refused row by row, not as a whole", async () => {
    signInAs("ambassador", reference);
    mocks.createPlanForHost.mockRejectedValue(
      new MaholDbError("unknown", "duplicate_plan", null, null),
    );
    const result = await createBulkPlansAction({ rows: [row(2), row(3)] });
    expect(result).toMatchObject({ ok: true, createdCount: 0 });
    const rows = (result as { rows: { created?: unknown }[] }).rows;
    expect(rows.map((r) => r.created)).toEqual([
      { errorKey: "duplicate_plan" },
      { errorKey: "duplicate_plan" },
    ]);
  });

  it("stops asking the database once the daily limit is hit", async () => {
    signInAs("ambassador", reference);
    mocks.createPlanForHost
      .mockResolvedValueOnce("id-1")
      .mockRejectedValueOnce(new MaholDbError("rate_limited", "rate_limited", null, null));
    const result = await createBulkPlansAction({ rows: [row(2), row(3), row(4), row(5)] });
    expect(mocks.createPlanForHost).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ ok: true, createdCount: 1 });
    const rows = (result as { rows: { created?: unknown }[] }).rows;
    expect(rows.map((r) => r.created)).toEqual([
      { planId: "id-1" },
      { errorKey: "rate_limited" },
      { errorKey: "rate_limited" },
      { errorKey: "rate_limited" },
    ]);
  });

  it("refuses more than 200 rows, an empty file and a moderator", async () => {
    signInAs("ambassador", reference);
    const many = Array.from({ length: 201 }, (_, i) => row(i + 2));
    expect(await createBulkPlansAction({ rows: many })).toEqual({ ok: false, code: "invalid" });
    expect(await validateBulkPlansAction({ rows: [] })).toEqual({ ok: false, code: "invalid" });
    mocks.actor = { ok: false, code: "forbidden" };
    expect(await createBulkPlansAction({ rows: [row(2)] })).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(mocks.createPlanForHost).not.toHaveBeenCalled();
  });

  it("looks hosts up by phone, one at a time, without ever asking for more than the file names", async () => {
    signInAs("ambassador", reference);
    await validateBulkPlansAction({
      rows: [row(2), row(3, { host: "0300 0000004" }), row(4, { host: "+923111111111" })],
    });
    const phones = mocks.findHosts.mock.calls.map(
      ([, args]) => (args as { phones: string[] }).phones,
    );
    expect(phones.sort()).toEqual([["923000000004"], ["923111111111"]]);
  });
});
