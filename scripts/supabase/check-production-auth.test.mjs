// Unit tests for check-production-auth.mjs. fetch is mocked: no network.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { run } from "./check-production-auth.mjs";
import { BEFORE_USER_CREATED_URI } from "./hosted-auth-config.mjs";

const REF = "abcdefghijklmnopqrst";
const TOKEN = "fake-access-token-for-unit-tests";
const KEY = "fake-server-key-for-unit-tests";
const HOOK = {
  hook_before_user_created_enabled: true,
  hook_before_user_created_uri: BEFORE_USER_CREATED_URI,
};

const EMAIL_KEY = "E".repeat(43);
const EMAIL_SECRET = `v1,whsec_${EMAIL_KEY}=`;
/** Production as planned: Google and e-mail on, phone off, our Send Email hook on. */
const SIGN_IN = {
  external_google_enabled: true,
  external_google_client_id: "123-abc.apps.googleusercontent.com",
  external_email_enabled: true,
  external_phone_enabled: false,
  mailer_autoconfirm: false,
  mailer_otp_exp: 600,
  mailer_otp_length: 8,
  rate_limit_email_sent: 1_000_000,
  hook_send_email_enabled: true,
  hook_send_email_uri: `https://${REF}.supabase.co/functions/v1/send-email`,
};

async function check({
  auth: given = {},
  name = "mahol-prod",
  env = {},
  keyStatus = 200,
  authStatus = 200,
  smsPerHour = 0,
}) {
  const auth = { ...SIGN_IN, ...given };
  const calls = [];
  const lines = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(`${init.method ?? "GET"} ${new URL(url).pathname}`);
    if (url.includes("/rest/v1/")) {
      return Response.json([{ id: true, sms_sends_per_hour: smsPerHour }], { status: keyStatus });
    }
    if (url.endsWith("/config/auth")) return Response.json(auth, { status: authStatus });
    return Response.json({ id: REF, name });
  };
  const print = (line) => lines.push(line);
  const code = await run({
    env: { SUPABASE_ACCESS_TOKEN: TOKEN, SUPABASE_PROJECT_REF: REF, ...env },
    fetchImpl,
    stdout: print,
    stderr: print,
    sleep: async () => {},
  });
  const out = lines.join("\n");
  assert.ok(!out.includes(TOKEN) && !out.includes(KEY) && !out.includes(EMAIL_KEY), "no secret is printed");
  assert.ok(calls.every((call) => call.startsWith("GET ")), "it only reads");
  return { code, out, calls };
}

describe("check-production-auth.mjs", () => {
  it("passes with sign-ups off, or with our hook on", async () => {
    assert.equal((await check({ auth: { disable_signup: true, sms_autoconfirm: false } })).code, 0);
    const hooked = { ...HOOK, disable_signup: false, sms_autoconfirm: false };
    assert.equal((await check({ auth: hooked })).code, 0);
  });

  it("fails when sign-ups are open and the hook is off, elsewhere or unknown", async () => {
    for (const hook of [
      {},
      { ...HOOK, hook_before_user_created_enabled: false },
      { ...HOOK, hook_before_user_created_uri: "pg-functions://postgres/public/other" },
      { hook_before_user_created_enabled: true },
    ]) {
      for (const signup of [{ disable_signup: false }, {}]) {
        const { code, out } = await check({ auth: { sms_autoconfirm: false, ...signup, ...hook } });
        assert.equal(code, 1);
        assert.match(out, /::error .*Anyone could create an account/);
      }
    }
  });

  it("fails when a phone could be confirmed without a code, also when the setting is missing", async () => {
    for (const setting of [{ sms_autoconfirm: true }, {}]) {
      const { code, out } = await check({ auth: { ...HOOK, ...setting } });
      assert.equal(code, 1);
      assert.match(out, /confirmed without a code/);
    }
  });

  it("checks the server key only when there is one; a refused key fails, no answer is not a pass", async () => {
    const auth = { ...HOOK, sms_autoconfirm: false };
    const without = await check({ auth });
    assert.ok(!without.calls.some((call) => call.includes("/rest/")));
    assert.match(without.out, /::notice title=Server key not checked/);
    const env = { SUPABASE_SECRET_KEY: KEY };
    for (const [keyStatus, code] of [[200, 0], [404, 0], [401, 1], [403, 1], [503, 2]]) {
      assert.equal((await check({ auth, env, keyStatus })).code, code, String(keyStatus));
    }
  });

  it("can't be fooled into a pass: staging project, no answer, missing settings", async () => {
    const auth = { ...HOOK, sms_autoconfirm: false };
    assert.equal((await check({ auth, name: "mahol-staging" })).code, 2);
    assert.equal((await check({ auth, authStatus: 503 })).code, 2);
    assert.equal((await check({ auth, env: { SUPABASE_ACCESS_TOKEN: "" } })).code, 2);
    assert.equal((await check({ auth, env: { SUPABASE_PROJECT_REF: "x" } })).code, 2);
  });

  it("passes with phone sign-in off and is refused with it on, unless phone codes are switched on", async () => {
    const auth = { ...HOOK, sms_autoconfirm: false };
    const phone = { ...auth, external_phone_enabled: true };
    assert.equal((await check({ auth })).code, 0);
    const refused = await check({ auth: phone });
    assert.equal(refused.code, 1);
    assert.match(refused.out, /Phone sign-in is on in Auth/);
    assert.equal((await check({ auth: phone, env: { SEND_SMS_HOOK: "ON" } })).code, 1);
    assert.equal((await check({ auth: phone, env: { SEND_SMS_HOOK: "on" } })).code, 0);
    // The hook goes on first, while phone sign-in is still closed. Our own number can't be asked for then.
    assert.equal((await check({ auth, env: { SEND_SMS_HOOK: "on" } })).code, 0);
    const probe = { SEND_SMS_HOOK: "on", SMS_HOOK_PROBE_PHONE_SET: "true" };
    assert.match((await check({ auth, env: probe })).out, /::error .*SMS_HOOK_PROBE_PHONE is set while/);
    assert.equal((await check({ auth: phone, env: probe })).code, 0);
  });

  it("refuses when Google, e-mail or the Send Email hook is off, or anything is confirmed without a code", async () => {
    for (const [wrong, message] of [
      [{ external_google_enabled: false }, /Google is off/],
      [{ external_google_client_id: "" }, /Google is off/],
      [{ external_email_enabled: false }, /by e-mail is off/],
      [{ hook_send_email_enabled: false }, /Send Email hook is off/],
      [{ hook_send_email_uri: "https://example.test" }, /Send Email hook is off/],
      [{ mailer_autoconfirm: true }, /E-mail addresses could be confirmed/],
      [{ external_anonymous_users_enabled: true }, /Anonymous/],
      [{ sms_test_otp: "923000000001=123456" }, /test OTP/],
    ]) {
      const { code, out } = await check({ auth: { ...HOOK, sms_autoconfirm: false, ...wrong } });
      assert.equal(code, 1, JSON.stringify(wrong));
      assert.match(out, message);
    }
  });

  it("refuses automatic confirmation of e-mail addresses, whatever else is right", async () => {
    // Otherwise a direct sign-up with a password could take somebody else's address.
    const auth = { ...HOOK, sms_autoconfirm: false, external_email_enabled: true, mailer_autoconfirm: true };
    const { code, out } = await check({ auth });
    assert.equal(code, 1);
    assert.match(out, /E-mail addresses could be confirmed without a code/);
    assert.equal((await check({ auth: { ...auth, mailer_autoconfirm: undefined } })).code, 1);
  });

  it("refuses e-mail codes that live longer than 10 minutes or don't have 8 digits", async () => {
    const auth = { ...HOOK, sms_autoconfirm: false };
    for (const seconds of [601, 3600, 0, undefined, "600"]) {
      const { code, out } = await check({ auth: { ...auth, mailer_otp_exp: seconds } });
      assert.equal(code, 1, String(seconds));
      assert.match(out, /must expire after 600 seconds at most/);
    }
    for (const digits of [6, 7, 10, undefined]) {
      const { code, out } = await check({ auth: { ...auth, mailer_otp_length: digits } });
      assert.equal(code, 1, String(digits));
      assert.match(out, /must have 8 digits/);
    }
    assert.equal((await check({ auth: { ...auth, mailer_otp_exp: 300 } })).code, 0);
    // With e-mail sign-in off that is the finding, not the codes.
    const off = await check({ auth: { ...auth, external_email_enabled: false, mailer_otp_exp: 3600 } });
    assert.doesNotMatch(off.out, /must expire/);
  });

  it("only warns about Auth's copy of the hook secret, because the API's format isn't known", async () => {
    const env = { SEND_EMAIL_HOOK_SECRET: EMAIL_SECRET };
    const hash = createHash("sha256").update(EMAIL_SECRET).digest("hex");
    for (const [stored, warned] of [
      [EMAIL_SECRET, false],
      [hash, false],
      [undefined, true],
      ["0".repeat(64), true],
      ["v1,whsec_other", true],
    ]) {
      const auth = { ...HOOK, sms_autoconfirm: false, hook_send_email_secrets: stored };
      const { code, out } = await check({ auth, env });
      assert.equal(code, 0, stored);
      assert.equal(/::warning title=Send Email hook secret not confirmed/.test(out), warned, stored);
    }
  });

  it("warns, without stopping, about a low e-mail limit in Auth and an open second lock for SMS", async () => {
    const auth = { ...HOOK, sms_autoconfirm: false };
    const low = await check({ auth: { ...auth, rate_limit_email_sent: 30 } });
    assert.equal(low.code, 0);
    assert.match(low.out, /::warning title=Auth's hourly e-mail limit is low/);
    const env = { SUPABASE_SECRET_KEY: KEY };
    assert.match((await check({ auth, env, smsPerHour: 30 })).out, /::warning title=Second lock for SMS/);
    assert.doesNotMatch((await check({ auth, env })).out, /::warning/);
  });
});
