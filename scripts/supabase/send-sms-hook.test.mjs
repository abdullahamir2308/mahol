// Unit tests for the Send SMS hook scripts: the hook part of hosted-auth-config.mjs (staging),
// release-send-sms-hook.mjs (production) and check-send-sms-gate.mjs. fetch is mocked: no network.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { run as checkGate, TEST_NUMBER } from "./check-send-sms-gate.mjs";
import { run as applyStaging } from "./hosted-auth-config.mjs";
import { run as applyProduction } from "./release-send-sms-hook.mjs";

const TOKEN = "fake-access-token-for-unit-tests";
const REF = "abcdefghijklmnopqrst";
const SECRET = `v1,whsec_${Buffer.alloc(32, 7).toString("base64")}`;
const URI = `https://${REF}.supabase.co/functions/v1/send-sms`;
const ENV = {
  SUPABASE_ACCESS_TOKEN: TOKEN,
  SUPABASE_PROJECT_REF: REF,
  STAGING_URL: "https://mahol-staging.vercel.app",
  SEND_SMS_HOOK_SECRET: SECRET,
  SMS_PROVIDER: "disabled",
};

/** A Management API that stores what it is given; `readSecret` is how it gives the hook secret back. */
function api({ name, auth = {}, readSecret = (value) => value, ignore = [] }) {
  const state = { ...auth };
  const patches = [];
  const fetchImpl = async (url, init) => {
    if (init.method === "PATCH") {
      const body = JSON.parse(init.body);
      patches.push(body);
      for (const [key, value] of Object.entries(body)) if (!ignore.includes(key)) state[key] = value;
    }
    if (!url.endsWith("/config/auth")) return Response.json({ id: REF, name });
    const shown = { ...state };
    if (shown.hook_send_sms_secrets) shown.hook_send_sms_secrets = readSecret(shown.hook_send_sms_secrets);
    return Response.json(shown);
  };
  return { fetchImpl, patches, state };
}

async function invoke(run, argv, { env = ENV, fetchImpl }) {
  const lines = [];
  const print = (line) => lines.push(line);
  const code = await run({ argv, env, fetchImpl, stdout: print, stderr: print, sleep: async () => {} });
  const out = lines.join("\n");
  assert.ok(!out.includes(SECRET) && !out.includes(TOKEN), "no secret is printed");
  return { code, out };
}

const STAGING = ["--env", "staging"];

describe("staging: hosted-auth-config.mjs and the Send SMS hook", () => {
  const hash = (value) => createHash("sha256").update(value).digest("hex");

  for (const [label, readSecret] of [
    ["as it is", (v) => v],
    ["hashed", hash],
  ]) {
    it(`switches the hook on in one PATCH, then changes nothing (secret read back ${label})`, async () => {
      const fake = api({ name: "mahol-staging", readSecret });
      const first = await invoke(applyStaging, STAGING, fake);
      assert.equal(first.code, 0, first.out);
      assert.equal(fake.patches.length, 1);
      assert.equal(fake.patches[0].hook_send_sms_enabled, true);
      assert.equal(fake.patches[0].hook_send_sms_uri, URI);
      assert.equal(fake.patches[0].hook_send_sms_secrets, SECRET);
      assert.ok(fake.patches[0].sms_test_otp, "the test numbers are set in the same PATCH");
      assert.match(first.out, /hook_send_sms_secrets: \(empty\) -> \[redacted\]/);
      const second = await invoke(applyStaging, STAGING, fake);
      assert.match(second.out, /already up to date/);
      assert.equal(fake.patches.length, 1);
    });
  }

  it("succeeds when the API never gives the secret back, writing it again next time", async () => {
    const fake = api({ name: "mahol-staging", readSecret: () => "" });
    assert.equal((await invoke(applyStaging, STAGING, fake)).code, 0);
    assert.equal((await invoke(applyStaging, STAGING, fake)).code, 0);
    assert.deepEqual(fake.patches[1], { hook_send_sms_secrets: SECRET });
  });

  it("replaces a Postgres hook, and writes a rotated secret", async () => {
    const fake = api({
      name: "mahol-staging",
      auth: { hook_send_sms_enabled: true, hook_send_sms_uri: "pg-functions://postgres/private/hook_send_sms" },
    });
    assert.equal((await invoke(applyStaging, STAGING, fake)).code, 0);
    assert.equal(fake.state.hook_send_sms_uri, URI);
    fake.state.hook_send_sms_secrets = "v1,whsec_old";
    assert.equal((await invoke(applyStaging, STAGING, fake)).code, 0);
    assert.deepEqual(fake.patches[1], { hook_send_sms_secrets: SECRET });
  });

  it("SEND_SMS_HOOK=off switches it off and keeps it off, test numbers untouched", async () => {
    const fake = api({ name: "mahol-staging" });
    await invoke(applyStaging, STAGING, fake);
    const env = { ...ENV, SEND_SMS_HOOK: "off" };
    assert.equal((await invoke(applyStaging, STAGING, { ...fake, env })).code, 0);
    assert.deepEqual(fake.patches[1], { hook_send_sms_enabled: false });
    assert.match((await invoke(applyStaging, STAGING, { ...fake, env })).out, /already up to date/);
  });

  it("leaves the hook alone without a secret, and says so", async () => {
    const fake = api({ name: "mahol-staging" });
    const env = { ...ENV, SEND_SMS_HOOK_SECRET: "" };
    const { code, out } = await invoke(applyStaging, STAGING, { ...fake, env });
    assert.equal(code, 0);
    assert.match(out, /SEND_SMS_HOOK_SECRET is not set, left as it is/);
    assert.ok(!Object.keys(fake.patches[0]).some((key) => key.startsWith("hook_send_sms")));
  });

  it("refuses a malformed secret or switch before any request; a dry run changes nothing", async () => {
    for (const bad of [{ SEND_SMS_HOOK_SECRET: "whsec_x" }, { SEND_SMS_HOOK: "maybe" }]) {
      const { code } = await invoke(applyStaging, STAGING, {
        env: { ...ENV, ...bad },
        fetchImpl: () => assert.fail("no request expected"),
      });
      assert.equal(code, 2);
    }
    const fake = api({ name: "mahol-staging" });
    assert.equal((await invoke(applyStaging, [...STAGING, "--dry-run"], fake)).code, 0);
    assert.equal(fake.patches.length, 0);
  });
});

describe("production: release-send-sms-hook.mjs", () => {
  it("changes the three hook keys only, then nothing", async () => {
    const fake = api({ name: "mahol-prod", auth: { site_url: "https://x.test" } });
    const first = await invoke(applyProduction, [], fake);
    assert.equal(first.code, 0, first.out);
    assert.match(first.out, /nobody can receive a sign-in code/);
    assert.deepEqual(fake.patches, [
      { hook_send_sms_enabled: true, hook_send_sms_uri: URI, hook_send_sms_secrets: SECRET },
    ]);
    assert.match((await invoke(applyProduction, [], fake)).out, /already up to date/);
    assert.equal(fake.patches.length, 1);
  });

  it("refuses the test adapter, a missing one and a bad secret before any request", async () => {
    for (const bad of [
      { SMS_PROVIDER: "test" },
      { SMS_PROVIDER: "" },
      { SEND_SMS_HOOK_SECRET: "" },
      { SEND_SMS_HOOK_SECRET: "v1,whsec_short" },
      { SUPABASE_ACCESS_TOKEN: "" },
      { SUPABASE_PROJECT_REF: "x" },
    ]) {
      const { code } = await invoke(applyProduction, [], {
        env: { ...ENV, ...bad },
        fetchImpl: () => assert.fail("no request expected"),
      });
      assert.equal(code, 2, JSON.stringify(Object.keys(bad)));
    }
  });

  it("refuses any test OTP number, and a staging or nameless project, without a PATCH", async () => {
    for (const fake of [
      api({ name: "mahol-prod", auth: { sms_test_otp: "923000000001=123456" } }),
      api({ name: "mahol-prod", auth: { sms_test_otp: "garbage" } }),
      api({ name: "mahol-staging" }),
      api({}),
    ]) {
      for (const argv of [[], ["--dry-run"]]) {
        const { code, out } = await invoke(applyProduction, argv, fake);
        assert.equal(code, 2);
        assert.ok(!out.includes("923000000001") && !out.includes("123456"));
      }
      assert.equal(fake.patches.length, 0);
    }
  });

  it("a dry run changes nothing; an ignored key fails", async () => {
    const dry = api({ name: "mahol-prod" });
    assert.equal((await invoke(applyProduction, ["--dry-run"], dry)).code, 0);
    assert.equal(dry.patches.length, 0);
    const ignoring = api({ name: "mahol-prod", ignore: ["hook_send_sms_uri"] });
    const { code, out } = await invoke(applyProduction, [], ignoring);
    assert.equal(code, 1);
    assert.match(out, /did not take effect: hook_send_sms_uri/);
  });
});

describe("check-send-sms-gate.mjs", () => {
  const refused = (reason) =>
    Response.json({ code: 403, error_code: "unknown", msg: `sms_refused: ${reason}` }, { status: 403 });
  const limited = () => Response.json({ code: 429, error_code: "over_sms_send_rate_limit", msg: "x" }, { status: 429 });

  /** A project whose hook works; `replies` overrides one endpoint. */
  function project(replies = {}) {
    const calls = [];
    const fetchImpl = async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : undefined;
      const path = new URL(url).pathname.replace("/auth/v1", "");
      calls.push({ method: init.method, path, body, headers: init.headers });
      const phone = body?.phone;
      if (path.endsWith("/api-keys")) {
        return Response.json([
          { name: "service_role", type: "legacy", api_key: "SERVICE-KEY" },
          { name: "default", type: "publishable", api_key: "sb_publishable_x" },
        ]);
      }
      if (path === "/health") return Response.json({ version: "v2.199.0" });
      if (path === "/otp" && phone === `+${TEST_NUMBER}`) return Response.json({ message_id: "test-otp" });
      if (path === "/otp") return replies.otp?.() ?? refused("no_allowance");
      if (path === "/verify") return Response.json({ access_token: "SESSION" });
      if (path === "/user" && init.method === "PUT") {
        return replies.change?.() ?? refused("phone_change_not_supported");
      }
      if (path === "/user") return Response.json({ new_phone: replies.pending ?? "" });
      return new Response(null, { status: 204 });
    };
    return { fetchImpl, calls };
  }
  const env = { SUPABASE_PROJECT_REF: REF, SUPABASE_ACCESS_TOKEN: TOKEN };

  it("passes when the direct call and the phone change are refused, and signs out", async () => {
    const p = project();
    const { code, out } = await invoke(checkGate, STAGING, { ...p, env });
    assert.equal(code, 0, out);
    assert.match(out, /Direct \/auth\/v1\/otp call: HTTP 403 unknown "sms_refused: no_allowance"/);
    assert.equal(out.match(/PASS/g).length, 3);
    assert.ok(!out.includes("SESSION") && !out.includes("SERVICE-KEY"));
    assert.equal(p.calls.at(-1).path, "/logout");
    assert.ok(p.calls.every((call) => call.headers.apikey !== "SERVICE-KEY"));
  });

  it("in production makes only the direct call: no test number, no sign-in", async () => {
    const p = project();
    const { code } = await invoke(checkGate, ["--env", "production"], {
      ...p,
      env: { SUPABASE_PROJECT_REF: REF, SUPABASE_PUBLISHABLE_KEY: "sb_publishable_x" },
    });
    assert.equal(code, 0);
    assert.deepEqual(p.calls.map((call) => call.path), ["/health", "/otp"]);
  });

  it("waits for the new setting to reach Auth, then fails if a direct call is not refused by us", async () => {
    let calls = 0;
    const late = project({
      otp: () => (++calls < 3 ? Response.json({ error_code: "sms_send_failed" }, { status: 422 }) : undefined),
    });
    assert.equal((await invoke(checkGate, STAGING, { ...late, env })).code, 0);
    assert.equal(calls, 3);
    for (const otp of [() => Response.json({}), () => refused("not_configured")]) {
      assert.equal((await invoke(checkGate, STAGING, { ...project({ otp }), env })).code, 1);
    }
  });

  it("fails when a phone change is accepted or left pending; 429 is inconclusive, not a pass", async () => {
    for (const replies of [{ change: () => Response.json({}) }, { pending: "923000000009" }]) {
      assert.equal((await invoke(checkGate, STAGING, { ...project(replies), env })).code, 1);
    }
    for (const replies of [{ otp: limited }, { change: limited }]) {
      assert.equal((await invoke(checkGate, STAGING, { ...project(replies), env })).code, 3);
    }
  });

  it("needs a known environment, a project and a key", async () => {
    const fetchImpl = () => assert.fail("no request expected");
    for (const [argv, bad] of [
      [[], env],
      [["--env", "prod"], env],
      [STAGING, { ...env, SUPABASE_PROJECT_REF: "" }],
      [STAGING, { SUPABASE_PROJECT_REF: REF }],
    ]) {
      assert.equal((await invoke(checkGate, argv, { env: bad, fetchImpl })).code, 2);
    }
  });
});
