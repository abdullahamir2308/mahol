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
  adminViewEvidence: vi.fn(),
  adminLiftPhoneBlock: vi.fn(),
  adminLiftEmailBlock: vi.fn(),
  adminAddEmailInvites: vi.fn(),
  adminListEmailInvites: vi.fn(),
  adminRemoveEmailInvite: vi.fn(),
  adminLinkedAccounts: vi.fn(),
  adminBanWithLinked: vi.fn(),
  decideHostVerification: vi.fn(),
  setUserStatus: vi.fn(),
  setUserRole: vi.fn(),
  findHosts: vi.fn(),
  createPlanForHost: vi.fn(),
  patchRateLimitOverrides: vi.fn(),
  adminAddCity: vi.fn(),
  adminDismissCityRequests: vi.fn(),
  viewVerification: vi.fn(),
  searchUsers: vi.fn(),
  /** The service-role client verification files are signed with (null: no key configured). */
  serviceClient: null as unknown,
}));

vi.mock("@/lib/log", () => ({
  withActionContext: (_name: string, fn: unknown) => fn,
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/admin/access", () => ({ getAdminActor: async () => mocks.actor }));
vi.mock("@/lib/supabase/service-role", () => ({ serviceRoleClient: () => mocks.serviceClient }));
vi.mock("@/lib/admin/rpc", () => ({
  findHosts: mocks.findHosts,
  createPlanForHost: mocks.createPlanForHost,
  patchRateLimitOverrides: mocks.patchRateLimitOverrides,
  viewVerification: mocks.viewVerification,
  searchUsers: mocks.searchUsers,
}));
vi.mock("@mahol/db", async (importOriginal) => ({
  ...(await importOriginal<typeof DbModule>()),
  moderateReport: mocks.moderateReport,
  adminViewEvidence: mocks.adminViewEvidence,
  adminLiftPhoneBlock: mocks.adminLiftPhoneBlock,
  adminLiftEmailBlock: mocks.adminLiftEmailBlock,
  adminAddEmailInvites: mocks.adminAddEmailInvites,
  adminListEmailInvites: mocks.adminListEmailInvites,
  adminRemoveEmailInvite: mocks.adminRemoveEmailInvite,
  adminLinkedAccounts: mocks.adminLinkedAccounts,
  adminBanWithLinked: mocks.adminBanWithLinked,
  decideHostVerification: mocks.decideHostVerification,
  setUserStatus: mocks.setUserStatus,
  setUserRole: mocks.setUserRole,
  adminAddCity: mocks.adminAddCity,
  adminDismissCityRequests: mocks.adminDismissCityRequests,
}));

const { moderateReportAction, viewEvidenceAction } = await import("./reports/actions");
const { decideVerificationAction, viewVerificationAction } =
  await import("./verifications/actions");
const { setUserStatusAction, setUserRoleAction } = await import("./users/actions");
const {
  toggleLiveAction,
  setCityFocusAction,
  addCityAction,
  dismissCityRequestsAction,
  saveRateLimitsAction,
  setBanLinkedAction,
  liftPhoneBlockAction,
} = await import("./settings/actions");
const { addFilterWordAction, setFilterWordActiveAction, removeFilterWordAction } =
  await import("./words/actions");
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

/** The server's service-role client (verification signing only). */
function serviceRole(handler: Handler = () => undefined) {
  const db = chainClient(handler);
  mocks.serviceClient = db.client;
  return db;
}

beforeEach(() => {
  mocks.actor = { ok: false, code: "not_authenticated" };
  mocks.serviceClient = null;
  for (const fn of Object.values(mocks)) if (vi.isMockFunction(fn)) fn.mockReset();
  mocks.moderateReport.mockResolvedValue({});
  mocks.adminViewEvidence.mockResolvedValue([]);
  mocks.adminLiftPhoneBlock.mockResolvedValue(true);
  mocks.decideHostVerification.mockResolvedValue({});
  mocks.setUserStatus.mockResolvedValue(undefined);
  mocks.setUserRole.mockResolvedValue(undefined);
  mocks.patchRateLimitOverrides.mockResolvedValue(undefined);
  mocks.searchUsers.mockResolvedValue([{ id: UUID2, role: "user" }]);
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

describe("viewEvidenceAction (the kept copy, audited per report)", () => {
  const evidenceRow = {
    report_id: UUID,
    target_type: "message",
    target_id: UUID2,
    offender_id: "33333333-3333-4333-8333-333333333333",
    first_name: "Sana",
    message_body: "kept text",
    plan_title: null,
    plan_description: null,
    content_created_at: "2026-12-20T10:00:00Z",
    plan_starts_at: null,
    captured_at: "2026-12-21T10:00:00Z",
    expires_at: "2027-01-20T10:00:00Z",
    account_deleted: true,
    can_ban: true,
    reported_at: null,
    changed_since_report: false,
    profile_bio: null,
    plan_area_name: null,
    plan_cost_note: null,
    plan_cover_path: null,
    plan_cover_preset: null,
  };

  it.each(refusals)("refuses when %s, and opens nothing", async (_label, actor) => {
    mocks.actor = actor;
    expect(await viewEvidenceAction({ reportId: UUID })).toEqual({ ok: false, code: actor.code });
    expect(mocks.adminViewEvidence).not.toHaveBeenCalled();
  });

  it("asks for exactly one report, whatever the caller sends", async () => {
    signInAs("moderator");
    for (const input of [
      null,
      { reportId: "nope" },
      { reportId: [UUID, UUID2] },
      { reportIds: [UUID] },
      { reportId: UUID, extra: true },
    ]) {
      expect(await viewEvidenceAction(input)).toEqual({ ok: false, code: "invalid" });
    }
    expect(mocks.adminViewEvidence).not.toHaveBeenCalled();
  });

  it("opens the copy for that one report and answers without any id", async () => {
    const { client } = signInAs("moderator");
    mocks.adminViewEvidence.mockResolvedValue([evidenceRow, { ...evidenceRow, report_id: UUID2 }]);
    const result = await viewEvidenceAction({ reportId: UUID });
    expect(mocks.adminViewEvidence).toHaveBeenCalledTimes(1);
    expect(mocks.adminViewEvidence).toHaveBeenCalledWith(client, [UUID]);
    expect(result).toMatchObject({
      ok: true,
      evidence: { messageBody: "kept text", accountDeleted: true, canBan: true },
    });
    expect(JSON.stringify(result)).not.toContain(evidenceRow.offender_id);
  });

  it("gives a reported plan's photo as a URL: the uploaded file, else the library photo", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "pk");
    signInAs("moderator");
    const plan = { ...evidenceRow, target_type: "plan", reported_at: "2026-12-21T10:00:00Z" };
    mocks.adminViewEvidence
      .mockResolvedValueOnce([{ ...plan, plan_cover_path: `${UUID2}/abcdefgh.jpg` }])
      .mockResolvedValueOnce([{ ...plan, plan_cover_preset: "travel-trips/2" }]);
    expect(await viewEvidenceAction({ reportId: UUID })).toMatchObject({
      evidence: {
        asReported: true,
        planCoverUrl: `https://x.supabase.co/storage/v1/object/public/plan-covers/${UUID2}/abcdefgh-800.jpg`,
      },
    });
    expect(await viewEvidenceAction({ reportId: UUID })).toMatchObject({
      evidence: { planCoverUrl: "/covers/travel-trips/2-800.webp" },
    });
    vi.unstubAllEnvs();
  });

  it("says there is no copy when the database returns none", async () => {
    signInAs("moderator");
    expect(await viewEvidenceAction({ reportId: UUID })).toEqual({ ok: true, evidence: null });
  });

  it("turns a database refusal into an error key", async () => {
    signInAs("moderator");
    mocks.adminViewEvidence.mockRejectedValue(
      new MaholDbError("forbidden", "forbidden", null, null),
    );
    expect(await viewEvidenceAction({ reportId: UUID })).toEqual({ ok: false, code: "forbidden" });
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

describe("viewVerificationAction", () => {
  const PATHS = {
    front: "u1/abcdefgh-front.jpg",
    back: "u1/abcdefgh-back.jpg",
    selfie: "u1/abcdefgh-selfie.jpg",
  };
  const signed = (call: FakeCall) => {
    if (call.kind !== "storage") return undefined;
    const { paths } = call.args as { paths: string[] };
    return {
      data: paths.map((p) => ({
        error: null,
        path: p,
        signedUrl: `https://files.test/${p}?token=t`,
      })),
    };
  };

  it.each(refusals)("refuses when %s", async (_label, actor) => {
    mocks.actor = actor;
    expect(await viewVerificationAction({ verificationId: UUID })).toEqual({
      ok: false,
      code: actor.code,
    });
    expect(mocks.viewVerification).not.toHaveBeenCalled();
  });

  it("refuses a body that is not exactly one request id", async () => {
    signInAs("moderator", signed);
    expect(await viewVerificationAction({ verificationId: "nope" })).toEqual({
      ok: false,
      code: "invalid",
    });
    expect(await viewVerificationAction({ verificationId: UUID, extra: 1 })).toEqual({
      ok: false,
      code: "invalid",
    });
    expect(await viewVerificationAction(null)).toEqual({ ok: false, code: "invalid" });
    expect(mocks.viewVerification).not.toHaveBeenCalled();
  });

  it("writes the audit row first (moderator session), then signs five-minute links with the service role", async () => {
    const moderator = signInAs("moderator", signed);
    const service = serviceRole(signed);
    mocks.viewVerification.mockImplementation(async () => {
      // Nothing may be signed before the audited call has answered.
      expect(service.calls.some((c) => c.kind === "storage")).toBe(false);
      return PATHS;
    });
    const result = await viewVerificationAction({ verificationId: UUID });
    expect(mocks.viewVerification).toHaveBeenCalledWith(moderator.client, UUID);
    // The moderator's session never touches the bucket (it has no read on it any more, W2.8 M2).
    expect(moderator.calls.some((c) => c.kind === "storage")).toBe(false);
    const signing = service.calls.find((c) => c.kind === "storage")!;
    expect(signing.name).toBe("host-verifications");
    expect(signing.args).toEqual({ paths: [PATHS.front, PATHS.back, PATHS.selfie], ttl: 300 });
    expect(result).toEqual({
      ok: true,
      documents: {
        front: "https://files.test/u1/abcdefgh-front.jpg?token=t",
        back: "https://files.test/u1/abcdefgh-back.jpg?token=t",
        selfie: "https://files.test/u1/abcdefgh-selfie.jpg?token=t",
        expiresInSeconds: 300,
      },
    });
  });

  it("signs nothing when the database refuses (not pending, files gone, not staff)", async () => {
    signInAs("moderator", signed);
    const { calls } = serviceRole(signed);
    mocks.viewVerification.mockRejectedValue(
      new MaholDbError("unknown", "invalid_state", null, null),
    );
    expect(await viewVerificationAction({ verificationId: UUID })).toEqual({
      ok: false,
      code: "invalid_state",
    });
    mocks.viewVerification.mockRejectedValue(
      new MaholDbError("unknown", "verification_not_found", null, null),
    );
    expect(await viewVerificationAction({ verificationId: UUID })).toEqual({
      ok: false,
      code: "not_found",
    });
    mocks.viewVerification.mockRejectedValue(
      new MaholDbError("unknown", "account_inactive", null, null),
    );
    expect(await viewVerificationAction({ verificationId: UUID })).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(calls.some((c) => c.kind === "storage")).toBe(false);
  });

  it("answers a retryable error when no service-role key is configured or signing fails", async () => {
    signInAs("moderator", signed);
    mocks.viewVerification.mockResolvedValue(PATHS);
    expect(await viewVerificationAction({ verificationId: UUID })).toEqual({
      ok: false,
      code: "unknown",
    });
    serviceRole((call) => (call.kind === "storage" ? { error: { message: "down" } } : undefined));
    expect(await viewVerificationAction({ verificationId: UUID })).toEqual({
      ok: false,
      code: "unknown",
    });
  });

  it("shows a document that could not be signed as unavailable", async () => {
    signInAs("moderator");
    serviceRole((call) =>
      call.kind === "storage"
        ? {
            data: [
              { error: "not found", signedUrl: null },
              { error: null, signedUrl: "https://x/b" },
              { error: null, signedUrl: "https://x/c" },
            ],
          }
        : undefined,
    );
    mocks.viewVerification.mockResolvedValue(PATHS);
    expect(await viewVerificationAction({ verificationId: UUID })).toMatchObject({
      ok: true,
      documents: { front: null, back: "https://x/b", selfie: "https://x/c" },
    });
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
    expect(mocks.searchUsers).toHaveBeenCalledWith(client, { ids: [UUID2], limit: 1 });
    expect(mocks.setUserRole).toHaveBeenCalledWith(client, UUID2, "ambassador");
  });

  it("looks the target up and refuses to change an admin's role, whoever asks", async () => {
    signInAs("admin");
    mocks.searchUsers.mockResolvedValue([{ id: UUID2, role: "admin" }]);
    for (const role of ["user", "ambassador", "moderator"] as const) {
      expect(await setUserRoleAction({ userId: UUID2, role })).toEqual({
        ok: false,
        code: "forbidden",
      });
    }
    expect(mocks.setUserRole).not.toHaveBeenCalled();
    // An id that matches nobody is not found (and nothing is written).
    mocks.searchUsers.mockResolvedValue([]);
    expect(await setUserRoleAction({ userId: UUID2, role: "moderator" })).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(mocks.setUserRole).not.toHaveBeenCalled();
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

  it("saves only the fields in the patch and leaves the merge to the database", async () => {
    const { client } = signInAs("admin");
    const result = await saveRateLimitsAction({ plan_create: 77, report: null });
    expect(result).toEqual({ ok: true });
    // Nothing is read first: the database function merges the patch into what is stored.
    expect(mocks.patchRateLimitOverrides).toHaveBeenCalledWith(client, {
      plan_create: 77,
      report: null,
    });
    expect(mocks.revalidate).toHaveBeenCalledWith("/admin/settings");
  });

  it("holds every number to its maximum and names the fields with a bad one", async () => {
    signInAs("admin");
    const result = await saveRateLimitsAction({
      plan_create: 201,
      join: 1.5,
      msg: 60,
      report: "abc",
      host_lookup: 10_000,
    });
    expect(result).toEqual({
      ok: false,
      code: "invalid",
      fields: ["plan_create", "join", "report"],
    });
    expect(await saveRateLimitsAction({ msg: 1_000_000 })).toEqual({
      ok: false,
      code: "invalid",
      fields: ["msg"],
    });
    expect(mocks.patchRateLimitOverrides).not.toHaveBeenCalled();
  });

  it("refuses an empty patch, unknown names and other shapes", async () => {
    signInAs("admin");
    for (const body of [{}, { sneaky: 5 }, { msg: 5, sneaky: 5 }, [], null, "msg"]) {
      expect(await saveRateLimitsAction(body)).toMatchObject({ ok: false, code: "invalid" });
    }
    expect(mocks.patchRateLimitOverrides).not.toHaveBeenCalled();
  });

  it("maps a refusal from the database", async () => {
    signInAs("admin");
    mocks.patchRateLimitOverrides.mockRejectedValue(
      new MaholDbError("unknown", "forbidden", null, null),
    );
    expect(await saveRateLimitsAction({ msg: 5 })).toEqual({ ok: false, code: "forbidden" });
  });

  it("switches the linked ban as the signed-in admin (RLS decides) and reports a row not written", async () => {
    let call: FakeCall | undefined;
    signInAs("admin", (c) => {
      call = c;
      return { data: [{ id: true }] };
    });
    expect(await setBanLinkedAction({ enabled: false })).toEqual({ ok: true });
    expect(call?.name).toBe("app_settings");
    expect(call?.chain.find(([m]) => m === "update")?.[1]).toEqual([
      { ban_linked_accounts: false },
    ]);
    expect(call?.chain.find(([m]) => m === "eq")?.[1]).toEqual(["id", true]);
    expect(mocks.revalidate).toHaveBeenCalledWith("/admin/settings");

    signInAs("admin", () => ({ data: [] }));
    expect(await setBanLinkedAction({ enabled: true })).toEqual({ ok: false, code: "forbidden" });
    for (const input of [null, {}, { enabled: "yes" }, { enabled: true, extra: 1 }]) {
      expect(await setBanLinkedAction(input)).toEqual({ ok: false, code: "invalid" });
    }
  });

  it("refuses everything for a moderator", async () => {
    mocks.actor = { ok: false, code: "forbidden" };
    expect(await setBanLinkedAction({ enabled: false })).toEqual({ ok: false, code: "forbidden" });
    expect(await liftPhoneBlockAction({ phone: "+923001234567" })).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(mocks.adminLiftPhoneBlock).not.toHaveBeenCalled();
    expect(await toggleLiveAction({ kind: "city", id: UUID, isLive: true })).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await saveRateLimitsAction({ plan_create: 5 })).toEqual({
      ok: false,
      code: "forbidden",
    });
  });
});

describe("liftPhoneBlockAction (admins only; the number is never kept)", () => {
  it("lifts the block for a typed number and says whether there was one", async () => {
    const { client } = signInAs("admin");
    const result = await liftPhoneBlockAction({
      phone: "+92 300 1234567",
      reason: " SIM reissued ",
    });
    expect(result).toEqual({ ok: true, lifted: true });
    // Spaces are stripped before the call; the reason is trimmed.
    expect(mocks.adminLiftPhoneBlock).toHaveBeenCalledWith(client, "+923001234567", "SIM reissued");
    mocks.adminLiftPhoneBlock.mockResolvedValue(false);
    expect(await liftPhoneBlockAction({ phone: "03001234567".replace(/^0/, "92") })).toEqual({
      ok: true,
      lifted: false,
    });
    expect(mocks.adminLiftPhoneBlock).toHaveBeenLastCalledWith(client, "923001234567", null);
  });

  it("never echoes the number back", async () => {
    signInAs("admin");
    const ok = await liftPhoneBlockAction({ phone: "+923001234567", reason: "reissued" });
    expect(JSON.stringify(ok)).not.toContain("3001234567");
    mocks.adminLiftPhoneBlock.mockRejectedValue(
      new MaholDbError("unknown", "phone_check_unavailable", null, null),
    );
    const failed = await liftPhoneBlockAction({ phone: "+923001234567" });
    expect(failed).toEqual({ ok: false, code: "phone_check_unavailable" });
    expect(JSON.stringify(failed)).not.toContain("3001234567");
  });

  it("refuses a number without a country code or of the wrong shape, before calling the database", async () => {
    signInAs("admin");
    for (const phone of ["", "abc", "0300 1234567", "+0123456789", "12345"]) {
      expect(await liftPhoneBlockAction({ phone })).toEqual({
        ok: false,
        code: "invalid_phone",
        fields: ["phone"],
      });
    }
    expect(mocks.adminLiftPhoneBlock).not.toHaveBeenCalled();
  });

  it("refuses a reason that holds a number or a long date, in any digits", async () => {
    signInAs("admin");
    for (const reason of [
      "rang 03001234567",
      "on 2026-12-26 12:00",
      "٠٣٠٠١٢٣٤٥٦٧",
      "۰۳۰۰۱۲۳۴۵۶۷",
    ]) {
      expect(await liftPhoneBlockAction({ phone: "+923001234567", reason })).toEqual({
        ok: false,
        code: "reason_has_number",
        fields: ["reason"],
      });
    }
    expect(mocks.adminLiftPhoneBlock).not.toHaveBeenCalled();
  });

  it("refuses other shapes", async () => {
    signInAs("admin");
    for (const input of [null, {}, { phone: "+923001234567", extra: 1 }]) {
      expect(await liftPhoneBlockAction(input)).toMatchObject({ ok: false });
    }
    expect(
      await liftPhoneBlockAction({ phone: "+923001234567", reason: "x".repeat(1001) }),
    ).toEqual({ ok: false, code: "invalid", fields: ["reason"] });
    expect(mocks.adminLiftPhoneBlock).not.toHaveBeenCalled();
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
  name_hidden: false,
  matched_phone: "923000000004",
};
// A woman who hides from men, as a man sees her: no name, no gender, the last 4 digits and the number asked.
const HOST_HIDDEN = {
  id: "55555555-5555-4555-8555-555555555555",
  first_name: null,
  last_initial: null,
  gender: null,
  city_id: CITY.id,
  phone_last4: "0005",
  name_hidden: true,
  matched_phone: "923000000005",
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
        {
          id: UUID2,
          name: "Hina S.",
          gender: "female",
          nameHidden: false,
          cityId: CITY.id,
          phoneLast4: "0004",
        },
      ],
    });
  });

  it("looks a phone number up by phone, in any of the usual ways to write it", async () => {
    signInAs("ambassador");
    mocks.findHosts.mockResolvedValue([HOST_F]);
    await findHostsAction({ query: "0300-0000004" });
    expect(mocks.findHosts).toHaveBeenCalledWith(expect.anything(), {
      phones: ["923000000004"],
      limit: 20,
    });
    await findHostsAction({ query: "+92 300 0000004" });
    expect(mocks.findHosts).toHaveBeenLastCalledWith(expect.anything(), {
      phones: ["923000000004"],
      limit: 20,
    });
  });

  it("shows a host with a private profile as a neutral entry: no name, no gender, the last 4 digits", async () => {
    signInAs("ambassador");
    mocks.findHosts.mockResolvedValue([HOST_HIDDEN]);
    expect(await findHostsAction({ query: "03000000005" })).toEqual({
      ok: true,
      hosts: [
        {
          id: HOST_HIDDEN.id,
          name: null,
          gender: null,
          nameHidden: true,
          cityId: CITY.id,
          phoneLast4: "0005",
        },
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

  it("a host with a private profile takes family plans only (the database decides the rest)", async () => {
    signInAs("ambassador", (c) =>
      c.name === "categories" ? { data: { slug: "sports" } } : undefined,
    );
    mocks.findHosts.mockResolvedValue([HOST_HIDDEN]);
    mocks.createPlanForHost.mockResolvedValue("plan-9");
    expect(
      await createPlanForHostAction({
        hostId: HOST_HIDDEN.id,
        values: planValues({ audience: "family" }),
      }),
    ).toEqual({ ok: true, planId: "plan-9" });
    for (const audience of ["women_only", "men_only"]) {
      expect(
        await createPlanForHostAction({ hostId: HOST_HIDDEN.id, values: planValues({ audience }) }),
      ).toEqual({ ok: false, code: "invalid", errors: { audience: "audience_not_allowed" } });
    }
    expect(mocks.createPlanForHost).toHaveBeenCalledTimes(1);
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
    [HOST_F, HOST_HIDDEN].filter((h) => phones?.includes(h.matched_phone));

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

  it("refuses more than 200 rows to check, more than 25 to create, an empty file and a moderator", async () => {
    signInAs("ambassador", reference);
    const many = Array.from({ length: 201 }, (_, i) => row(i + 2));
    expect(await validateBulkPlansAction({ rows: many })).toEqual({ ok: false, code: "invalid" });
    expect(await createBulkPlansAction({ rows: many })).toEqual({ ok: false, code: "invalid" });
    // A create call is one chunk: 25 rows pass, 26 do not (the browser sends bigger files in chunks).
    mocks.createPlanForHost.mockImplementation(
      async (_c: unknown, plan: { title: string }) => `id-${plan.title}`,
    );
    const chunk = Array.from({ length: 25 }, (_, i) => row(i + 2, { title: `Plan ${i + 2}` }));
    expect(await createBulkPlansAction({ rows: chunk })).toMatchObject({
      ok: true,
      createdCount: 25,
    });
    expect(await createBulkPlansAction({ rows: [...chunk, row(27)] })).toEqual({
      ok: false,
      code: "invalid",
    });
    expect(await validateBulkPlansAction({ rows: [] })).toEqual({ ok: false, code: "invalid" });
    mocks.createPlanForHost.mockClear();
    mocks.actor = { ok: false, code: "forbidden" };
    expect(await createBulkPlansAction({ rows: [row(2)] })).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(mocks.createPlanForHost).not.toHaveBeenCalled();
  });

  it("looks every phone in the file up in ONE call (not one per row), asking only for the numbers in it", async () => {
    signInAs("ambassador", reference);
    const rows = [
      row(2),
      row(3, { host: "0300 0000004" }),
      row(4, { host: "+923111111111" }),
      ...Array.from({ length: 40 }, (_, i) =>
        row(i + 5, {
          host: `0311${String(1000000 + i)
            .slice(1)
            .padStart(7, "0")}`,
        }),
      ),
    ];
    await validateBulkPlansAction({ rows });
    expect(mocks.findHosts).toHaveBeenCalledTimes(1);
    const [, args] = mocks.findHosts.mock.calls[0] as [
      unknown,
      { phones: string[]; limit: number },
    ];
    // The same number written two ways is one lookup.
    expect(new Set(args.phones).size).toBe(args.phones.length);
    expect(args.phones).toHaveLength(42);
    expect(args.phones).toEqual(expect.arrayContaining(["923000000004", "923111111111"]));
    expect(args.limit).toBe(200);
  });

  it("makes no lookup when no row has a usable phone number", async () => {
    signInAs("ambassador", reference);
    await validateBulkPlansAction({ rows: [row(2, { host: "" }), row(3, { host: "abc" })] });
    expect(mocks.findHosts).not.toHaveBeenCalled();
  });

  it("answers rate_limited when the database refuses the lookup", async () => {
    signInAs("ambassador", reference);
    mocks.findHosts.mockRejectedValue(new MaholDbError("rate_limited", "rate_limited", null, null));
    expect(await validateBulkPlansAction({ rows: [row(2)] })).toEqual({
      ok: false,
      code: "rate_limited",
    });
    expect(await createBulkPlansAction({ rows: [row(2)] })).toEqual({
      ok: false,
      code: "rate_limited",
    });
    expect(mocks.createPlanForHost).not.toHaveBeenCalled();
  });

  it("shows a host with a private profile as a neutral label with the last 4 digits, and takes family plans only", async () => {
    signInAs("ambassador", reference);
    mocks.createPlanForHost.mockResolvedValue("id-hidden");
    const hidden = (n: number, over: Record<string, string> = {}) =>
      row(n, { host: "03000000005", ...over });
    const result = await validateBulkPlansAction({
      rows: [hidden(2), hidden(3, { audience: "women_only", title: "Other" })],
    });
    const rows = (
      result as {
        rows: {
          ok: boolean;
          host: string | null;
          hostPrivateLast4: string | null;
          errors: unknown[];
        }[];
      }
    ).rows;
    expect(rows[0]).toMatchObject({ ok: true, host: null, hostPrivateLast4: "0005" });
    expect(JSON.stringify(result)).not.toContain(HOST_HIDDEN.id);
    expect(rows[1]).toMatchObject({
      ok: false,
      errors: [{ column: "audience", code: "audience_not_allowed" }],
    });
    const created = await createBulkPlansAction({ rows: [hidden(2)] });
    expect(created).toMatchObject({ ok: true, createdCount: 1 });
    expect(mocks.createPlanForHost).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ hostId: HOST_HIDDEN.id, audience: "family" }),
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Phase 2.6: accounts without a phone
// ---------------------------------------------------------------------------------------------
const users = await import("./users/actions");
const settings = await import("./settings/actions");
const invites = await import("./invites/actions");

describe("bans with other accounts on the same mailbox", () => {
  it("takes the ticked accounts along in one call, from the people page and from a report", async () => {
    const { client } = signInAs("moderator");
    mocks.adminBanWithLinked.mockResolvedValue(1);
    expect(
      await users.setUserStatusAction({
        userId: UUID,
        status: "banned",
        reason: "spam",
        linkedIds: [UUID2],
      }),
    ).toEqual({ ok: true });
    expect(mocks.adminBanWithLinked).toHaveBeenLastCalledWith(client, {
      userId: UUID,
      linkedIds: [UUID2],
      reason: "spam",
    });
    expect(
      await moderateReportAction({
        reportId: UUID2,
        action: "ban",
        note: "",
        linked: { userId: UUID, linkedIds: [UUID2] },
      }),
    ).toEqual({ ok: true });
    expect(mocks.adminBanWithLinked).toHaveBeenLastCalledWith(client, {
      userId: UUID,
      linkedIds: [UUID2],
      reason: null,
      reportId: UUID2,
    });
    expect(mocks.setUserStatus).not.toHaveBeenCalled();
    expect(mocks.moderateReport).not.toHaveBeenCalled();
  });

  it("says that nobody was banned when a ticked account was deleted meanwhile", async () => {
    signInAs("moderator");
    mocks.adminBanWithLinked.mockRejectedValue(
      new MaholDbError("linked_account_gone", "linked_account_gone", null, null),
    );
    const gone = { ok: false, code: "linked_account_gone" };
    expect(
      await users.setUserStatusAction({ userId: UUID, status: "banned", linkedIds: [UUID2] }),
    ).toEqual(gone);
    expect(
      await moderateReportAction({
        reportId: UUID2,
        action: "ban",
        note: "",
        linked: { userId: UUID, linkedIds: [UUID2] },
      }),
    ).toEqual(gone);
  });

  it("lists them, and says which ones this person may ban", async () => {
    signInAs("moderator");
    const row = (id: string, role: string, status: string) => ({
      id,
      first_name: "Ali",
      last_initial: "K",
      role,
      status,
      created_at: "2026-12-01T00:00:00Z",
      email_hint: "a***i@gmail.com",
    });
    mocks.adminLinkedAccounts.mockResolvedValue([
      row(UUID2, "user", "active"),
      row(CITY.id, "user", "banned"),
      row(CATEGORY.id, "moderator", "active"),
      row(UUID, "user", "active"),
    ]);
    const result = await users.linkedAccountsAction({ userId: HOST_HIDDEN.id });
    expect(result.ok && result.accounts.map((a) => a.canBan)).toEqual([true, false, false, false]);
    expect(result.ok && result.accounts[0]).toEqual({
      id: UUID2,
      name: "Ali K.",
      status: "active",
      joinedAt: "2026-12-01T00:00:00Z",
      emailHint: "a***i@gmail.com",
      canBan: true,
    });
  });
});

describe("people search by e-mail address", () => {
  it("answers with ids only", async () => {
    const { client } = signInAs("moderator");
    expect(await users.findPeopleByEmailAction({ email: " Ali@Gmail.com " })).toEqual({
      ok: true,
      ids: [UUID2],
    });
    expect(mocks.searchUsers).toHaveBeenCalledWith(client, { query: "ali@gmail.com", limit: 20 });
    expect(await users.findPeopleByEmailAction({ email: "ali@" })).toEqual({
      ok: false,
      code: "invalid_email",
    });
  });
});

describe("account settings", () => {
  it("saves the host check and the three limits as the signed-in admin", async () => {
    const updates: unknown[] = [];
    signInAs("admin", (c) => {
      updates.push(c.chain.find(([m]) => m === "update")?.[1]);
      return { data: [{ id: true }] };
    });
    expect(await settings.setHostCheckAction({ enabled: false })).toEqual({ ok: true });
    expect(await settings.saveSignupLimitsAction({ total: 50, email: 10, connection: 5 })).toEqual({
      ok: true,
    });
    expect(updates).toEqual([
      [{ hosts_need_checked_id: false }],
      [
        {
          signups_per_hour: 50,
          email_signups_per_hour: 10,
          signups_per_connection_per_hour: 5,
        },
      ],
    ]);
  });

  it("refuses an e-mail limit that isn't lower, here and when the database says so", async () => {
    const refusal = { ok: false, code: "email_limit_not_lower" };
    const db = signInAs("admin", () => ({
      error: {
        message:
          'new row for relation "app_settings" violates check constraint "app_settings_email_signups_below_total"',
      },
    }));
    expect(
      await settings.saveSignupLimitsAction({ total: 40, email: 40, connection: 5 }),
    ).toMatchObject(refusal);
    expect(db.calls).toHaveLength(0);
    expect(
      await settings.saveSignupLimitsAction({ total: 41, email: 40, connection: 5 }),
    ).toMatchObject(refusal);
  });

  it("lifts an e-mail block without echoing the address", async () => {
    const { client } = signInAs("admin");
    mocks.adminLiftEmailBlock.mockResolvedValue(true);
    expect(await settings.liftEmailBlockAction({ email: "Ali@gmail.com", reason: "" })).toEqual({
      ok: true,
      lifted: true,
    });
    expect(mocks.adminLiftEmailBlock).toHaveBeenCalledWith(client, "ali@gmail.com", null);
    expect(await settings.liftEmailBlockAction({ email: "ali" })).toMatchObject({
      code: "invalid_email",
    });
    expect(
      await settings.liftEmailBlockAction({ email: "a@b.pk", reason: "for a@b.pk" }),
    ).toMatchObject({ code: "reason_has_contact" });
  });
});

describe("invites by e-mail", () => {
  const INVITE = {
    id: UUID2,
    email_hint: "a***i@gmail.com",
    invited_by: UUID,
    created_at: "2026-12-01T00:00:00Z",
    joined: false,
    expires_at: "2027-03-01T00:00:00Z",
  };

  it("adds several, finds one, removes one", async () => {
    signInAs("admin");
    mocks.adminAddEmailInvites.mockResolvedValue(["added", "invalid"]);
    mocks.adminListEmailInvites.mockResolvedValue([INVITE]);
    mocks.adminRemoveEmailInvite.mockResolvedValue(true);
    expect(await invites.addEmailInvitesAction({ emails: ["a@b.pk", "x"] })).toEqual({
      ok: true,
      results: ["added", "invalid"],
    });
    expect(mocks.revalidate).toHaveBeenCalledWith("/admin/invites");
    expect(await invites.findEmailInviteAction({ email: "a@b.pk" })).toEqual({
      ok: true,
      invite: INVITE,
    });
    expect(await invites.removeEmailInviteAction({ inviteId: UUID2 })).toEqual({ ok: true });
    mocks.adminRemoveEmailInvite.mockResolvedValue(false);
    expect(await invites.removeEmailInviteAction({ inviteId: UUID2 })).toMatchObject({
      code: "not_found",
    });
  });
});

it("every new action refuses someone without the section, before anything is asked of the database", async () => {
  mocks.actor = { ok: false, code: "forbidden" };
  const answers = await Promise.all([
    users.linkedAccountsAction({ userId: UUID }),
    users.findPeopleByEmailAction({ email: "a@b.pk" }),
    settings.setHostCheckAction({ enabled: true }),
    settings.saveSignupLimitsAction({ total: 5, email: 1, connection: 1 }),
    settings.liftEmailBlockAction({ email: "a@b.pk" }),
    invites.addEmailInvitesAction({ emails: ["a@b.pk"] }),
    invites.findEmailInviteAction({ email: "a@b.pk" }),
    invites.removeEmailInviteAction({ inviteId: UUID }),
  ]);
  expect(answers).toEqual(answers.map(() => ({ ok: false, code: "forbidden" })));
  for (const name of [
    "adminLinkedAccounts",
    "searchUsers",
    "adminLiftEmailBlock",
    "adminAddEmailInvites",
    "adminListEmailInvites",
    "adminRemoveEmailInvite",
  ] as const)
    expect(mocks[name]).not.toHaveBeenCalled();
});

it("finds hosts by e-mail address, in the picker and in a file, in one lookup", async () => {
  signInAs("ambassador", reference);
  const host = {
    ...HOST_F,
    phone_last4: null,
    matched_phone: null,
    matched_email: "hina@gmail.com",
    email_hint: "h***a@gmail.com",
  };
  mocks.findHosts.mockResolvedValue([host]);
  expect(await findHostsAction({ query: "Hina@gmail.com" })).toMatchObject({
    hosts: [{ id: UUID2, phoneLast4: null, emailHint: "h***a@gmail.com" }],
  });
  expect(mocks.findHosts).toHaveBeenLastCalledWith(expect.anything(), {
    emails: ["hina@gmail.com"],
    limit: 20,
  });
  const values = {
    host: "hina@gmail.com",
    city: "lahore",
    category: "sports",
    title: "Sunday cricket",
    starts_at: FUTURE,
    ends_at: "",
    area: "Gulberg",
    meeting_point: "Gate 2",
    maps_url: "",
    capacity: "8",
    cost_pkr: "",
    cost_note: "",
    audience: "family",
    join_mode: "",
    skill_level: "",
    description: "",
  };
  mocks.findHosts.mockClear();
  expect(await validateBulkPlansAction({ rows: [{ row: 2, values }] })).toMatchObject({
    ok: true,
    okCount: 1,
    rows: [{ host: "Hina S." }],
  });
  expect(mocks.findHosts).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
    emails: ["hina@gmail.com"],
    limit: 200,
  });
});

describe("cities (admins only)", () => {
  const input = {
    nameEn: "Kot Ditta",
    nameUr: "کوٹ دتہ",
    region: "punjab",
    aliases: "kot dita",
    requestKey: "kotditta",
  };

  it("marks a focus city and says when there is no such city", async () => {
    let call: FakeCall | undefined;
    signInAs("admin", (c) => {
      call = c;
      return { data: [{ id: UUID }] };
    });
    expect(await setCityFocusAction({ id: UUID, isFocus: true })).toEqual({ ok: true });
    expect(call?.name).toBe("cities");
    expect(call?.chain.find(([m]) => m === "update")?.[1]).toEqual([{ is_focus: true }]);
    signInAs("admin", () => ({ data: [] }));
    expect(await setCityFocusAction({ id: UUID, isFocus: false })).toEqual({
      ok: false,
      code: "not_found",
    });
  });

  it("adds a city, names the field that isn't right, and explains a duplicate", async () => {
    signInAs("admin");
    expect(await addCityAction(input)).toEqual({ ok: true });
    expect(mocks.adminAddCity).toHaveBeenCalledTimes(1);
    expect(await addCityAction({ ...input, region: "atlantis" })).toEqual({
      ok: false,
      code: "invalid",
      fields: ["region"],
    });
    expect(mocks.adminAddCity).toHaveBeenCalledTimes(1);
    mocks.adminAddCity.mockRejectedValue(
      new MaholDbError("city_exists", "city_exists", null, null),
    );
    expect(await addCityAction(input)).toEqual({ ok: false, code: "city_exists" });
  });

  it("refuses moderators before anything is written", async () => {
    mocks.actor = { ok: false, code: "forbidden" };
    const refusal = { ok: false, code: "forbidden" };
    expect(await setCityFocusAction({ id: UUID, isFocus: true })).toEqual(refusal);
    expect(await addCityAction(input)).toEqual(refusal);
    expect(await dismissCityRequestsAction({ requestKey: "kotditta" })).toEqual(refusal);
    expect(mocks.adminAddCity).not.toHaveBeenCalled();
    expect(mocks.adminDismissCityRequests).not.toHaveBeenCalled();
  });
});

describe("chat filter words (moderators and admins)", () => {
  it("adds a word in its stored form, with who added it", async () => {
    let call: FakeCall | undefined;
    signInAs("moderator", (c) => {
      call = c;
      return {};
    });
    expect(await addFilterWordAction({ word: " Send  PICS " })).toEqual({ ok: true });
    expect(call?.name).toBe("moderation_terms");
    expect(call?.chain.find(([m]) => m === "insert")?.[1]).toEqual([
      { term: "send pics", created_by: UUID },
    ]);
    expect(mocks.revalidate).toHaveBeenCalledWith("/admin/words");
  });

  it("explains a word that is there already, and one that can't be used", async () => {
    signInAs("moderator", () => ({ error: { message: "duplicate key", code: "23505" } }));
    expect(await addFilterWordAction({ word: "escort" })).toEqual({
      ok: false,
      code: "word_exists",
    });
    expect(await addFilterWordAction({ word: "!" })).toEqual({ ok: false, code: "invalid_word" });
  });

  it("switches off and removes, and says when the word is gone", async () => {
    let call: FakeCall | undefined;
    signInAs("moderator", (c) => {
      call = c;
      return { data: [{ id: UUID }] };
    });
    expect(await setFilterWordActiveAction({ id: UUID, isActive: false })).toEqual({ ok: true });
    expect(call?.chain.find(([m]) => m === "update")?.[1]).toEqual([{ is_active: false }]);
    expect(await removeFilterWordAction({ id: UUID })).toEqual({ ok: true });
    signInAs("moderator", () => ({ data: [] }));
    expect(await removeFilterWordAction({ id: UUID })).toEqual({ ok: false, code: "not_found" });
  });

  it("refuses everybody else before anything is written", async () => {
    mocks.actor = { ok: false, code: "forbidden" };
    const refusal = { ok: false, code: "forbidden" };
    expect(await addFilterWordAction({ word: "escort" })).toEqual(refusal);
    expect(await setFilterWordActiveAction({ id: UUID, isActive: true })).toEqual(refusal);
    expect(await removeFilterWordAction({ id: UUID })).toEqual(refusal);
  });
});
