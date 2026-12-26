import { createClient } from "@supabase/supabase-js";
import { DEFAULT_PHONE_COUNTRIES } from "@mahol/core";
import { createOtpSendAllowance, isPhoneBlockedForSignup, type Database } from "@mahol/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { INTEGRATION } from "@/app/p/[id]/_lib/integration-support";
import { handleOtpRequest } from "@/lib/auth-otp";
import { createSendSmsHandler } from "../../../../supabase/functions/send-sms/handler.ts";
import {
  createTestProvider,
  disabledProvider,
} from "../../../../supabase/functions/send-sms/provider.ts";
import {
  createAllowanceStore,
  type RpcClient,
} from "../../../../supabase/functions/send-sms/store.ts";
// @ts-expect-error plain JavaScript without types; the value the deploy scripts set
import { SMS_RATE_LIMIT_BEHIND_HOOK } from "../../../../scripts/supabase/auth-sms-cap.mjs";
import {
  serveHook,
  stackSql,
  startAuthServer,
  type AuthServer,
  type HookServer,
} from "./auth-server";
import { SECRET } from "./fixtures";

/**
 * The sign-in gate end to end against the LOCAL stack (E2E_SUPABASE=1, E2E_SUPABASE_ADMIN_KEY and
 * Docker; the CI e2e job has all three). Real: Supabase Auth itself (auth-server.ts), its signature,
 * the send-sms handler and store, the allowance functions in Postgres, and handleOtpRequest. The
 * `test` adapter stands in for the message provider.
 *
 * It also records how this Auth version behaves (docs/runbooks/deploy.md, "Send SMS hook"), so an
 * upgrade that changes any of it fails here first.
 */
const ADMIN_KEY = process.env.E2E_SUPABASE_ADMIN_KEY;
/** Fits the Pakistani pattern and is nobody's number; not a test number, so it does reach the hook. */
const PHONE = "+923000000000";
const OTHER_PHONE = "+923000000009";
const TEST_NUMBER = "+923000000093";
const CODE = "123456";
/** Auth's own hourly limit: low, so a test can use it up. Restarting the server resets it. */
const HOURLY_CAP = 4;

describe.skipIf(!INTEGRATION || !ADMIN_KEY)("Send SMS hook behind a real Auth server", () => {
  // A skipped describe still runs its body, so the client needs some URL without a stack too.
  const apiUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
  const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient<Database>(apiUrl, ADMIN_KEY ?? "missing", noSession);
  const provider = createTestProvider();
  let hook: HookServer;
  let auth: AuthServer;

  const start = (overrides: Record<string, string> = {}) =>
    startAuthServer(apiUrl, {
      GOTRUE_HOOK_SEND_SMS_ENABLED: "true",
      GOTRUE_HOOK_SEND_SMS_URI: hook.uri,
      GOTRUE_HOOK_SEND_SMS_SECRETS: SECRET,
      GOTRUE_RATE_LIMIT_SMS_SENT: String(HOURLY_CAP),
      GOTRUE_SMS_MAX_FREQUENCY: "1s",
      ...overrides,
    });

  async function call(method: string, path: string, body: unknown, token?: string) {
    const response = await fetch(`${auth.url}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }
  const directOtp = (phone: string) => call("POST", "/otp", { phone, create_user: true });
  const verify = (phone: string, token: string) =>
    call("POST", "/verify", { phone, token, type: "sms" });

  /** Our own POST /auth/otp from the allowance on, against the test Auth server. */
  const viaRoute = (phone: string) =>
    handleOtpRequest(
      { phone, turnstileToken: "tok", locale: "ur" },
      {
        countries: async () => DEFAULT_PHONE_COUNTRIES,
        verifyCaptcha: async () => ({ ok: true }),
        limits: { check: async () => ({ allowed: true }), required: true },
        isBlocked: (to) => isPhoneBlockedForSignup(admin, to),
        allowSend: (to) => createOtpSendAllowance(admin, to),
        ip: null,
        allowSignup: async () => true,
        sendOtp: async ({ phone: to, shouldCreateUser, locale }) => {
          const client = createClient(apiUrl, "unused-by-the-test-server", {
            ...noSession,
            global: {
              fetch: (input, init) =>
                fetch(String(input).replace(`${apiUrl}/auth/v1`, auth.url), init),
            },
          });
          return client.auth.signInWithOtp({
            phone: to,
            options: { channel: "sms", shouldCreateUser, data: { locale } },
          });
        },
        log: () => {},
      },
    );

  async function findUser(phone: string) {
    const { data, error } = await admin.auth.admin.listUsers({ perPage: 1000 });
    if (error) throw error;
    return data.users.find((user) => user.phone === phone.slice(1));
  }
  async function removeUsers() {
    for (const phone of [PHONE, OTHER_PHONE, TEST_NUMBER]) {
      const user = await findUser(phone);
      if (user) await admin.auth.admin.deleteUser(user.id);
    }
  }

  /** Our own hourly limit (app_settings.sms_sends_per_hour). */
  const setSendCap = async (cap: number) => {
    const { error } = await admin
      .from("app_settings")
      .update({ sms_sends_per_hour: cap })
      .eq("id", true);
    if (error) throw error;
  };
  const shiftSends = (minutes: number) =>
    stackSql(
      apiUrl,
      `update private.sms_hook_decisions set created_at = created_at - interval '${minutes} minutes'`,
    );

  beforeAll(async () => {
    await setSendCap(500); // Repeated local runs must not use up the default.
    hook = await serveHook(
      createSendSmsHandler({
        secret: SECRET,
        provider,
        store: createAllowanceStore(admin as unknown as RpcClient),
      }),
    );
    await removeUsers();
  });
  beforeEach(() => {
    provider.messages.length = 0;
    hook.requests.length = 0;
  });
  afterAll(async () => {
    await removeUsers();
    await setSendCap(30);
    await hook?.close();
  });

  describe("with the hook answering", () => {
    beforeAll(async () => {
      auth = await start();
    }, 60_000);
    afterAll(() => auth?.stop());

    it("our own route delivers exactly one code, and that code signs in", async () => {
      expect(await viaRoute(PHONE)).toEqual({ status: 200, body: { ok: true } });
      expect(provider.messages).toEqual([
        { to: PHONE, code: expect.stringMatching(/^\d{6}$/), locale: "ur" },
      ]);
      const signedIn = await verify(PHONE, provider.messages[0]!.code);
      expect(signedIn.status).toBe(200);
    });

    it("a phone change by that signed-in user sends nothing and changes nothing", async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100)); // Auth's per-user pause
      await viaRoute(PHONE);
      const session = await verify(PHONE, provider.messages[0]!.code);
      provider.messages.length = 0;
      const token = String(session.body.access_token);

      const change = await call("PUT", "/user", { phone: OTHER_PHONE }, token);
      expect(change).toMatchObject({
        status: 403,
        body: { msg: "sms_refused: phone_change_not_supported" },
      });
      expect(provider.messages).toEqual([]);
      expect((await findUser(PHONE))?.new_phone ?? "").toBe("");
    });

    it("a repeated delivery of the same webhook sends nothing more", async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
      await viaRoute(PHONE);
      expect(provider.messages).toHaveLength(1);
      const [delivered] = hook.requests;
      const repeat = await createSendSmsHandler({
        secret: SECRET,
        provider,
        store: createAllowanceStore(admin as unknown as RpcClient),
      })(delivered!.clone());
      expect(repeat.status).toBe(200);
      expect(provider.messages).toHaveLength(1);
    });

    it("a direct call sends nothing, says why, leaves no user, but does use up the hourly cap", async () => {
      auth.stop();
      auth = await start(); // a fresh cap
      for (let i = 0; i < HOURLY_CAP; i++) {
        expect(await directOtp(OTHER_PHONE)).toMatchObject({
          status: 403,
          body: { msg: "sms_refused: no_allowance" },
        });
      }
      expect(provider.messages).toEqual([]);
      expect(await findUser(OTHER_PHONE)).toBeUndefined();

      // Why Auth's cap is raised behind the hook (docs/runbooks/deploy.md): it counts before the hook.
      hook.requests.length = 0;
      expect(await viaRoute(PHONE)).toMatchObject({ status: 429, body: { error: "rate_limited" } });
      expect(hook.requests).toHaveLength(0);

      // Test numbers are answered before the cap and the hook.
      expect((await directOtp(TEST_NUMBER)).status).toBe(200);
      expect((await verify(TEST_NUMBER, CODE)).status).toBe(200);
      expect(hook.requests).toHaveLength(0);
    }, 60_000);
  });

  describe("with Auth's limit raised, as behind a proven hook", () => {
    beforeAll(async () => {
      auth = await start({ GOTRUE_RATE_LIMIT_SMS_SENT: String(SMS_RATE_LIMIT_BEHIND_HOOK) });
    }, 60_000);
    afterAll(() => auth?.stop());

    it("many direct calls send nothing, and a normal sign-in still gets exactly one code", async () => {
      const calls = 60; // Twice the old limit.
      for (let i = 0; i < calls; i++) {
        expect(await directOtp(OTHER_PHONE)).toMatchObject({
          status: 403,
          body: { msg: "sms_refused: no_allowance" },
        });
      }
      expect(provider.messages).toEqual([]);
      expect(await viaRoute(PHONE)).toEqual({ status: 200, body: { ok: true } });
      expect(provider.messages).toHaveLength(1);
      expect((await verify(PHONE, provider.messages[0]!.code)).status).toBe(200);
      expect(hook.requests).toHaveLength(calls + 1);
    }, 60_000);

    it("a direct call for a banned number gets the same answer as for any other; our route says why", async () => {
      const block = (on: boolean) =>
        stackSql(
          apiUrl,
          on
            ? `select private.block_phone_hash(private.phone_hash('${OTHER_PHONE}'), 'banned')`
            : `delete from private.phone_blocks where phone_hash = private.phone_hash('${OTHER_PHONE}')`,
        );
      await removeUsers();
      const others = await directOtp(OTHER_PHONE);
      expect(others.status).toBe(403);
      try {
        block(true);
        // Status, code, message and shape, byte for byte.
        expect(await directOtp(OTHER_PHONE)).toEqual(others);
        expect(await viaRoute(OTHER_PHONE)).toEqual({
          status: 403,
          body: { ok: false, error: "phone_blocked" },
        });
        expect(provider.messages).toEqual([]);
        expect(await findUser(OTHER_PHONE)).toBeUndefined();
      } finally {
        block(false);
      }
    }, 20_000);

    it("our own limit refuses the next sign-in, and lets it through after the hour", async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100)); // Auth's per-user pause
      shiftSends(61); // Earlier tests' sends.
      await setSendCap(1);
      try {
        expect((await viaRoute(PHONE)).status).toBe(200);
        expect(await viaRoute(OTHER_PHONE)).toEqual({
          status: 429,
          body: { ok: false, error: "rate_limited" },
        });
        expect(provider.messages).toHaveLength(1);
        expect(await findUser(OTHER_PHONE)).toBeUndefined();
        shiftSends(61);
        expect((await viaRoute(OTHER_PHONE)).status).toBe(200);
        expect(provider.messages).toHaveLength(2);
        expect(provider.messages[1]!.to).toBe(OTHER_PHONE);
      } finally {
        await setSendCap(500);
        await removeUsers();
      }
    }, 60_000);
  });

  describe("with the hook unreachable (not deployed, or down)", () => {
    beforeAll(async () => {
      auth = await start({ GOTRUE_HOOK_SEND_SMS_URI: "http://host.docker.internal:9/none" });
    }, 60_000);
    afterAll(() => auth?.stop());

    it("test numbers still sign in, and any other number gets nothing", async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
      expect((await directOtp(TEST_NUMBER)).status).toBe(200);
      expect((await verify(TEST_NUMBER, CODE)).status).toBe(200);
      expect((await viaRoute(OTHER_PHONE)).body).toMatchObject({ ok: false, error: "sms_failed" });
      expect(provider.messages).toEqual([]);
    }, 20_000);
  });

  it("with the `disabled` adapter (staging today) a real number gets nothing and is told so", async () => {
    const disabled = await serveHook(
      createSendSmsHandler({
        secret: SECRET,
        provider: disabledProvider,
        store: createAllowanceStore(admin as unknown as RpcClient),
      }),
    );
    auth = await start({ GOTRUE_HOOK_SEND_SMS_URI: disabled.uri });
    try {
      await createOtpSendAllowance(admin, OTHER_PHONE);
      expect(await directOtp(OTHER_PHONE)).toMatchObject({
        status: 500,
        body: { msg: "sms_refused: provider_disabled" },
      });
      expect(await viaRoute(OTHER_PHONE)).toEqual({
        status: 502,
        body: { ok: false, error: "sms_failed" },
      });
      expect(await findUser(OTHER_PHONE)).toBeUndefined();
    } finally {
      auth.stop();
      await disabled.close();
    }
  }, 60_000);

  it("needs no Twilio settings once the hook is on", async () => {
    auth = await start({
      GOTRUE_SMS_PROVIDER: "",
      GOTRUE_SMS_TWILIO_ACCOUNT_SID: "",
      GOTRUE_SMS_TWILIO_AUTH_TOKEN: "",
      GOTRUE_SMS_TWILIO_MESSAGE_SERVICE_SID: "",
    });
    try {
      expect((await viaRoute(OTHER_PHONE)).status).toBe(200);
      expect(provider.messages).toHaveLength(1);
    } finally {
      auth.stop();
    }
  }, 60_000);
});
