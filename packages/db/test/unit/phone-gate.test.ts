import { describe, expect, it } from "vitest";
import {
  adminLiftPhoneBlock,
  consumeOtpSendAllowance,
  createOtpSendAllowance,
  isPhoneBlockedForSignup,
} from "../../src/phone-gate";
import { createFakeClient } from "./fake-client";

const PHONE = "+923000000091";

describe("phone gate wrappers", () => {
  it("returns a refusal as a result", async () => {
    const refusal = { allowed: false, reason: "invalid_phone" };
    const { client, rpcCalls } = createFakeClient({
      "rpc:create_otp_send_allowance": [{ data: refusal, error: null }],
    });
    expect(await createOtpSendAllowance(client, PHONE)).toEqual(refusal);
    expect(rpcCalls[0]?.args).toEqual({ p_phone: PHONE });
  });

  it("answers the ban-list check, and throws rather than guess", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:check_phone_signup_block": [
        { data: { blocked: true }, error: null },
        { data: {}, error: null },
        { data: null, error: { message: "phone_check_unavailable", code: "P0001" } },
      ],
    });
    expect(await isPhoneBlockedForSignup(client, PHONE)).toBe(true);
    expect(rpcCalls[0]?.args).toEqual({ p_phone: PHONE });
    await expect(isPhoneBlockedForSignup(client, PHONE)).rejects.toMatchObject({ code: "unknown" });
    await expect(isPhoneBlockedForSignup(client, PHONE)).rejects.toMatchObject({
      code: "phone_check_unavailable",
    });
  });

  it("passes the hook's user object unchanged, with the webhook id", async () => {
    const decision = { allowed: true, reason: "ok", country: "PK", replayed: false };
    const { client, rpcCalls } = createFakeClient({
      "rpc:consume_otp_send_allowance": [{ data: decision, error: null }],
    });
    const user = { id: "u1", phone: PHONE, new_phone: "923000000092" };
    expect(await consumeOtpSendAllowance(client, { user, webhookId: "wh_1" })).toEqual(decision);
    expect(rpcCalls[0]?.args).toEqual({ p_user: user, p_webhook_id: "wh_1" });
  });

  it("never lets a replay, or an answer without the replayed flag, look sendable", async () => {
    const first = { allowed: true, reason: "ok", country: "PK" };
    const { client } = createFakeClient({
      "rpc:consume_otp_send_allowance": [
        { data: { ...first, replayed: true }, error: null },
        { data: first, error: null },
      ],
    });
    const args = { user: { phone: PHONE }, webhookId: "wh_1" };
    expect(await consumeOtpSendAllowance(client, args)).toEqual({
      ...first,
      allowed: false,
      replayed: true,
    });
    expect((await consumeOtpSendAllowance(client, args)).allowed).toBe(false);
  });

  it("throws on database errors and empty answers, so callers fail closed", async () => {
    const { client } = createFakeClient({
      "rpc:create_otp_send_allowance": [
        { data: null, error: { message: "permission denied", code: "42501" } },
        { data: null, error: null },
      ],
    });
    await expect(createOtpSendAllowance(client, PHONE)).rejects.toMatchObject({
      sqlState: "42501",
    });
    await expect(createOtpSendAllowance(client, PHONE)).rejects.toMatchObject({ code: "unknown" });
  });

  it("reports whether a block was lifted", async () => {
    const { client, rpcCalls } = createFakeClient({
      "rpc:admin_lift_phone_block": [{ data: { lifted: true }, error: null }],
    });
    expect(await adminLiftPhoneBlock(client, PHONE, " SIM reissued ")).toBe(true);
    expect(rpcCalls[0]?.args).toEqual({ p_phone: PHONE, p_reason: "SIM reissued" });
  });
});
