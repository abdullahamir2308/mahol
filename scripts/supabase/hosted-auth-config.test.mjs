// Unit tests for hosted-auth-config.mjs. Plain node:test, fetch is mocked: no network.
//   node --test "scripts/**/*.test.mjs"
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  BEFORE_USER_CREATED_URI,
  PLACEHOLDER_TWILIO,
  SMS_RATE_LIMIT_MAX,
  desiredPatch,
  diffLines,
  formatTestOtp,
  parseArgs,
  parseJsonc,
  parseTestOtp,
  readTestOtp,
  run,
} from "./hosted-auth-config.mjs";

const TOKEN = "fake-access-token-for-unit-tests";
const REF = "hhptefoldwnxcgdwmewy";
const ENV = {
  SUPABASE_ACCESS_TOKEN: TOKEN,
  SUPABASE_PROJECT_REF: REF,
  STAGING_URL: "https://mahol-staging.vercel.app/",
};
const NOW = Date.parse("2026-12-13T00:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const EXPECTED_NUMBERS = [
  "923000000001",
  "923000000002",
  "923000000003",
  "923000000004",
  "923000000005",
  "923000000091",
  "923000000092",
  "923000000093",
];

/** A fake Management API: GET returns the stored state, PATCH merges into it. */
function fakeApi({ name = "mahol-staging", auth = {}, ignoreKeys = [], failWith } = {}) {
  const state = { ...auth };
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    if (failWith) return new Response(failWith.body, { status: failWith.status });
    if (url.endsWith(`/v1/projects/${REF}`)) return Response.json({ id: REF, name });
    if (url.endsWith(`/v1/projects/${REF}/config/auth`)) {
      if (init.method === "PATCH") {
        for (const [key, value] of Object.entries(JSON.parse(init.body))) {
          if (!ignoreKeys.includes(key)) state[key] = value;
        }
      }
      return Response.json(state);
    }
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl, calls, state };
}

async function invoke(argv, { env = ENV, api = fakeApi() } = {}) {
  const out = [];
  const err = [];
  const code = await run({
    argv,
    env,
    fetchImpl: api.fetchImpl,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    now: NOW,
  });
  return { code, out: out.join("\n"), err: err.join("\n"), api };
}

const patches = (api) => api.calls.filter((c) => c.method === "PATCH");

describe("parseJsonc and readTestOtp", () => {
  it("strips comments outside strings and trailing commas", () => {
    const text = `{
      // line comment
      "url": "https://x.test/a//b", /* block */
      "list": [1, 2,],
      "nested": { "k": "v // not a comment", },
    }`;
    assert.deepEqual(parseJsonc(text), {
      url: "https://x.test/a//b",
      list: [1, 2],
      nested: { k: "v // not a comment" },
    });
  });

  it("reads the 8 test numbers from the real supabase/config.jsonc, all with code 123456", async () => {
    const otp = await readTestOtp();
    assert.deepEqual(Object.keys(otp).sort(), EXPECTED_NUMBERS);
    assert.ok(Object.values(otp).every((code) => code === "123456"));
  });

  it("rejects a config without test numbers", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hac-"));
    const path = join(dir, "config.jsonc");
    await writeFile(path, `{ "auth": { "sms": {} } }`);
    await assert.rejects(readTestOtp(path), /no auth\.sms\.test_otp/);
  });

  it("formats and parses the Management API test OTP string, order-insensitive", () => {
    assert.equal(formatTestOtp({ b2: "2", a1: "1" }), "a1=1,b2=2");
    assert.deepEqual(parseTestOtp("+92300=111111, 92301:222222"), {
      92300: "111111",
      92301: "222222",
    });
    assert.deepEqual(parseTestOtp(null), {});
  });
});

describe("parseArgs", () => {
  it("accepts --env in both forms and --dry-run", () => {
    assert.deepEqual(parseArgs(["--env", "staging", "--dry-run"]), {
      env: "staging",
      dryRun: true,
      help: false,
    });
    assert.equal(parseArgs(["--env=staging"]).env, "staging");
  });
  it("rejects unknown arguments", () => {
    assert.throws(() => parseArgs(["--force"]), /unknown argument/);
  });
});

describe("refusals (no network call is made)", () => {
  for (const [label, argv] of [
    ["no --env", ["--dry-run"]],
    ["--env production", ["--env", "production"]],
    ["--env prod", ["--env=prod"]],
  ]) {
    it(`refuses ${label}`, async () => {
      const { code, err, api } = await invoke(argv);
      assert.equal(code, 2);
      assert.match(err, /must never reach production/);
      assert.equal(api.calls.length, 0);
    });
  }

  it("refuses without a token, a valid ref or an https STAGING_URL", async () => {
    for (const env of [
      { ...ENV, SUPABASE_ACCESS_TOKEN: "" },
      { ...ENV, SUPABASE_PROJECT_REF: "not a ref" },
      { ...ENV, STAGING_URL: "" },
      { ...ENV, STAGING_URL: "http://mahol-staging.vercel.app" },
    ]) {
      const { code, api } = await invoke(["--env", "staging"], { env });
      assert.equal(code, 2);
      assert.equal(api.calls.length, 0);
    }
  });

  it("refuses a project whose name says prod, before reading its auth config", async () => {
    const api = fakeApi({ name: "mahol-prod" });
    const { code, err } = await invoke(["--env", "staging"], { api });
    assert.equal(code, 2);
    assert.match(err, /refusing/);
    assert.equal(api.calls.length, 1);
  });
});

describe("dry run", () => {
  it("only reads, prints a redacted diff and never prints the token", async () => {
    const api = fakeApi({ auth: { sms_twilio_auth_token: "real-looking-secret" } });
    const { code, out, err } = await invoke(["--env", "staging", "--dry-run"], { api });
    assert.equal(code, 0, err);
    assert.equal(patches(api).length, 0);
    assert.ok(api.calls.every((c) => c.method === "GET"));
    assert.match(out, /site_url: null -> "https:\/\/mahol-staging.vercel.app"/);
    assert.match(out, /sms_twilio_auth_token: \[redacted\] -> \[redacted\]/);
    assert.match(out, /Dry run: nothing applied/);
    assert.ok(!out.includes(TOKEN) && !err.includes(TOKEN));
    assert.ok(!out.includes("real-looking-secret"));
    assert.equal(api.calls[0].headers.Authorization, `Bearer ${TOKEN}`);
  });
});

describe("apply", () => {
  it("patches a blank project to the staging settings, verifies, then is idempotent", async () => {
    const api = fakeApi({
      auth: { hook_send_sms_enabled: true, hook_send_sms_uri: "pg-functions://postgres/private/hook_send_sms" },
    });
    const first = await invoke(["--env", "staging"], { api });
    assert.equal(first.code, 0, first.err);
    assert.match(first.out, /Applied and verified/);
    assert.match(first.out, /real numbers cannot receive an SMS/);
    const [patch] = patches(api);
    const body = JSON.parse(patch.body);
    assert.equal(body.site_url, "https://mahol-staging.vercel.app");
    assert.equal(
      body.uri_allow_list,
      "https://mahol-staging.vercel.app/**,http://localhost:3000/**",
    );
    assert.equal(body.external_phone_enabled, true);
    assert.equal(body.sms_provider, "twilio");
    assert.equal(body.sms_twilio_account_sid, PLACEHOLDER_TWILIO.sms_twilio_account_sid);
    assert.deepEqual(Object.keys(parseTestOtp(body.sms_test_otp)).sort(), EXPECTED_NUMBERS);
    assert.equal(Date.parse(body.sms_test_otp_valid_until), NOW + 90 * DAY);
    assert.equal(body.hook_before_user_created_enabled, true);
    assert.equal(body.hook_before_user_created_uri, BEFORE_USER_CREATED_URI);
    assert.equal(body.hook_send_sms_enabled, false, "a Postgres Send SMS hook is switched off");
    assert.ok(!("hook_send_sms_uri" in body));
    assert.equal(body.rate_limit_sms_sent, SMS_RATE_LIMIT_MAX);

    const second = await invoke(["--env", "staging"], { api });
    assert.equal(second.code, 0);
    assert.match(second.out, /already up to date/);
    assert.equal(patches(api).length, 1, "the second run sends no PATCH");
  });

  it("fails when the API accepts the PATCH but ignores a key", async () => {
    const api = fakeApi({ ignoreKeys: ["hook_before_user_created_uri"] });
    const { code, err } = await invoke(["--env", "staging"], { api });
    assert.equal(code, 1);
    assert.match(err, /did not take effect: hook_before_user_created_uri/);
  });

  it("reports API errors with the status and never echoes the token", async () => {
    const api = fakeApi({ failWith: { status: 401, body: `bad token ${TOKEN}` } });
    const { code, err } = await invoke(["--env", "staging"], { api });
    assert.equal(code, 1);
    assert.match(err, /HTTP 401/);
    assert.ok(!err.includes(TOKEN));
  });
});

describe("desiredPatch", () => {
  const testOtp = Object.fromEntries(EXPECTED_NUMBERS.map((n) => [n, "123456"]));
  const opts = { siteUrl: "https://s.test", testOtp, now: NOW };
  const upToDate = {
    site_url: "https://s.test",
    uri_allow_list: "https://s.test/**,http://localhost:3000/**",
    external_phone_enabled: true,
    ...PLACEHOLDER_TWILIO,
    sms_test_otp: formatTestOtp(testOtp),
    sms_test_otp_valid_until: new Date(NOW + 60 * DAY).toISOString(),
    hook_before_user_created_enabled: true,
    hook_before_user_created_uri: BEFORE_USER_CREATED_URI,
    rate_limit_sms_sent: 30,
  };

  it("is empty when everything already matches", () => {
    assert.deepEqual(desiredPatch(upToDate, opts), {});
  });

  it("leaves a real SMS provider and an HTTP Send SMS hook alone", () => {
    const current = {
      ...upToDate,
      sms_provider: "twilio_verify",
      sms_twilio_account_sid: "",
      sms_twilio_verify_account_sid: "AC1234",
      hook_send_sms_enabled: true,
      hook_send_sms_uri: "https://ref.supabase.co/functions/v1/send-sms",
    };
    assert.deepEqual(desiredPatch(current, opts), {});
  });

  it("keeps redirect URLs added by hand and appends the missing ones", () => {
    const patch = desiredPatch({ ...upToDate, uri_allow_list: "https://preview.test/**" }, opts);
    assert.equal(
      patch.uri_allow_list,
      "https://preview.test/**,https://s.test/**,http://localhost:3000/**",
    );
  });

  it("replaces a test OTP list that differs (extra or missing numbers)", () => {
    const patch = desiredPatch({ ...upToDate, sms_test_otp: "923001234567=000000" }, opts);
    assert.equal(patch.sms_test_otp, formatTestOtp(testOtp));
  });

  it("pushes out the test OTP expiry only when fewer than 30 days remain", () => {
    const soon = { ...upToDate, sms_test_otp_valid_until: new Date(NOW + 10 * DAY).toISOString() };
    assert.equal(Date.parse(desiredPatch(soon, opts).sms_test_otp_valid_until), NOW + 90 * DAY);
  });

  it("lowers a high SMS rate limit and keeps a lower one", () => {
    assert.equal(desiredPatch({ ...upToDate, rate_limit_sms_sent: 360 }, opts).rate_limit_sms_sent, 30);
    assert.deepEqual(desiredPatch({ ...upToDate, rate_limit_sms_sent: 5 }, opts), {});
  });

  it("diffLines redacts secret values", () => {
    const lines = diffLines({}, { sms_twilio_auth_token: "x", hook_send_sms_secrets: "y", site_url: "u" });
    assert.deepEqual(lines, [
      "  hook_send_sms_secrets: (empty) -> [redacted]",
      '  site_url: null -> "u"',
      "  sms_twilio_auth_token: (empty) -> [redacted]",
    ]);
  });
});
