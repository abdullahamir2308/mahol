// Unit tests for hosted-auth-config.mjs. Plain node:test, fetch is mocked: no network.
//   node --test "scripts/**/*.test.mjs"
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  BEFORE_USER_CREATED_URI,
  PLACEHOLDER_TWILIO,
  STAFF_TEST_PHONES,
  AUTH_PER_IP_RATE_LIMITS,
  desiredPatch,
  diffLines,
  formatTestOtp,
  parseArgs,
  parseJsonc,
  parseTestOtp,
  readTestOtp,
  run,
} from "./hosted-auth-config.mjs";
import { SMS_RATE_LIMIT_MAX } from "./auth-sms-cap.mjs";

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

/**
 * A fake Management API: GET returns the stored state, PATCH merges into it. `glitches` are
 * returned first, one per call: a status number, or "network" to throw like fetch does.
 */
function fakeApi({
  project = { id: REF, name: "mahol-staging" },
  auth = {},
  ignoreKeys = [],
  failWith,
  glitches = [],
} = {}) {
  const state = { ...auth };
  const calls = [];
  const queue = [...glitches];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const glitch = queue.shift();
    if (glitch === "network") throw new TypeError("fetch failed");
    if (glitch) return new Response("try later", { status: glitch });
    if (failWith) return new Response(failWith.body, { status: failWith.status });
    if (url.endsWith(`/v1/projects/${REF}`)) return Response.json(project);
    if (url.endsWith(`/v1/projects/${REF}/config/auth`)) {
      if (init.method === "PATCH") {
        const body = JSON.parse(init.body);
        // As the real API does (seen on staging, 2026-12-27).
        if ("sms_test_otp" in body !== "sms_test_otp_valid_until" in body) {
          const message = "Both SMS_TEST_OTP and SMS_TEST_OTP_VALID_UNTIL need to be provided.";
          return Response.json({ message }, { status: 400 });
        }
        for (const [key, value] of Object.entries(body)) {
          if (!ignoreKeys.includes(key)) state[key] = value;
        }
      }
      return Response.json(state);
    }
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl, calls, state };
}

async function invoke(argv, { env = ENV, api = fakeApi(), sleeps = [] } = {}) {
  const out = [];
  const err = [];
  const code = await run({
    argv,
    env,
    fetchImpl: api.fetchImpl,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    now: NOW,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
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
      checkProject: false,
      lowSmsLimit: false,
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

  // Allow-list: only a name containing "staging" passes, in both modes.
  for (const [label, project] of [
    ["named mahol-prod", { id: REF, name: "mahol-prod" }],
    ["named mahol", { id: REF, name: "mahol" }],
    ["with no name", { id: REF }],
    ["with a non-string name", { id: REF, name: null }],
  ]) {
    for (const mode of [[], ["--check-project"]]) {
      it(`refuses a project ${label}${mode.length ? " (--check-project)" : ""}`, async () => {
        const api = fakeApi({ project });
        const { code, err } = await invoke(["--env", "staging", ...mode], { api });
        assert.equal(code, 2);
        assert.match(err, /refusing: .*only a project whose name contains "staging"/);
        assert.equal(api.calls.length, 1, "nothing after the project lookup");
      });
    }
  }
});

describe("--check-project", () => {
  it("passes for a staging project with one GET, without STAGING_URL", async () => {
    const api = fakeApi();
    const env = { ...ENV, STAGING_URL: "" };
    const { code, out } = await invoke(["--env", "staging", "--check-project"], { api, env });
    assert.equal(code, 0);
    assert.match(out, /Project check passed/);
    assert.deepEqual(
      api.calls.map((c) => [c.method, c.url]),
      [["GET", `https://api.supabase.com/v1/projects/${REF}`]],
    );
  });

  it("still needs --env staging and a token", async () => {
    assert.equal((await invoke(["--check-project"])).code, 2);
    const env = { ...ENV, SUPABASE_ACCESS_TOKEN: "" };
    assert.equal((await invoke(["--env", "staging", "--check-project"], { env })).code, 2);
  });
});

describe("retries", () => {
  it("retries 429, 5xx and network errors twice with growing backoff, then succeeds", async () => {
    const sleeps = [];
    const api = fakeApi({ glitches: [503, 429] });
    const { code, out } = await invoke(["--env", "staging", "--check-project"], { api, sleeps });
    assert.equal(code, 0);
    assert.deepEqual(sleeps, [1000, 3000]);
    assert.equal(api.calls.length, 3);
    assert.match(out, /HTTP 503, retrying in 1000 ms/);

    const net = fakeApi({ glitches: ["network"] });
    assert.equal((await invoke(["--env", "staging", "--check-project"], { api: net })).code, 0);
  });

  it("gives up after two retries", async () => {
    const sleeps = [];
    const api = fakeApi({ glitches: [500, 502, 504] });
    const { code, err } = await invoke(["--env", "staging", "--check-project"], { api, sleeps });
    assert.equal(code, 1);
    assert.match(err, /HTTP 504/);
    assert.equal(api.calls.length, 3);
    assert.deepEqual(sleeps, [1000, 3000]);
  });

  it("does not retry other 4xx", async () => {
    const sleeps = [];
    const api = fakeApi({ glitches: [403] });
    const { code } = await invoke(["--env", "staging", "--check-project"], { api, sleeps });
    assert.equal(code, 1);
    assert.equal(api.calls.length, 1);
    assert.deepEqual(sleeps, []);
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
    assert.match(out, /sms_test_otp: \(empty\) -> "923000000001=\*{6},/);
    assert.ok(!out.includes("123456"), "test OTP codes are not printed");
    assert.equal(api.calls[0].headers.Authorization, `Bearer ${TOKEN}`);
  });
});

describe("the staff test numbers", () => {
  const codes = async (env) => {
    const result = await invoke(["--env", "staging"], { env: { ...ENV, ...env } });
    return { ...result, otp: parseTestOtp(result.api.state.sms_test_otp) };
  };

  it("are exactly the test numbers whose seeded account is staff", async () => {
    const seed = await readFile(new URL("../../supabase/seed.sql", import.meta.url), "utf8");
    const roles = /role = case (.*?) else 'user' end::public\.user_role/.exec(seed)[1];
    const staff = [...roles.matchAll(/when s\.n = (\d+) then/g)].map(([, n]) => `9230000000${n.padStart(2, "0")}`);
    assert.ok(staff.length > 0);
    const test = await readTestOtp();
    assert.deepEqual(STAFF_TEST_PHONES, staff.filter((phone) => phone in test));
  });

  it("get their own code from STAGING_STAFF_OTP, which is never printed; the others keep the public one", async () => {
    const { code, out, err, otp } = await codes({ STAGING_STAFF_OTP: "804271" });
    assert.equal(code, 0, err);
    for (const [phone, value] of Object.entries(otp)) {
      assert.equal(value, STAFF_TEST_PHONES.includes(phone) ? "804271" : "123456", phone);
    }
    assert.ok(!`${out}${err}`.includes("804271"));
    assert.doesNotMatch(out, /::warning/);
  });

  it("change on a project that already has the public code and a fresh expiry", async () => {
    const env = { ...ENV, STAGING_STAFF_OTP: "" };
    const { api } = await invoke(["--env", "staging"], { env });
    const result = await invoke(["--env", "staging"], {
      env: { ...ENV, STAGING_STAFF_OTP: "804271" },
      api: fakeApi({ auth: api.state }),
    });
    assert.equal(result.code, 0, result.err);
    const otp = parseTestOtp(result.api.state.sms_test_otp);
    for (const phone of STAFF_TEST_PHONES) assert.equal(otp[phone], "804271");
  });

  it("keep the public code while the secret isn't set: the deploy passes, with a warning", async () => {
    const { code, out, otp } = await codes({ STAGING_STAFF_OTP: "" });
    assert.equal(code, 0);
    assert.ok(Object.values(otp).every((value) => value === "123456"));
    assert.match(out, /^::warning title=Anyone can be staging's admin::/m);
  });

  it("refuses the public code and anything but 6 digits, and changes nothing", async () => {
    for (const bad of ["123456", "12345", "1234567", "abcdef", "804271\n"]) {
      const { code, api } = await codes({ STAGING_STAFF_OTP: bad });
      assert.equal(code, 2, JSON.stringify(bad));
      assert.equal(patches(api).length, 0);
    }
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
    // The hourly SMS limit goes first, alone (auth-sms-cap.mjs; order tests in send-sms-hook.test.mjs).
    const [limit, patch] = patches(api);
    assert.deepEqual(JSON.parse(limit.body), { rate_limit_sms_sent: SMS_RATE_LIMIT_MAX });
    const body = JSON.parse(patch.body);
    assert.equal(body.site_url, "https://mahol-staging.vercel.app");
    assert.equal(
      body.uri_allow_list,
      "https://mahol-staging.vercel.app/**,http://localhost:3000/**",
    );
    assert.equal(body.external_phone_enabled, true);
    assert.equal(body.sms_autoconfirm, false);
    assert.equal(body.sms_provider, "twilio");
    assert.equal(body.sms_twilio_account_sid, PLACEHOLDER_TWILIO.sms_twilio_account_sid);
    assert.deepEqual(Object.keys(parseTestOtp(body.sms_test_otp)).sort(), EXPECTED_NUMBERS);
    assert.equal(Date.parse(body.sms_test_otp_valid_until), NOW + 90 * DAY);
    assert.equal(body.hook_before_user_created_enabled, true);
    assert.equal(body.hook_before_user_created_uri, BEFORE_USER_CREATED_URI);
    assert.equal(body.hook_send_sms_enabled, false, "a Postgres Send SMS hook is switched off");
    assert.ok(!("hook_send_sms_uri" in body));
    assert.ok(!("rate_limit_sms_sent" in body));
    assert.equal(body.rate_limit_otp, AUTH_PER_IP_RATE_LIMITS.rate_limit_otp);
    assert.equal(body.rate_limit_verify, AUTH_PER_IP_RATE_LIMITS.rate_limit_verify);

    const second = await invoke(["--env", "staging"], { api });
    assert.equal(second.code, 0);
    assert.match(second.out, /already up to date/);
    assert.equal(patches(api).length, 2, "the second run sends no PATCH");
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
    sms_autoconfirm: false,
    ...PLACEHOLDER_TWILIO,
    sms_test_otp: formatTestOtp(testOtp),
    sms_test_otp_valid_until: new Date(NOW + 60 * DAY).toISOString(),
    hook_before_user_created_enabled: true,
    hook_before_user_created_uri: BEFORE_USER_CREATED_URI,
    rate_limit_sms_sent: 30,
    rate_limit_otp: 1000,
    rate_limit_verify: 300,
  };

  it("is empty when everything already matches", () => {
    assert.deepEqual(desiredPatch(upToDate, opts), {});
  });

  it("raises Auth's per-IP sign-in and verify limits (all OTP sends come from our server), keeps higher ones", () => {
    assert.deepEqual(desiredPatch({ ...upToDate, rate_limit_otp: 30, rate_limit_verify: 30 }, opts), {
      rate_limit_otp: 1000,
      rate_limit_verify: 300,
    });
    assert.deepEqual(desiredPatch({ ...upToDate, rate_limit_otp: 5000, rate_limit_verify: 900 }, opts), {});
    assert.equal(desiredPatch({ ...upToDate, rate_limit_otp: undefined }, opts).rate_limit_otp, 1000);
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

  it("never writes placeholders when any provider id is set, even for another provider", () => {
    const blank = Object.fromEntries(Object.keys(PLACEHOLDER_TWILIO).map((k) => [k, ""]));
    const current = {
      ...upToDate,
      ...blank,
      sms_provider: "twilio",
      sms_twilio_verify_account_sid: "AC_real_verify_sid",
    };
    const patch = desiredPatch(current, opts);
    for (const key of Object.keys(PLACEHOLDER_TWILIO)) assert.ok(!(key in patch), key);
    assert.deepEqual(patch, {});
  });

  it("writes placeholders only when every provider id is empty", () => {
    const blank = Object.fromEntries(Object.keys(PLACEHOLDER_TWILIO).map((k) => [k, ""]));
    const patch = desiredPatch({ ...upToDate, ...blank, sms_provider: null }, opts);
    assert.deepEqual(patch, PLACEHOLDER_TWILIO);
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
    assert.equal(Date.parse(patch.sms_test_otp_valid_until), NOW + 90 * DAY);
  });

  it("pushes out the test OTP expiry only when fewer than 30 days remain", () => {
    const soon = { ...upToDate, sms_test_otp_valid_until: new Date(NOW + 10 * DAY).toISOString() };
    const patch = desiredPatch(soon, opts);
    assert.equal(Date.parse(patch.sms_test_otp_valid_until), NOW + 90 * DAY);
    assert.equal(patch.sms_test_otp, formatTestOtp(testOtp));
  });

  it("lowers a high SMS rate limit and keeps a lower one", async () => {
    for (const [now, wanted] of [[360, 30], [5, 5]]) {
      const api = fakeApi({ auth: { rate_limit_sms_sent: now } });
      assert.equal((await invoke(["--env", "staging"], { api })).code, 0);
      assert.equal(api.state.rate_limit_sms_sent, wanted);
    }
  });

  it("diffLines redacts secret values and test OTP codes", () => {
    const lines = diffLines(
      { sms_test_otp: "923000000001=654321" },
      {
        sms_twilio_auth_token: "x",
        hook_send_sms_secrets: "y",
        site_url: "u",
        sms_test_otp: "923000000002=123456,923000000001=123456",
      },
    );
    assert.deepEqual(lines, [
      "  hook_send_sms_secrets: (empty) -> [redacted]",
      '  site_url: null -> "u"',
      '  sms_test_otp: "923000000001=******" -> "923000000001=******,923000000002=******"',
      "  sms_twilio_auth_token: (empty) -> [redacted]",
    ]);
  });
});
