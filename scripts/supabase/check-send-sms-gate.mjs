#!/usr/bin/env node
// Proves on a hosted project that only our own POST /auth/otp can make Auth send a code: it calls
// Supabase Auth directly, as an attacker with the public key would, and expects a refusal by the
// send-sms function. deploy-staging.yml and release.yml run it after pointing Auth at the hook.
//
//   node scripts/supabase/check-send-sms-gate.mjs --env staging|production
//
// Environment: SUPABASE_PROJECT_REF, and either SUPABASE_PUBLISHABLE_KEY (public: it is in the web
// bundle) or SUPABASE_ACCESS_TOKEN (never printed; used only to look that key up).
//
//   1. POST /auth/v1/otp for a number nobody has. Expected: 403 `sms_refused: no_allowance`.
//   2. Staging only: a test number signs in (so test sign-in works with the hook on), then asks for a
//      phone change. Expected: 403 `sms_refused: phone_change_not_supported`, and no pending change.
//
// It never uses a possibly real number. Each refusal counts once towards Auth's hourly SMS cap.
// Exit codes: 0 refused as expected, 1 not refused as expected, 3 inconclusive (Auth's own rate limit
// answered first, HTTP 429), 2 usage.

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { managementApi, readTestOtp, scrubber } from "./hosted-auth-config.mjs";

/** Fits the Pakistani pattern; 300 0000000 and 300 0000009 are nobody's, and not test numbers. */
export const NOBODY = "+923000000000";
export const NOBODY_ELSE = "+923000000009";
/** The seeded female host: the staging smoke run signs in as other users. */
export const TEST_NUMBER = "923000000004";
/** A changed Auth setting takes a moment to reach the running service. */
export const ATTEMPT_DELAYS_MS = [5_000, 10_000, 20_000, 30_000];

export async function run({
  argv = [],
  env = {},
  fetchImpl = globalThis.fetch,
  stdout = console.log,
  stderr = console.error,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
} = {}) {
  const token = env.SUPABASE_ACCESS_TOKEN ?? "";
  const scrub = scrubber(token);
  const log = (text) => stdout(scrub(text));
  const stop = (code, text) => {
    stderr(scrub(`check-send-sms-gate: ${text}`));
    return code;
  };

  const target = argv[0] === "--env" && argv.length === 2 ? argv[1] : undefined;
  const ref = env.SUPABASE_PROJECT_REF ?? "";
  if (target !== "staging" && target !== "production") {
    return stop(2, "usage: --env staging|production");
  }
  if (!/^[a-z0-9]{20}$/.test(ref)) return stop(2, "SUPABASE_PROJECT_REF is missing or malformed");
  if (!token && !env.SUPABASE_PUBLISHABLE_KEY) {
    return stop(2, "set SUPABASE_PUBLISHABLE_KEY or SUPABASE_ACCESS_TOKEN");
  }

  let apikey = env.SUPABASE_PUBLISHABLE_KEY;
  const auth = async (method, path, body, session) => {
    const response = await fetchImpl(`https://${ref}.supabase.co/auth/v1${path}`, {
      method,
      headers: {
        apikey,
        "Content-Type": "application/json",
        ...(session ? { Authorization: `Bearer ${session}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let json = {};
    try {
      json = JSON.parse(text) ?? {};
    } catch {
      // Not JSON (a gateway error page): the status says enough.
    }
    return { status: response.status, json };
  };
  // Status, code and message only: a success body holds a session.
  const show = ({ status, json }) =>
    `HTTP ${status} ${json.error_code ?? ""} "${String(json.msg ?? json.message ?? "").slice(0, 200)}"`;
  const refusedWith = ({ status, json }, reason) =>
    status === 403 && (json.msg ?? json.message) === `sms_refused: ${reason}`;

  try {
    if (!apikey) {
      const request = managementApi({ token, fetchImpl, log, sleep });
      const keys = await request("GET", `/v1/projects/${ref}/api-keys`);
      const found =
        keys.find((key) => key.type === "publishable") ?? keys.find((key) => key.name === "anon");
      if (!found?.api_key) return stop(1, "the project has no publishable or anon key");
      apikey = found.api_key;
    }
    const health = await auth("GET", "/health");
    log(`Auth ${health.json.version ?? "(unknown version)"} on ${target}.`);

    let reply;
    for (let attempt = 0; ; attempt++) {
      reply = await auth("POST", "/otp", { phone: NOBODY, create_user: true });
      log(`Direct /auth/v1/otp call: ${show(reply)}`);
      if (reply.status === 429 || refusedWith(reply, "no_allowance")) break;
      if (attempt === ATTEMPT_DELAYS_MS.length) {
        return stop(1, "a direct call was not refused by the send-sms function (runbook: Send SMS hook)");
      }
      await sleep(ATTEMPT_DELAYS_MS[attempt]);
    }
    if (reply.status === 429) return stop(3, "inconclusive: Auth's rate limit answered first");
    log("PASS: a direct call is refused, because it has no allowance.");
    if (target === "production") return 0;

    const code = (await readTestOtp())[TEST_NUMBER];
    const asked = await auth("POST", "/otp", { phone: `+${TEST_NUMBER}`, create_user: false });
    if (asked.status === 429) return stop(3, "inconclusive: the test number was used moments ago");
    const signedIn = await auth("POST", "/verify", {
      phone: `+${TEST_NUMBER}`,
      token: code,
      type: "sms",
    });
    const session = signedIn.json.access_token;
    if (asked.status !== 200 || !session) {
      return stop(1, `the test number could not sign in: ${show(asked)}, then ${show(signedIn)}`);
    }
    log("PASS: a test number signs in with the hook on.");
    try {
      const change = await auth("PUT", "/user", { phone: NOBODY_ELSE }, session);
      log(`Phone change by a signed-in user: ${show(change)}`);
      if (change.status === 429) return stop(3, "inconclusive: Auth's rate limit answered first");
      const user = await auth("GET", "/user", undefined, session);
      if (!refusedWith(change, "phone_change_not_supported") || user.json.new_phone) {
        return stop(1, "a phone change was not refused by the send-sms function");
      }
      log("PASS: a phone change is refused and leaves nothing pending.");
      return 0;
    } finally {
      await auth("POST", "/logout?scope=local", undefined, session);
    }
  } catch (err) {
    return stop(1, err.message);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await run({ argv: process.argv.slice(2), env: process.env });
}
