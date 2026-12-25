import { describe, expect, it } from "vitest";
import {
  adminLiftPhoneBlock,
  consumeOtpSendAllowance,
  createOtpSendAllowance,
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

  it("passes the pending phone and the webhook id", async () => {
    const decision = { allowed: true, reason: "ok", country: "PK", replayed: false };
    const { client, rpcCalls } = createFakeClient({
      "rpc:consume_otp_send_allowance": [{ data: decision, error: null }],
    });
    expect(await consumeOtpSendAllowance(client, { phone: PHONE, webhookId: "wh_1" })).toEqual(
      decision,
    );
    expect(rpcCalls[0]?.args).toEqual({ p_phone: PHONE, p_new_phone: "", p_webhook_id: "wh_1" });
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
