import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  parseWebhookSecret,
  verifyWebhook,
} from "../../../../supabase/functions/_shared/standard-webhooks.ts";
import {
  createSendSmsHandler,
  DATABASE_TIMEOUT_MS,
  PROVIDER_TIMEOUT_MS,
  type SendDecision,
  type SendSmsDeps,
} from "../../../../supabase/functions/send-sms/handler.ts";
import {
  createTestProvider,
  disabledProvider,
  isLocalStack,
  selectProvider,
  type SmsProvider,
} from "../../../../supabase/functions/send-sms/provider.ts";
import {
  createAllowanceStore,
  type RpcClient,
} from "../../../../supabase/functions/send-sms/store.ts";
// @ts-expect-error a plain Node script, without type declarations
import { run as checkGate } from "../../../../scripts/supabase/check-send-sms-gate.mjs";
import { captureLogs } from "../notify/fixtures";
import { hookRequest, OTHER_SECRET, SECRET } from "./fixtures";

const PHONE = "923000000000";
const CODE = "957538";
const USER = {
  id: "d74ba142-6e58-4191-986f-409f00c03de9",
  phone: PHONE,
  user_metadata: { locale: "ur" },
};
const EVENT = { metadata: { name: "send-sms" }, user: USER, sms: { otp: CODE, phone: PHONE } };
const OK: SendDecision = { allowed: true, replayed: false, reason: "ok", country: "PK" };

function setup(overrides: Partial<SendSmsDeps> = {}, decision: SendDecision = OK) {
  const provider = createTestProvider();
  const { log, lines } = captureLogs();
  const consume = vi.fn(async () => decision);
  const handle = createSendSmsHandler({
    secret: SECRET,
    provider,
    store: { consume },
    log,
    ...overrides,
  });
  return { handle, provider, consume, logs: () => JSON.stringify(lines) };
}

async function expectRefusal(response: Response, httpCode: number, reason: string) {
  // 200 with an error body: Auth hands http_code and message to its caller.
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/json");
  expect(response.headers.get("retry-after")).toBeNull();
  expect(await response.json()).toEqual({
    error: { http_code: httpCode, message: `sms_refused: ${reason}` },
  });
}

describe("send-sms: an allowed message", () => {
  it("is sent exactly once, with the number, code and language, and answered with an empty 200", async () => {
    const s = setup();
    const response = await s.handle(await hookRequest(EVENT, { id: "msg_a" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(await response.json()).toEqual({});
    expect(s.provider.messages).toEqual([{ to: `+${PHONE}`, code: CODE, locale: "ur" }]);
    expect(s.consume).toHaveBeenCalledExactlyOnceWith(USER, "msg_a", expect.any(AbortSignal));
  });

  it.each([[undefined], ["fr"], [7]])("falls back to English for locale %s", async (locale) => {
    const s = setup();
    await s.handle(await hookRequest({ ...EVENT, user: { ...USER, user_metadata: { locale } } }));
    expect(s.provider.messages[0]?.locale).toBe("en");
  });

  it("is not sent again when the database says the id was seen before", async () => {
    const s = setup({}, { ...OK, replayed: true });
    const response = await s.handle(await hookRequest(EVENT));
    expect([response.status, await response.json()]).toEqual([200, {}]);
    expect(s.provider.messages).toEqual([]);
  });
});

describe("send-sms: refusals", () => {
  it.each([
    ["no_allowance", 403],
    ["invalid_phone", 403],
    ["phone_change_not_supported", 403],
    ["webhook_mismatch", 403],
    ["send_cap_reached", 429],
    ["send_cap_missing", 500],
    ["unavailable", 500],
  ])("sends nothing for %s and tells Auth why", async (reason, httpCode) => {
    const s = setup({}, { allowed: false, replayed: false, reason, country: "PK" });
    await expectRefusal(await s.handle(await hookRequest(EVENT)), httpCode, reason);
    expect(s.provider.messages).toEqual([]);
  });

  it("sends nothing when the database fails or is too slow", async () => {
    for (const consume of [
      () => Promise.reject(new Error("consume_otp_send_allowance failed: 57014")),
      () => new Promise<never>(() => {}),
    ]) {
      const s = setup({ store: { consume }, timeouts: { databaseMs: 20, providerMs: 20 } });
      await expectRefusal(await s.handle(await hookRequest(EVENT)), 500, "unavailable");
      expect(s.provider.messages).toEqual([]);
    }
  });

  it("sends nothing when Auth would send the code to another number than the one checked", async () => {
    const s = setup();
    const event = { ...EVENT, sms: { otp: CODE, phone: "923000000099" } };
    await expectRefusal(await s.handle(await hookRequest(event)), 500, "destination_mismatch");
    expect(s.provider.messages).toEqual([]);
  });

  it.each([
    ["not JSON", "nope"],
    ["no user", { sms: { otp: CODE } }],
    ["no sms", { user: USER }],
    ["no code", { user: USER, sms: {} }],
  ])("refuses a signed event with %s before asking the database", async (_label, event) => {
    const s = setup();
    await expectRefusal(await s.handle(await hookRequest(event)), 500, "invalid_event");
    expect(s.consume).not.toHaveBeenCalled();
  });

  it("answers the release check as it expects, and sends nothing even with an allowance", async () => {
    const check = async (decision: SendDecision) => {
      const s = setup({}, decision);
      const code = await checkGate({
        argv: ["--env", "production", "--function-only"],
        env: {
          SUPABASE_ACCESS_TOKEN: "t",
          SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
          SEND_SMS_HOOK_SECRET: SECRET,
        },
        fetchImpl: async (url: string, init: RequestInit) =>
          url.endsWith("/functions/v1/send-sms")
            ? s.handle(new Request(url, init))
            : Response.json({ name: "mahol-prod" }),
        stdout: () => {},
        stderr: () => {},
        sleep: async () => {},
      });
      expect(s.consume).toHaveBeenCalled();
      expect(s.provider.messages).toEqual([]);
      return code;
    };
    expect(await check({ ...OK, allowed: false, reason: "no_allowance" })).toBe(0);
    expect(await check(OK)).toBe(1);
  });

  it("logs a provider timeout as its own event, since that message may still arrive", async () => {
    for (const send of [
      () => new Promise<never>(() => {}),
      // Stops on the signal, as adapters should, and reports it as a plain failure.
      (_message: unknown, { signal }: { signal: AbortSignal }) =>
        new Promise<{ ok: false; reason: "unavailable" }>((done) =>
          signal.addEventListener("abort", () => done({ ok: false, reason: "unavailable" })),
        ),
    ]) {
      const s = setup({
        provider: { name: "x", send },
        timeouts: { databaseMs: 20, providerMs: 20 },
      });
      const reply = await s.handle(await hookRequest(EVENT));
      await expectRefusal(reply, 500, "provider_unavailable");
      expect(s.logs()).toContain("sms.timeout");
      expect(s.logs()).not.toContain("sms.failed");
      expect(s.logs()).not.toContain(CODE);
      expect(s.logs()).not.toContain(PHONE);
    }
  });

  it("reports the disabled adapter and a failing one", async () => {
    const failing = (send: SmsProvider["send"]): SmsProvider => ({ name: "x", send });
    for (const [provider, reason] of [
      [disabledProvider, "provider_disabled"],
      [
        failing(async () => {
          throw new Error(`bad number ${PHONE} ${CODE}`);
        }),
        "provider_unavailable",
      ],
    ] as const) {
      const s = setup({ provider, timeouts: { databaseMs: 20, providerMs: 20 } });
      await expectRefusal(await s.handle(await hookRequest(EVENT)), 500, reason);
      expect(s.logs()).toContain("sms.failed");
      expect(s.logs()).not.toContain("sms.timeout");
      expect(s.logs()).not.toContain(CODE);
      expect(s.logs()).not.toContain(PHONE);
    }
  });

  it("refuses everything without a usable setting, and never uses up an allowance for it", async () => {
    for (const secret of [undefined, "", "whsec_short", "not-a-secret"]) {
      const s = setup({ secret });
      const response = await s.handle(await hookRequest(EVENT));
      expect([response.status, await response.json()]).toEqual([500, { error: "not_configured" }]);
      expect(s.consume).not.toHaveBeenCalled();
    }
    const s = setup({ provider: null, problem: "SMS_PROVIDER is not set" });
    await expectRefusal(await s.handle(await hookRequest(EVENT)), 500, "not_configured");
    expect(s.consume).not.toHaveBeenCalled();
    expect(s.logs()).toContain("SMS_PROVIDER is not set");
  });

  it("stays inside Auth's 5 seconds", () => {
    expect(DATABASE_TIMEOUT_MS + PROVIDER_TIMEOUT_MS).toBeLessThanOrEqual(4_000);
  });
});

describe("send-sms: forged and expired calls", () => {
  const altered = async (change: (headers: Headers) => void, body?: string) => {
    const request = await hookRequest(EVENT);
    const headers = new Headers(request.headers);
    change(headers);
    return new Request(request.url, {
      method: "POST",
      headers,
      body: body ?? (await request.text()),
    });
  };

  it.each<[string, () => Promise<Request>]>([
    ["no signature", () => altered((h) => h.delete("webhook-signature"))],
    ["no id", () => altered((h) => h.delete("webhook-id"))],
    ["no timestamp", () => altered((h) => h.delete("webhook-timestamp"))],
    ["another secret", () => hookRequest(EVENT, { secret: OTHER_SECRET })],
    [
      "a changed body",
      () => altered(() => {}, JSON.stringify({ ...EVENT, sms: { otp: "111111" } })),
    ],
    ["a captured signature under a new id", () => altered((h) => h.set("webhook-id", "msg_2"))],
    [
      "a captured signature with a fresh timestamp",
      () => altered((h) => h.set("webhook-timestamp", String(Math.floor(Date.now() / 1000) + 5))),
    ],
    ["an expired timestamp", () => hookRequest(EVENT, { at: Date.now() - 301_000 })],
    ["a timestamp from the future", () => hookRequest(EVENT, { at: Date.now() + 303_000 })],
    [
      "an unknown signature version",
      () =>
        altered((h) =>
          h.set("webhook-signature", h.get("webhook-signature")!.replace("v1,", "v2,")),
        ),
    ],
  ])("refuses %s with 401 and touches nothing", async (_label, request) => {
    const s = setup();
    const response = await s.handle(await request());
    expect([response.status, await response.json()]).toEqual([401, { error: "unauthorized" }]);
    expect(s.consume).not.toHaveBeenCalled();
    expect(s.provider.messages).toEqual([]);
  });

  it("answers only POST, and refuses an oversized body", async () => {
    const s = setup();
    expect((await s.handle(new Request("https://hook.test/"))).status).toBe(405);
    expect((await s.handle(await hookRequest("x".repeat(70_000)))).status).toBe(413);
  });
});

describe("send-sms: logs", () => {
  it("carry the outcome and country, never the phone, the code or the signature", async () => {
    const request = await hookRequest(EVENT);
    const signature = request.headers.get("webhook-signature")!.slice(3);
    const sent = setup();
    await sent.handle(request);
    const refused = setup(
      {},
      { allowed: false, replayed: false, reason: "no_allowance", country: "PK" },
    );
    await refused.handle(await hookRequest(EVENT));
    const forged = setup();
    await forged.handle(await hookRequest(EVENT, { secret: OTHER_SECRET }));

    expect(sent.logs()).toContain('"country":"PK"');
    expect(refused.logs()).toContain("no_allowance");
    expect(forged.logs()).toContain("bad_signature");
    for (const logs of [sent.logs(), refused.logs(), forged.logs()]) {
      for (const secret of [PHONE, CODE, signature, USER.id]) expect(logs).not.toContain(secret);
    }
  });
});

describe("send-sms: the hourly limit in the logs", () => {
  it("says that 80% is reached, once per such send and without any detail, and still sends", async () => {
    const near = setup({}, { ...OK, nearCap: true });
    expect((await near.handle(await hookRequest(EVENT))).status).toBe(200);
    expect(near.provider.messages).toHaveLength(1);
    expect(near.logs().match(/sms\.cap_near/g)).toHaveLength(1);
    for (const secret of [PHONE, CODE, USER.id]) expect(near.logs()).not.toContain(secret);

    const usual = setup();
    await usual.handle(await hookRequest(EVENT));
    expect(usual.logs()).not.toContain("sms.cap_near");
  });

  it("reports a limit that stops real sign-ins as an error, a refused direct call as a warning", async () => {
    const levels = async (reason: string) => {
      const s = setup({}, { allowed: false, replayed: false, reason, country: "PK" });
      await s.handle(await hookRequest(EVENT));
      return s.logs();
    };
    for (const reason of ["send_cap_reached", "send_cap_missing"]) {
      expect(await levels(reason)).toContain('"level":"error"');
    }
    expect(await levels("no_allowance")).not.toContain('"level":"error"');
  });
});

describe("Standard Webhooks", () => {
  it("accepts a signature made by an independent implementation, among others in the header", async () => {
    const key = Buffer.alloc(32, 7);
    const now = 1_798_000_000_000;
    const mac = createHmac("sha256", key)
      .update(`msg_x.${now / 1000}.{"a":1}`)
      .digest("base64");
    const headers = new Headers({
      "webhook-id": "msg_x",
      "webhook-timestamp": String(now / 1000),
      "webhook-signature": `v1a,zzz v1,AAAA v1,${mac}`,
    });
    const args = { key: parseWebhookSecret(SECRET)!, headers, now };
    expect(await verifyWebhook({ ...args, body: '{"a":1}' })).toEqual({ ok: true, id: "msg_x" });
    expect(await verifyWebhook({ ...args, body: '{"a":2}' })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("reads only well-formed secrets of 24 to 64 bytes", () => {
    const b64 = (n: number) => Buffer.alloc(n, 1).toString("base64");
    expect(parseWebhookSecret(`v1,whsec_${b64(24)}`)).toHaveLength(24);
    expect(parseWebhookSecret(`whsec_${b64(64)}`)).toHaveLength(64);
    for (const bad of [
      undefined,
      "",
      b64(32),
      `v1,whsec_${b64(23)}`,
      `v1,whsec_${b64(65)}`,
      "v1,whsec_***",
    ]) {
      expect(parseWebhookSecret(bad)).toBeNull();
    }
  });
});

describe("the provider setting", () => {
  const LOCAL = "http://kong:8000";
  const HOSTED = "https://abcdefghijklmnopqrst.supabase.co";

  it("has no default: an unset or unknown name is a problem", () => {
    for (const name of [undefined, "", "Test", "twilio"]) {
      expect(selectProvider({ name, supabaseUrl: LOCAL })).toHaveProperty("problem");
    }
  });

  it("allows `disabled` anywhere and `test` on the local stack only", () => {
    expect(selectProvider({ name: "disabled", supabaseUrl: HOSTED })).toEqual({
      provider: disabledProvider,
    });
    expect(selectProvider({ name: "test", supabaseUrl: LOCAL })).toHaveProperty("provider");
    for (const supabaseUrl of [
      HOSTED,
      undefined,
      "",
      "nonsense",
      "https://kong",
      "http://kong.example.com",
    ]) {
      expect(isLocalStack(supabaseUrl)).toBe(false);
      expect(selectProvider({ name: "test", supabaseUrl })).toEqual({
        problem: "SMS_PROVIDER=test is refused on a deployed environment",
      });
    }
  });
});

describe("the allowance store", () => {
  const client = (result: { data: unknown; error: { message: string; code?: string } | null }) => {
    const rpc = vi.fn(() => ({ abortSignal: async () => result }));
    return { rpc, store: createAllowanceStore({ rpc } as RpcClient) };
  };
  const signal = new AbortController().signal;

  it("passes the user object unchanged and reads the answer strictly", async () => {
    const { rpc, store } = client({ data: { ...OK }, error: null });
    expect(await store.consume(USER, "msg_1", signal)).toEqual(OK);
    expect(rpc).toHaveBeenCalledWith("consume_otp_send_allowance", {
      p_user: USER,
      p_webhook_id: "msg_1",
    });

    const near = client({ data: { ...OK, near_cap: true }, error: null });
    expect((await near.store.consume(USER, "m", signal)).nearCap).toBe(true);

    for (const data of [null, {}, { allowed: "true" }, { allowed: 1, replayed: false }]) {
      expect((await client({ data, error: null }).store.consume(USER, "m", signal)).allowed).toBe(
        false,
      );
    }
  });

  it("throws the database code only, never its message", async () => {
    const { store } = client({ data: null, error: { message: `phone ${PHONE}`, code: "22023" } });
    await expect(store.consume(USER, "m", signal)).rejects.toThrow(
      /^consume_otp_send_allowance failed: 22023$/,
    );
  });
});
