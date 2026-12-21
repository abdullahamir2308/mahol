import { describe, expect, it } from "vitest";
import { isMaholErrorCode } from "../../src/errors";
import {
  blockUser,
  claimPushSubscription,
  createCrewFromPlan,
  createFamilyLink,
  decideHostVerification,
  deleteMyAccount,
  exportMyData,
  listMyBlocks,
  markAttendance,
  moderateReport,
  registerPushSubscription,
  reportContent,
  resolveFamilyLink,
} from "../../src/phase2-rpc";
import { createFakeClient } from "./fake-client";

const PLAN = "33333333-3333-4333-8333-333333333333";
const USER = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";
const TOKEN = "A".repeat(43);

describe("Phase 2 RPC wrappers", () => {
  it("markAttendance de-duplicates ids and passes the flag", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:mark_attendance": [{ data: 2, error: null }],
    });
    expect(await markAttendance(client, PLAN, [USER, OTHER, USER], false)).toBe(2);
    expect(rpcCalls[0]).toEqual({
      fn: "mark_attendance",
      args: { p_plan_id: PLAN, p_user_ids: [USER, OTHER], p_attended: false },
    });
  });

  it("markAttendance rejects empty or malformed ids locally", async () => {
    const { client, rpcCalls } = createFakeClient({});
    await expect(markAttendance(client, PLAN, [], true)).rejects.toMatchObject({
      code: "invalid_input",
    });
    await expect(markAttendance(client, PLAN, ["nope"], true)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(rpcCalls).toHaveLength(0);
  });

  it("createCrewFromPlan trims the name and omits an empty one", async () => {
    const crew = { id: OTHER, name: "Sunday" };
    const { client, rpcCalls } = createFakeClient({
      "rpc:create_crew_from_plan": [
        { data: crew, error: null },
        { data: crew, error: null },
      ],
    });
    await createCrewFromPlan(client, PLAN, "  Sunday  ");
    await createCrewFromPlan(client, PLAN, "  ");
    expect(rpcCalls.map((c) => c.args)).toEqual([
      { p_plan_id: PLAN, p_name: "Sunday" },
      { p_plan_id: PLAN },
    ]);
  });

  it("reportContent validates the reason and trims details", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:report_content": [{ data: { id: OTHER }, error: null }],
    });
    await reportContent(client, { type: "message", id: USER }, "spam", "  link spam ");
    expect(rpcCalls[0]?.args).toEqual({
      p_target_type: "message",
      p_target_id: USER,
      p_reason: "spam",
      p_details: "link spam",
    });
    await expect(
      reportContent(client, { type: "user", id: USER }, "keyword_filter" as never),
    ).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("maps rate_limited (PT429) to a stable code", async () => {
    const { client } = createFakeClient({
      "rpc:report_content": [
        { data: null, error: { message: "rate_limited", code: "PT429", details: "report" } },
      ],
    });
    await expect(reportContent(client, { type: "user", id: USER }, "spam")).rejects.toMatchObject({
      code: "rate_limited",
      sqlState: "PT429",
      details: "report",
    });
  });

  it("createFamilyLink returns the single created row", async () => {
    const row = { id: OTHER, token: TOKEN, expires_at: "2026-12-20T00:00:00Z" };
    const { client } = createFakeClient({
      "rpc:create_family_link": [{ data: [row], error: null }],
    });
    expect(await createFamilyLink(client, PLAN)).toEqual(row);
  });

  it("resolveFamilyLink skips malformed tokens and maps no row to null", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:resolve_family_link": [{ data: [], error: null }],
    });
    expect(await resolveFamilyLink(client, "short")).toBeNull();
    expect(rpcCalls).toHaveLength(0);
    expect(await resolveFamilyLink(client, TOKEN)).toBeNull();
    expect(rpcCalls[0]).toEqual({ fn: "resolve_family_link", args: { p_token: TOKEN } });
  });

  it("decideHostVerification requires a reason to reject", async () => {
    const { client, rpcCalls } = createFakeClient({});
    await expect(decideHostVerification(client, USER, false, " ")).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(rpcCalls).toHaveLength(0);
  });

  it("moderateReport rejects unknown actions locally", async () => {
    const { client, rpcCalls } = createFakeClient({});
    await expect(moderateReport(client, USER, "delete" as never)).rejects.toMatchObject({
      code: "invalid_input",
    });
    expect(rpcCalls).toHaveLength(0);
  });

  it("registerPushSubscription omits empty optional fields", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:register_push_subscription": [{ data: { id: OTHER }, error: null }],
    });
    await registerPushSubscription(client, {
      kind: "expo",
      endpoint: "ExponentPushToken[abcdefgh]",
    });
    expect(rpcCalls[0]?.args).toEqual({
      p_kind: "expo",
      p_endpoint: "ExponentPushToken[abcdefgh]",
    });
  });

  it("claimPushSubscription sends the endpoint and keys", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:claim_push_subscription": [{ data: { id: OTHER }, error: null }],
    });
    await claimPushSubscription(client, {
      endpoint: "https://push.example.com/x",
      p256dh: "p",
      auth: "a",
    });
    expect(rpcCalls[0]).toEqual({
      fn: "claim_push_subscription",
      args: { p_endpoint: "https://push.example.com/x", p_p256dh: "p", p_auth: "a" },
    });
  });

  it("blockUser surfaces database errors", async () => {
    const { client } = createFakeClient({
      "rpc:block_user": [{ data: null, error: { message: "user_not_found", code: "P0002" } }],
    });
    await expect(blockUser(client, USER)).rejects.toMatchObject({ code: "user_not_found" });
  });

  it("listMyBlocks maps rows and keeps hidden names and photos null", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:list_my_blocks": [
        {
          data: [
            {
              blocked_id: USER,
              display_name: "Ayesha R.",
              avatar_path: "a/1.webp",
              blocked_at: "2026-12-20T10:00:00Z",
            },
            {
              blocked_id: OTHER,
              display_name: null,
              avatar_path: null,
              blocked_at: "2026-12-19T10:00:00Z",
            },
          ],
          error: null,
        },
      ],
    });
    expect(await listMyBlocks(client)).toEqual([
      {
        userId: USER,
        displayName: "Ayesha R.",
        avatarPath: "a/1.webp",
        blockedAt: "2026-12-20T10:00:00Z",
      },
      { userId: OTHER, displayName: null, avatarPath: null, blockedAt: "2026-12-19T10:00:00Z" },
    ]);
    expect(rpcCalls[0]?.fn).toBe("list_my_blocks");
  });

  it("listMyBlocks surfaces not_authenticated", async () => {
    const { client } = createFakeClient({
      "rpc:list_my_blocks": [
        { data: null, error: { message: "not_authenticated", code: "42501" } },
      ],
    });
    await expect(listMyBlocks(client)).rejects.toMatchObject({ code: "not_authenticated" });
  });

  it("knows the Phase 2 error and guard codes", () => {
    for (const code of [
      "rate_limited",
      "target_not_found",
      "verified_host_required",
      "crew_not_found",
      "endpoint_taken",
    ]) {
      expect(isMaholErrorCode(code)).toBe(true);
    }
  });
  it("deleteMyAccount maps the summary and calls the no-arg RPC", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:delete_my_account": [
        {
          data: {
            already_deleted: false,
            deleted_at: "2026-12-21T10:00:00Z",
            memberships_cancelled: 2,
            plans_cancelled: 1,
            family_links_revoked: 0,
            push_subscriptions_removed: 3,
            messages_anonymised: 7,
          },
          error: null,
        },
        { data: { already_deleted: true, deleted_at: "2026-12-21T10:00:00Z" }, error: null },
      ],
    });
    expect(await deleteMyAccount(client)).toEqual({
      alreadyDeleted: false,
      deletedAt: "2026-12-21T10:00:00Z",
      membershipsCancelled: 2,
      plansCancelled: 1,
      familyLinksRevoked: 0,
      pushSubscriptionsRemoved: 3,
      messagesAnonymised: 7,
    });
    expect((await deleteMyAccount(client)).alreadyDeleted).toBe(true);
    expect(rpcCalls[0]).toEqual({ fn: "delete_my_account", args: undefined });
  });

  it("exportMyData returns the document and surfaces account_inactive", async () => {
    const doc = { exported_at: "2026-12-21T10:00:00Z", profile: { id: USER }, messages: [] };
    const { client } = createFakeClient({
      "rpc:export_my_data": [
        { data: doc, error: null },
        { data: null, error: { message: "account_inactive", code: "42501" } },
      ],
    });
    expect(await exportMyData(client)).toEqual(doc);
    await expect(exportMyData(client)).rejects.toMatchObject({ code: "account_inactive" });
  });
});
