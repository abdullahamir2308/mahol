// Unit tests for the Send SMS hook scripts: the hook part of hosted-auth-config.mjs (staging),
// release-send-sms-hook.mjs (production) and check-send-sms-gate.mjs. fetch is mocked: no network.
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import {
  NOBODY,
  NOBODY_ELSE,
  SMS_RATE_LIMIT_BEHIND_HOOK as HIGH,
  SMS_RATE_LIMIT_MAX as LOW,
} from "./auth-sms-cap.mjs";
import { run as checkGate, TEST_NUMBER } from "./check-send-sms-gate.mjs";
import { readTestOtp, run as applyStaging, scrubber } from "./hosted-auth-config.mjs";
import { run as applyProduction } from "./release-send-sms-hook.mjs";

const TOKEN = "fake-access-token-for-unit-tests";
const REF = "abcdefghijklmnopqrst";
const KEY = Buffer.alloc(32, 7).toString("base64").replace("=", "");
const SECRET = `v1,whsec_${KEY}=`;
const URI = `https://${REF}.supabase.co/functions/v1/send-sms`;
const OWN_PHONE = "+923451234567";
const ENV = {
  SUPABASE_ACCESS_TOKEN: TOKEN,
  SUPABASE_PROJECT_REF: REF,
  STAGING_URL: "https://mahol-staging.vercel.app",
  SEND_SMS_HOOK_SECRET: SECRET,
  SMS_PROVIDER: "disabled",
};

/**
 * A Management API that stores what it is given, and the send-sms function. `readSecret` is how the API
 * gives the hook secret back; `hook` is the function's answer; `before(step, state)` may break a step.
 * `direct` is Auth's answer to a direct call.
 * `steps` lists every call in order: "GET", the PATCHed values in short, "function" and "direct call".
 */
function api({ name, auth = {}, readSecret = (value) => value, ignore = [], hook, direct, before }) {
  const state = { ...auth };
  const patches = [];
  const steps = [];
  const directBodies = [];
  const short = (body) => {
    const parts = [];
    if ("hook_send_sms_enabled" in body) parts.push(`hook ${body.hook_send_sms_enabled ? "on" : "off"}`);
    if ("rate_limit_sms_sent" in body) parts.push(`limit ${body.rate_limit_sms_sent}`);
    return parts.join(" + ") || "other";
  };
  const fetchImpl = async (url, init) => {
    if (url.endsWith("/api-keys")) return Response.json([{ type: "publishable", api_key: "sb_publishable_x" }]);
    if (url === `https://${REF}.supabase.co/auth/v1/otp`) {
      steps.push("direct call");
      directBodies.push(JSON.parse(init.body));
      return (
        direct?.() ??
        Response.json({ code: 403, msg: "sms_refused: no_allowance" }, { status: 403 })
      );
    }
    const body = url === URI || !init.body ? undefined : JSON.parse(init.body);
    const step = url === URI ? "function" : body ? short(body) : "GET";
    if (url.endsWith("/config/auth") || url === URI) steps.push(step);
    const broken = before?.(step, state, steps);
    if (broken) return broken;
    if (url === URI) {
      return hook?.() ?? Response.json({ error: { http_code: 403, message: "sms_refused: no_allowance" } });
    }
    if (body) {
      patches.push(body);
      for (const [key, value] of Object.entries(body)) if (!ignore.includes(key)) state[key] = value;
      // The rule itself, after every single change: never a high limit without our hook.
      const active = state.hook_send_sms_enabled === true && state.hook_send_sms_uri === URI;
      assert.ok(active || state.rate_limit_sms_sent <= LOW, `high limit without the hook after "${step}"`);
    }
    if (!url.endsWith("/config/auth")) return Response.json({ id: REF, name });
    const shown = { ...state };
    if (shown.hook_send_sms_secrets) shown.hook_send_sms_secrets = readSecret(shown.hook_send_sms_secrets);
    return Response.json(shown);
  };
  return { fetchImpl, patches, steps, state, directBodies };
}

async function invoke(run, argv, { env = ENV, fetchImpl }) {
  const lines = [];
  const print = (line) => lines.push(line);
  const code = await run({ argv, env, fetchImpl, stdout: print, stderr: print, sleep: async () => {} });
  const out = lines.join("\n");
  assert.ok(!out.includes(TOKEN) && !out.includes(KEY), "no secret is printed");
  assert.ok(!out.includes(OWN_PHONE.slice(1)), "our own number is not printed");
  return { code, out };
}

/** Auth as a finished run leaves it. */
const ACTIVE = {
  hook_send_sms_enabled: true,
  hook_send_sms_uri: URI,
  hook_send_sms_secrets: SECRET,
  rate_limit_sms_sent: HIGH,
};
const STAGING = ["--env", "staging"];
const PRODUCTION = ["--env", "production"];

it("the scrubber covers a hook secret, its base64 part alone, and other secrets", () => {
  const text = scrubber(TOKEN, SECRET, "")(`${SECRET} | whsec_${KEY}= | ${KEY} | ${TOKEN} | kept`);
  assert.ok(!text.includes(KEY) && !text.includes(TOKEN));
  assert.match(text, /kept$/);
});

describe("staging: hosted-auth-config.mjs and the Send SMS hook", () => {
  const hash = (value) => createHash("sha256").update(value).digest("hex");

  for (const [label, readSecret] of [
    ["as it is", (v) => v],
    ["hashed", hash],
  ]) {
    it(`switches the hook on, proves it, raises the limit, then changes nothing (secret read back ${label})`, async () => {
      const fake = api({ name: "mahol-staging", readSecret });
      const first = await invoke(applyStaging, STAGING, fake);
      assert.equal(first.code, 0, first.out);
      assert.deepEqual(fake.steps, [
        ...["GET", "GET", `limit ${LOW}`, "GET"],
        ...["hook on", "GET", "function", "direct call"],
        ...[`limit ${HIGH}`, "GET"],
      ]);
      assert.equal(fake.patches[1].hook_send_sms_enabled, true);
      assert.equal(fake.patches[1].hook_send_sms_uri, URI);
      assert.equal(fake.patches[1].hook_send_sms_secrets, SECRET);
      assert.ok(fake.patches[1].sms_test_otp, "the test numbers are set in the same PATCH");
      assert.match(first.out, /hook_send_sms_secrets: \(empty\) -> \[redacted\]/);
      const second = await invoke(applyStaging, STAGING, fake);
      assert.match(second.out, /already up to date/);
      assert.equal(fake.patches.length, 3);
      assert.deepEqual(fake.steps.slice(-3), ["function", "direct call", "GET"], "a later run proves the hook again");
    });
  }

  it("succeeds when the API never gives the secret back, writing it again next time", async () => {
    const fake = api({ name: "mahol-staging", readSecret: () => "" });
    assert.equal((await invoke(applyStaging, STAGING, fake)).code, 0);
    assert.equal((await invoke(applyStaging, STAGING, fake)).code, 0);
    assert.deepEqual(fake.patches.slice(3), [{ hook_send_sms_secrets: SECRET }]);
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
    assert.deepEqual(fake.patches.slice(3), [{ hook_send_sms_secrets: SECRET }]);
  });

  it("SEND_SMS_HOOK=off lowers the limit, then switches it off and keeps it off, test numbers untouched", async () => {
    const fake = api({ name: "mahol-staging" });
    await invoke(applyStaging, STAGING, fake);
    const env = { ...ENV, SEND_SMS_HOOK: "off" };
    assert.equal((await invoke(applyStaging, STAGING, { ...fake, env })).code, 0);
    assert.deepEqual(fake.patches.slice(3), [
      { rate_limit_sms_sent: LOW },
      { hook_send_sms_enabled: false },
    ]);
    assert.match((await invoke(applyStaging, STAGING, { ...fake, env })).out, /already up to date/);
  });

  it("leaves the hook alone without a secret, and says so", async () => {
    const fake = api({ name: "mahol-staging" });
    const env = { ...ENV, SEND_SMS_HOOK_SECRET: "" };
    const { code, out } = await invoke(applyStaging, STAGING, { ...fake, env });
    assert.equal(code, 0);
    assert.match(out, /SEND_SMS_HOOK_SECRET is not set, left as it is/);
    assert.ok(!fake.patches.flatMap(Object.keys).some((key) => key.startsWith("hook_send_sms")));
    assert.equal(fake.state.rate_limit_sms_sent, LOW);
  });

  it("without a secret an active hook can't be proven: the limit goes down, the hook stays", async () => {
    const fake = api({ name: "mahol-staging", auth: ACTIVE });
    const env = { ...ENV, SEND_SMS_HOOK_SECRET: "" };
    assert.equal((await invoke(applyStaging, STAGING, { ...fake, env })).code, 0);
    assert.equal(fake.state.rate_limit_sms_sent, LOW);
    assert.equal(fake.state.hook_send_sms_enabled, true);
  });

  it("waits until the running Auth uses the hook: the settings alone don't raise the limit", async () => {
    let calls = 0;
    // As seen on staging: for some seconds after the PATCH, Auth still uses its own provider.
    const late = api({
      name: "mahol-staging",
      direct: () =>
        ++calls < 3 ? Response.json({ error_code: "sms_send_failed" }, { status: 422 }) : undefined,
    });
    assert.equal((await invoke(applyStaging, STAGING, late)).code, 0);
    assert.equal(calls, 3);
    assert.ok(late.steps.lastIndexOf("direct call") < late.steps.indexOf(`limit ${HIGH}`));
  });

  it("a direct call that is accepted, rate limited or never refused by us leaves the limit low", async () => {
    for (const [direct, tries] of [
      [() => Response.json({}), 1],
      [() => Response.json({ error_code: "over_sms_send_rate_limit" }, { status: 429 }), 1],
      [() => Response.json({ error_code: "sms_send_failed" }, { status: 422 }), 5],
    ]) {
      for (const auth of [{}, ACTIVE]) {
        const fake = api({ name: "mahol-staging", auth, direct });
        const { code, out } = await invoke(applyStaging, STAGING, fake);
        assert.equal(code, 1);
        assert.match(out, /not proven/);
        assert.equal(fake.steps.filter((step) => step === "direct call").length, tries);
        assert.ok(!fake.steps.includes(`limit ${HIGH}`));
        assert.equal(fake.state.rate_limit_sms_sent, LOW);
      }
    }
  });

  it("--low-sms-limit only lowers the limit, needing neither STAGING_URL nor the secret", async () => {
    const fake = api({ name: "mahol-staging", auth: ACTIVE });
    const env = { SUPABASE_ACCESS_TOKEN: TOKEN, SUPABASE_PROJECT_REF: REF };
    const argv = [...STAGING, "--low-sms-limit"];
    assert.equal((await invoke(applyStaging, argv, { ...fake, env })).code, 0);
    assert.deepEqual(fake.patches, [{ rate_limit_sms_sent: LOW }]);
    const other = api({ name: "mahol-prod", auth: ACTIVE });
    assert.equal((await invoke(applyStaging, argv, { ...other, env })).code, 2);
    assert.equal(other.patches.length, 0);
    assert.equal((await invoke(applyStaging, [...argv, "--dry-run"], { ...fake, env })).code, 2);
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
  const PROD_ENV = { ...ENV, SMS_PROVIDER: "someprovider", SMS_HOOK_PROBE_PHONE: OWN_PHONE };
  const apply = (argv, fake) => invoke(applyProduction, argv, { env: PROD_ENV, ...fake });

  it("changes the three hook keys and, last, the limit; then nothing", async () => {
    const fake = api({ name: "mahol-prod", auth: { site_url: "https://x.test" } });
    const first = await apply([], fake);
    assert.equal(first.code, 0, first.out);
    assert.deepEqual(fake.patches, [
      { rate_limit_sms_sent: LOW },
      { hook_send_sms_enabled: true, hook_send_sms_uri: URI, hook_send_sms_secrets: SECRET },
      { rate_limit_sms_sent: HIGH },
    ]);
    assert.ok(fake.steps.indexOf("hook on") < fake.steps.indexOf("function"));
    assert.ok(fake.steps.indexOf("function") < fake.steps.indexOf(`limit ${HIGH}`));
    assert.match((await apply([], fake)).out, /already up to date/);
    assert.equal(fake.patches.length, 3);
  });

  it("without a number of our own: never calls Auth, the hook goes on, the limit stays or comes down low", async () => {
    const env = { ...PROD_ENV, SMS_HOOK_PROBE_PHONE: "" };
    for (const auth of [{}, ACTIVE]) {
      const fake = api({ name: "mahol-prod", auth });
      const { code, out } = await invoke(applyProduction, [], { ...fake, env });
      assert.equal(code, 0, out);
      assert.match(out, /::warning title=Auth's hourly SMS limit stays low/);
      assert.ok(!fake.steps.includes("direct call") && !fake.steps.includes(`limit ${HIGH}`));
      assert.equal(fake.state.hook_send_sms_enabled, true);
      assert.equal(fake.state.rate_limit_sms_sent, LOW);
    }
  });

  it("Auth's own rate limit proves nothing: the limit is low, and the release goes on", async () => {
    const fake = api({ name: "mahol-prod", auth: ACTIVE, direct: () => Response.json({}, { status: 429 }) });
    const { code, out } = await apply([], fake);
    assert.equal(code, 0, out);
    assert.match(out, /::warning/);
    assert.equal(fake.state.rate_limit_sms_sent, LOW);
  });

  it("a direct call that is accepted, or refused by something else, fails with the low limit", async () => {
    for (const [direct, calls] of [
      [() => Response.json({}), 1], // one code to our own phone; not tried again
      [() => Response.json({ msg: "Signups not allowed for otp" }, { status: 422 }), 5], // no such account
    ]) {
      const fake = api({ name: "mahol-prod", auth: ACTIVE, direct });
      assert.equal((await apply([], fake)).code, 1);
      assert.equal(fake.directBodies.length, calls);
      assert.equal(fake.state.rate_limit_sms_sent, LOW);
    }
  });

  it("refuses a number that can't be ours before any request", async () => {
    for (const phone of ["03451234567", "+14155550100", NOBODY, NOBODY_ELSE]) {
      const { code } = await invoke(applyProduction, [], {
        env: { ...PROD_ENV, SMS_HOOK_PROBE_PHONE: phone },
        fetchImpl: () => assert.fail("no request expected"),
      });
      assert.equal(code, 2, phone);
    }
  });

  it("waits a minute after switching the hook on, then proves it with our own number, never signing it up", async () => {
    const fake = api({ name: "mahol-prod" });
    const waits = [];
    const sleep = async (ms) => void waits.push([ms, fake.steps.includes("hook on"), fake.steps.includes("direct call")]);
    const code = await applyProduction({
      env: PROD_ENV,
      fetchImpl: fake.fetchImpl,
      sleep,
      stdout: () => {},
    });
    assert.equal(code, 0);
    assert.deepEqual(waits, [[60_000, true, false]]);
    assert.deepEqual(fake.directBodies, [{ phone: OWN_PHONE, create_user: false }]);
    assert.ok(fake.steps.indexOf("direct call") < fake.steps.indexOf(`limit ${HIGH}`));
  });

  it("refuses the disabled and test adapters, a missing one and a bad secret before any request", async () => {
    for (const bad of [
      { SMS_PROVIDER: "disabled" },
      { SMS_PROVIDER: "test" },
      { SMS_PROVIDER: "" },
      { SEND_SMS_HOOK_SECRET: "" },
      { SEND_SMS_HOOK_SECRET: "v1,whsec_short" },
      { SUPABASE_ACCESS_TOKEN: "" },
      { SUPABASE_PROJECT_REF: "x" },
    ]) {
      for (const argv of [[], ["--dry-run"]]) {
        const { code } = await invoke(applyProduction, argv, {
          env: { ...PROD_ENV, ...bad },
          fetchImpl: () => assert.fail("no request expected"),
        });
        assert.equal(code, 2, JSON.stringify(bad));
      }
    }
  });

  it("--off lowers the limit, checks it, then switches off the hook, needing neither the hook secret nor a provider", async () => {
    const env = { SUPABASE_ACCESS_TOKEN: TOKEN, SUPABASE_PROJECT_REF: REF };
    const auth = { ...ACTIVE, sms_test_otp: "923000000001=123456" };
    const fake = api({ name: "mahol-prod", auth });
    const first = await invoke(applyProduction, ["--off"], { ...fake, env });
    assert.equal(first.code, 0, first.out);
    // Read, lower, read back, and only then the hook. The first GET is applyAuthSettings' own.
    assert.deepEqual(fake.steps, ["GET", "GET", `limit ${LOW}`, "GET", "hook off", "GET"]);
    assert.match((await invoke(applyProduction, ["--off"], { ...fake, env })).out, /already off/);
    assert.equal(fake.patches.length, 2);
    // Switched off by hand in the dashboard with the limit left high (allowed by nothing here, so set directly).
    fake.state.rate_limit_sms_sent = HIGH;
    assert.equal((await invoke(applyProduction, ["--off"], { ...fake, env })).code, 0);
    assert.equal(fake.state.rate_limit_sms_sent, LOW);
  });

  it("--off fails when the hook stays on, and refuses a staging project or other arguments", async () => {
    const auth = { hook_send_sms_enabled: true, rate_limit_sms_sent: 5 };
    const stuck = api({ name: "mahol-prod", auth, ignore: ["hook_send_sms_enabled"] });
    assert.equal((await apply(["--off"], stuck)).code, 1);
    assert.equal(stuck.state.rate_limit_sms_sent, 5, "a lower limit set by hand is kept");
    const staging = api({ name: "mahol-staging", auth });
    assert.equal((await apply(["--off"], staging)).code, 2);
    assert.equal((await apply(["--off", "--dry-run"], staging)).code, 2);
    assert.equal((await apply(["--on"], staging)).code, 2);
    assert.equal(staging.patches.length, 0);
  });

  describe("--off in a rollback", () => {
    async function rollback({ phone, broken = [] }) {
      const outputs = [];
      const lines = [];
      const fake = api({
        name: "mahol-prod",
        auth: { ...ACTIVE, external_phone_enabled: phone },
        before: (step) => (broken.includes(step) ? new Response("down", { status: 400 }) : undefined),
      });
      const print = (line) => lines.push(line);
      const code = await applyProduction({
        argv: ["--off"],
        env: { SUPABASE_ACCESS_TOKEN: TOKEN, SUPABASE_PROJECT_REF: REF, ROLLBACK: "true" },
        fetchImpl: fake.fetchImpl,
        stdout: print,
        stderr: print,
        sleep: async () => {},
        writeOutput: (line) => outputs.push(line),
      });
      return { code, state: fake.state, output: outputs.join(""), out: lines.join("\n") };
    }

    it("switches the hook off and says whether people sign in by phone", async () => {
      for (const [phone, word] of [[true, "on"], [undefined, "on"], [false, "off"]]) {
        const { code, state, output } = await rollback({ phone });
        assert.equal(code, 0);
        assert.equal(output, `phone_codes=${word}\n`);
        assert.equal(state.hook_send_sms_enabled, false);
      }
    });

    it("stops with phone sign-in on when the hook can't be switched off, and only warns with it off", async () => {
      const broken = [`limit ${LOW}`, "hook off"];
      const on = await rollback({ phone: true, broken });
      assert.equal(on.code, 1);
      assert.equal(on.output, "phone_codes=on\n");
      const off = await rollback({ phone: false, broken });
      assert.equal(off.code, 0);
      assert.match(off.out, /::warning title=Send SMS hook not checked/);
    });

    it("goes on when Auth's settings can't be read, and says loudly what to check", async () => {
      const { code, output, out } = await rollback({ phone: true, broken: ["GET"] });
      assert.equal(code, 0);
      assert.equal(output, "phone_codes=unknown\n");
      assert.match(out, /::error title=CHECK BY HAND: Send SMS hook/);
    });
  });

  it("refuses any test OTP number, and a staging or nameless project, without a PATCH", async () => {
    for (const fake of [
      api({ name: "mahol-prod", auth: { sms_test_otp: "923000000001=123456" } }),
      api({ name: "mahol-prod", auth: { sms_test_otp: "garbage" } }),
      api({ name: "mahol-staging" }),
      api({}),
    ]) {
      for (const argv of [[], ["--dry-run"]]) {
        const { code, out } = await apply(argv, fake);
        assert.equal(code, 2);
        assert.ok(!out.includes("923000000001") && !out.includes("123456"));
      }
      assert.equal(fake.patches.length, 0);
    }
  });

  it("a dry run changes nothing; an ignored key fails", async () => {
    const dry = api({ name: "mahol-prod" });
    assert.equal((await apply(["--dry-run"], dry)).code, 0);
    assert.equal(dry.patches.length, 0);
    const ignoring = api({ name: "mahol-prod", ignore: ["hook_send_sms_uri"] });
    const { code, out } = await apply([], ignoring);
    assert.equal(code, 1);
    assert.match(out, /did not take effect: hook_send_sms_uri/);
  });
});

describe("Auth's hourly limit follows the hook, in both scripts", () => {
  const PROD_ENV = { ...ENV, SMS_PROVIDER: "someprovider", SMS_HOOK_PROBE_PHONE: OWN_PHONE };
  const down = () => Response.json({ message: "down" }, { status: 503 });
  for (const [label, name, script, argv, env] of [
    ["staging", "mahol-staging", applyStaging, STAGING, ENV],
    ["production", "mahol-prod", applyProduction, [], PROD_ENV],
  ]) {
    const on = (fake) => invoke(script, argv, { ...fake, env });
    const off = (fake) =>
      label === "staging"
        ? invoke(script, argv, { ...fake, env: { ...env, SEND_SMS_HOOK: "off" } })
        : invoke(script, ["--off"], { ...fake, env });

    it(`${label}: a hook that isn't proven never raises the limit, and a high one comes down`, async () => {
      for (const hook of [
        () => Response.json({ error: "unauthorized" }, { status: 401 }), // the two secrets differ
        () => Response.json({ error: { http_code: 500, message: "sms_refused: not_configured" } }),
        () => Response.json({}), // it would send
        () => new Response("not found", { status: 404 }),
      ]) {
        for (const auth of [{}, ACTIVE]) {
          const fake = api({ name, auth, hook });
          const { code, out } = await on(fake);
          assert.equal(code, 1);
          assert.match(out, /did not refuse a signed call/);
          assert.ok(!fake.steps.includes(`limit ${HIGH}`));
          assert.equal(fake.state.rate_limit_sms_sent, LOW);
        }
      }
    });

    it(`${label}: a hook whose settings didn't take is not asked, and the limit stays low`, async () => {
      for (const key of ["hook_send_sms_enabled", "hook_send_sms_uri"]) {
        const fake = api({ name, ignore: [key] });
        assert.equal((await on(fake)).code, 1);
        assert.ok(!fake.steps.includes("function") && !fake.steps.includes(`limit ${HIGH}`));
        assert.equal(fake.state.rate_limit_sms_sent, LOW);
      }
    });

    it(`${label}: a hook switched off by hand with a high limit: the limit comes down before anything else`, async () => {
      const fake = api({ name, auth: { ...ACTIVE, hook_send_sms_enabled: false } });
      assert.equal((await on(fake)).code, 0);
      const changes = fake.steps.filter((step) => step !== "GET" && step !== "direct call");
      assert.deepEqual(changes, [`limit ${LOW}`, "hook on", "function", `limit ${HIGH}`]);
    });

    it(`${label}: a failure at any step after the first ends with the low limit`, async () => {
      // Each step that a full run makes, broken once for good; restoring the limit still works.
      for (const broken of ["hook on", "function", `limit ${HIGH}`]) {
        const fake = api({ name, before: (step) => (step === broken ? down() : undefined) });
        const { code } = await on(fake);
        assert.equal(code, 1, broken);
        assert.equal(fake.state.rate_limit_sms_sent, LOW, broken);
      }
      // The raise is applied, but Auth reports another value, or the hook went off at that moment.
      for (const change of [{ rate_limit_sms_sent: 500 }, { hook_send_sms_enabled: false }]) {
        let done = false;
        const fake = api({
          name,
          before: (step, state, steps) => {
            if (!done && step === "GET" && steps.at(-2) === `limit ${HIGH}`) {
              done = true;
              Object.assign(state, change);
            }
          },
        });
        assert.equal((await on(fake)).code, 1);
        assert.ok(done);
        assert.equal(fake.state.rate_limit_sms_sent, LOW);
      }
      // The raise is applied and its answer lost, with every read failing from then on.
      const blind = api({
        name,
        before: (step, _state, steps) =>
          step === "GET" && steps.includes(`limit ${HIGH}`) ? down() : undefined,
      });
      const { code, out } = await on(blind);
      assert.equal(code, 1);
      assert.equal(blind.state.rate_limit_sms_sent, LOW);
      assert.match(out, /could not be read back/);
    });

    it(`${label}: if the limit can't be lowered, the hook is not switched off, and the log says what to do`, async () => {
      const refusing = api({
        name,
        auth: ACTIVE,
        before: (step) => (step === `limit ${LOW}` ? down() : undefined),
      });
      const { code, out } = await off(refusing);
      assert.equal(code, 1);
      assert.match(out, /ACTION NEEDED/);
      const ignoring = api({ name, auth: ACTIVE, ignore: ["rate_limit_sms_sent"] });
      assert.equal((await off(ignoring)).code, 1);
      for (const fake of [refusing, ignoring]) {
        assert.ok(!fake.steps.includes("hook off"));
        assert.equal(fake.state.hook_send_sms_enabled, true);
      }
    });

    it(`${label}: a dry run changes nothing and calls no function`, async () => {
      const fake = api({ name, auth: { rate_limit_sms_sent: 360 } });
      const { code, out } = await invoke(script, [...argv, "--dry-run"], { ...fake, env });
      assert.equal(code, 0);
      assert.match(out, new RegExp(String(HIGH)));
      assert.deepEqual(fake.steps, ["GET"]);
    });
  }
});

describe("check-send-sms-gate.mjs", () => {
  const refused = (reason) =>
    Response.json({ code: 403, error_code: "unknown", msg: `sms_refused: ${reason}` }, { status: 403 });
  const limited = () => Response.json({ code: 429, error_code: "over_sms_send_rate_limit", msg: "x" }, { status: 429 });

  const ON = { hook_send_sms_enabled: true, hook_send_sms_uri: URI };

  /** A project whose hook works; `replies` overrides its name, its settings or one endpoint. */
  function project(replies = {}) {
    const calls = [];
    const fetchImpl = async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : undefined;
      const path = new URL(url).pathname.replace("/auth/v1", "");
      calls.push({ method: init.method, url, path, body, raw: init.body, headers: init.headers });
      const phone = body?.phone;
      if (path === `/v1/projects/${REF}`) return Response.json({ name: replies.name ?? "mahol-staging" });
      if (path.endsWith("/config/auth")) return Response.json(replies.config ?? ON);
      if (path.endsWith("/api-keys")) {
        return Response.json([
          { name: "service_role", type: "legacy", api_key: "SERVICE-KEY" },
          { name: "default", type: "publishable", api_key: "sb_publishable_x" },
        ]);
      }
      if (path === "/functions/v1/send-sms") return replies.hook?.() ?? hookRefused("no_allowance");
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
    const count = (path) => calls.filter((call) => call.path === path).length;
    return { fetchImpl, calls, count };
  }
  const hookRefused = (reason) =>
    Response.json({ error: { http_code: 403, message: `sms_refused: ${reason}` } });
  const env = { SUPABASE_PROJECT_REF: REF, SUPABASE_ACCESS_TOKEN: TOKEN };
  const prodEnv = { ...env, SEND_SMS_HOOK_SECRET: SECRET };
  const production = (replies) => project({ name: "mahol-prod", ...replies });

  it("staging: passes when the direct call and the phone change are refused, and signs out", async () => {
    const p = project();
    const { code, out } = await invoke(checkGate, STAGING, { ...p, env });
    assert.equal(code, 0, out);
    assert.match(out, /Direct \/auth\/v1\/otp call: HTTP 403 unknown "sms_refused: no_allowance"/);
    assert.equal(out.match(/PASS/g).length, 4);
    assert.ok(!out.includes("SESSION") && !out.includes("SERVICE-KEY"));
    assert.equal(p.calls.at(-1).path, "/logout");
    assert.ok(p.calls.every((call) => call.headers.apikey !== "SERVICE-KEY"));
  });

  it("hook off, or pointing elsewhere, fails before Auth or the function is called", async () => {
    for (const config of [
      {},
      { ...ON, hook_send_sms_enabled: false },
      { ...ON, hook_send_sms_uri: "pg-functions://postgres/private/hook_send_sms" },
      { ...ON, hook_send_sms_uri: `${URI}/` },
    ]) {
      for (const [argv, p, e] of [
        [STAGING, project({ config }), env],
        [PRODUCTION, production({ config }), prodEnv],
      ]) {
        assert.equal((await invoke(checkGate, argv, { ...p, env: e })).code, 1);
        assert.ok(p.calls.every((call) => call.url.startsWith("https://api.supabase.com/")));
      }
    }
  });

  it("refuses the other environment's project before any call to it", async () => {
    for (const [argv, p] of [
      [STAGING, production()],
      [PRODUCTION, project()],
      [[...PRODUCTION, "--function-only"], project()],
    ]) {
      assert.equal((await invoke(checkGate, argv, { ...p, env: prodEnv })).code, 2);
      assert.equal(p.calls.length, 1);
    }
  });

  it("staging: a 2xx to the direct call fails at once, without another try", async () => {
    for (const status of [200, 201]) {
      const p = project({ otp: () => Response.json({}, { status }) });
      assert.equal((await invoke(checkGate, STAGING, { ...p, env })).code, 1);
      assert.equal(p.count("/otp"), 1);
    }
  });

  it("staging: waits for the new setting to reach Auth, then fails if we never refuse", async () => {
    let calls = 0;
    const late = project({
      otp: () => (++calls < 3 ? Response.json({ error_code: "sms_send_failed" }, { status: 422 }) : undefined),
    });
    assert.equal((await invoke(checkGate, STAGING, { ...late, env })).code, 0);
    assert.equal(calls, 3);
    const wrong = project({ otp: () => refused("not_configured") });
    assert.equal((await invoke(checkGate, STAGING, { ...wrong, env })).code, 1);
  });

  it("staging: fails when a phone change is accepted or left pending; 429 is not a pass", async () => {
    for (const replies of [{ change: () => Response.json({}) }, { pending: "923000000099" }]) {
      assert.equal((await invoke(checkGate, STAGING, { ...project(replies), env })).code, 1);
    }
    for (const replies of [{ otp: limited }, { change: limited }]) {
      const { code, out } = await invoke(checkGate, STAGING, { ...project(replies), env });
      assert.equal(code, 3);
      assert.match(out, /not proven/);
    }
  });

  it("production: reads the settings and signs one call to the function, and never calls Auth", async () => {
    const p = production();
    const { code, out } = await invoke(checkGate, PRODUCTION, { ...p, env: prodEnv });
    assert.equal(code, 0, out);
    assert.deepEqual(
      p.calls.map((call) => call.path),
      [`/v1/projects/${REF}`, `/v1/projects/${REF}/config/auth`, "/functions/v1/send-sms"],
    );
    const { url, headers, raw, body } = p.calls.at(-1);
    assert.equal(url, URI);
    const signed = `${headers["webhook-id"]}.${headers["webhook-timestamp"]}.${raw}`;
    const mac = createHmac("sha256", Buffer.alloc(32, 7)).update(signed).digest("base64");
    assert.equal(headers["webhook-signature"], `v1,${mac}`);
    // The function refuses to send when these differ, so this call can never deliver anything.
    assert.notEqual(body.sms.phone, body.user.phone);
    assert.equal(headers.Authorization, undefined);
  });

  it("production: --function-only works while the hook is still off", async () => {
    const p = production({ config: {} });
    const argv = [...PRODUCTION, "--function-only"];
    assert.equal((await invoke(checkGate, argv, { ...p, env: prodEnv })).code, 0);
    assert.equal(p.count("/functions/v1/send-sms"), 1);
    assert.equal((await invoke(checkGate, [...STAGING, "--function-only"], { ...p, env })).code, 2);
  });

  it("production: an accepted call fails at once; other answers are retried, then fail", async () => {
    const accepted = production({ hook: () => Response.json({}) });
    assert.equal((await invoke(checkGate, PRODUCTION, { ...accepted, env: prodEnv })).code, 1);
    assert.equal(accepted.count("/functions/v1/send-sms"), 1);
    for (const hook of [
      () => Response.json({ error: "unauthorized" }, { status: 401 }),
      () => new Response("slow down", { status: 429 }),
      () => hookRefused("not_configured"),
      () => hookRefused("destination_mismatch"),
    ]) {
      const p = production({ hook });
      assert.equal((await invoke(checkGate, PRODUCTION, { ...p, env: prodEnv })).code, 1);
      assert.equal(p.count("/functions/v1/send-sms"), 5);
    }
    let calls = 0;
    const late = production({
      hook: () => (++calls < 3 ? Response.json({ error: "unauthorized" }, { status: 401 }) : undefined),
    });
    assert.equal((await invoke(checkGate, PRODUCTION, { ...late, env: prodEnv })).code, 0);
  });

  it("needs a known environment, a project and a key", async () => {
    const fetchImpl = () => assert.fail("no request expected");
    for (const [argv, bad] of [
      [[], env],
      [["--env", "prod"], env],
      [STAGING, { ...env, SUPABASE_PROJECT_REF: "" }],
      [STAGING, { SUPABASE_PROJECT_REF: REF }],
      [PRODUCTION, env],
      [PRODUCTION, { ...env, SEND_SMS_HOOK_SECRET: "v1,whsec_short" }],
    ]) {
      assert.equal((await invoke(checkGate, argv, { env: bad, fetchImpl })).code, 2);
    }
  });
});

describe("the numbers the gate check uses", () => {
  // A taken number gets `phone_exists` from Auth before the hook is asked, so nothing would be proven
  // (this failed the first staging deploy of the hook).
  it("belong to no seeded demo user and are not test numbers", async () => {
    const seed = await readFile(new URL("../../supabase/seed.sql", import.meta.url), "utf8");
    const last = Number(/from generate_series\(1, (\d+)\) as n/.exec(seed)?.[1]);
    assert.ok(last >= 40, "the seed's phone range was not found");
    const taken = new Set(Object.keys(await readTestOtp()));
    for (let n = 1; n <= last; n++) taken.add(`9230000000${String(n).padStart(2, "0")}`);
    assert.ok(taken.has(TEST_NUMBER));
    for (const number of [NOBODY, NOBODY_ELSE]) assert.ok(!taken.has(number.slice(1)), number);
  });
});
