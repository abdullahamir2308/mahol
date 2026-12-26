import { describe, expect, it } from "vitest";
import {
  adminAddEmailInvites,
  adminLiftEmailBlock,
  adminListEmailInvites,
  adminRemoveEmailInvite,
  getMyHostingStatus,
  reserveEmailSignup,
} from "../../src/accounts";
import { createFakeClient } from "./fake-client";

describe("account wrappers", () => {
  it("returns a refused reservation as a result, and throws on a database error", async () => {
    const refusal = { allowed: false, new_account: true, reason: "signup_closed" };
    const { client, rpcCalls } = createFakeClient({
      "rpc:reserve_email_signup": [
        { data: refusal, error: null },
        { data: null, error: { message: "canceling statement", code: "55P03" } },
      ],
    });
    expect(await reserveEmailSignup(client, "a@example.pk", "203.0.113.9")).toEqual(refusal);
    expect(rpcCalls[0]?.args).toEqual({ p_email: "a@example.pk", p_connection: "203.0.113.9" });
    await expect(reserveEmailSignup(client, "a@example.pk", null)).rejects.toMatchObject({
      sqlState: "55P03",
    });
  });

  it("gives the invite answers in the order of the addresses", async () => {
    const { client } = createFakeClient({
      "rpc:admin_add_email_invites": [
        {
          data: [
            { entry: 2, result: "invalid" },
            { entry: 1, result: "added" },
          ],
          error: null,
        },
      ],
    });
    expect(await adminAddEmailInvites(client, ["a@example.pk", "x"])).toEqual(["added", "invalid"]);
  });

  it("asks for the next page from the last row", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:admin_list_email_invites": [
        { data: [], error: null },
        { data: [], error: null },
      ],
    });
    await adminListEmailInvites(client);
    await adminListEmailInvites(client, {
      limit: 20,
      before: { id: "i1", created_at: "2026-12-26T10:00:00Z" },
    });
    expect(rpcCalls.map((c) => c.args)).toEqual([
      {},
      { p_limit: 20, p_before: "2026-12-26T10:00:00Z", p_before_id: "i1" },
    ]);
  });

  it("unwraps the small answers", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:admin_remove_email_invite": [{ data: { removed: true }, error: null }],
      "rpc:admin_lift_email_block": [{ data: { lifted: false }, error: null }],
      "rpc:get_my_hosting_status": [
        { data: { needs_checked_id: true, checked: false }, error: null },
      ],
    });
    expect(await adminRemoveEmailInvite(client, "i1")).toBe(true);
    expect(await adminLiftEmailBlock(client, "a@example.pk", "  ")).toBe(false);
    expect(rpcCalls[1]?.args).toEqual({ p_email: "a@example.pk" });
    expect(await getMyHostingStatus(client)).toEqual({ needs_checked_id: true, checked: false });
  });
});
