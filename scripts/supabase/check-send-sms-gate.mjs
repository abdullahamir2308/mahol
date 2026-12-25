#!/usr/bin/env node
// Proves on a hosted project that only our own POST /auth/otp can make Auth send a code.
//
//   node scripts/supabase/check-send-sms-gate.mjs --env staging
//   node scripts/supabase/check-send-sms-gate.mjs --env production [--function-only]
//
// Environment: SUPABASE_PROJECT_REF, SUPABASE_ACCESS_TOKEN and, for production, SEND_SMS_HOOK_SECRET
// (neither secret is ever printed).
//
// Both read Auth's settings first: the Send SMS hook must be on and point at this project's function.
//
// Staging then calls Auth directly, as an attacker with the public key would. Nothing can be delivered
// there. Each refusal counts once towards Auth's hourly SMS cap.
//   1. POST /auth/v1/otp for a number nobody has. Expected: 403 `sms_refused: no_allowance`. Any 2xx
//      means Auth accepted the call, so it fails at once instead of trying again.
//   2. A test number signs in (so test sign-in works with the hook on), then asks for a phone change.
//      Expected: 403 `sms_refused: phone_change_not_supported`, and no pending change.
//
// Production never calls Auth: if the hook were off, that call would text a real person. It sends the
// function a signed event for a number without an allowance and expects `sms_refused: no_allowance`.
// --function-only leaves the settings out: release.yml uses it before it points Auth at the function.
//
// Exit codes: 0 refused as expected, 1 not refused as expected, 3 not proven (Auth's own rate limit
// answered first, HTTP 429; the workflow fails on it), 2 usage.

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  directCall,
  functionRefuses,
  NOBODY_ELSE,
  publicAuthClient,
  refusedWith,
  sendSmsHookUri,
  showReply,
} from "./auth-sms-cap.mjs";
import {
  HOOK_SECRET_SHAPE,
  managementApi,
  readTestOtp,
  scrubber,
  STAGING_NAME,
} from "./hosted-auth-config.mjs";

/** The seeded female host: the staging smoke run signs in as other users. */
export const TEST_NUMBER = "923000000004";

export async function run({
  argv = [],
  env = {},
  fetchImpl = globalThis.fetch,
  stdout = console.log,
  stderr = console.error,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
} = {}) {
  const token = env.SUPABASE_ACCESS_TOKEN ?? "";
  const secret = env.SEND_SMS_HOOK_SECRET ?? "";
  const scrub = scrubber(token, secret);
  const log = (text) => stdout(scrub(text));
  const stop = (code, text) => {
    stderr(scrub(`check-send-sms-gate: ${text}`));
    return code;
  };

  const functionOnly = argv.length === 3 && argv[1] === "production" && argv[2] === "--function-only";
  const target = argv[0] === "--env" && (argv.length === 2 || functionOnly) ? argv[1] : undefined;
  const ref = env.SUPABASE_PROJECT_REF ?? "";
  if (target !== "staging" && target !== "production") {
    return stop(2, "usage: --env staging | --env production [--function-only]");
  }
  if (!/^[a-z0-9]{20}$/.test(ref)) return stop(2, "SUPABASE_PROJECT_REF is missing or malformed");
  if (!token) return stop(2, "SUPABASE_ACCESS_TOKEN is not set");
  if (target === "production" && !HOOK_SECRET_SHAPE.test(secret)) {
    return stop(2, "SEND_SMS_HOOK_SECRET is missing or doesn't look like v1,whsec_<base64>");
  }

  const request = managementApi({ token, fetchImpl, log, sleep });

  try {
    // The staging check calls Auth with real-looking numbers, so it must never reach another project.
    const { name } = await request("GET", `/v1/projects/${ref}`);
    if (typeof name !== "string" || STAGING_NAME.test(name) !== (target === "staging")) {
      return stop(2, `refusing: project ${ref} is not the ${target} project`);
    }
    if (!functionOnly) {
      const config = await request("GET", `/v1/projects/${ref}/config/auth`);
      if (config.hook_send_sms_enabled !== true) return stop(1, "the Send SMS hook is off in Auth");
      if (config.hook_send_sms_uri !== sendSmsHookUri(ref)) {
        return stop(1, "the Send SMS hook in Auth doesn't point at this project's send-sms function");
      }
      log("PASS: Auth's Send SMS hook is on and points at the send-sms function.");
    }
    if (target === "production") {
      if (!(await functionRefuses({ ref, secret, fetchImpl, sleep, log }))) {
        return stop(1, "send-sms did not refuse a number without an allowance (runbook: Send SMS hook)");
      }
      log("PASS: the function refuses a number without an allowance.");
      return 0;
    }

    const auth = await publicAuthClient({ request, ref, fetchImpl });
    const health = await auth("GET", "/health");
    log(`Auth ${health.json.version ?? "(unknown version)"} on ${target}.`);

    const answer = await directCall({ auth, sleep, log });
    if (answer === "limited") return stop(3, "not proven: Auth's rate limit answered first");
    if (answer !== "refused") {
      return stop(1, `a direct call was ${answer} by the send-sms function (runbook: Send SMS hook)`);
    }
    log("PASS: a direct call is refused, because it has no allowance.");

    const code = (await readTestOtp())[TEST_NUMBER];
    const asked = await auth("POST", "/otp", { phone: `+${TEST_NUMBER}`, create_user: false });
    if (asked.status === 429) return stop(3, "not proven: the test number was used moments ago");
    const signedIn = await auth("POST", "/verify", {
      phone: `+${TEST_NUMBER}`,
      token: code,
      type: "sms",
    });
    const session = signedIn.json.access_token;
    if (asked.status !== 200 || !session) {
      return stop(1, `the test number could not sign in: ${showReply(asked)}, then ${showReply(signedIn)}`);
    }
    log("PASS: a test number signs in with the hook on.");
    try {
      const change = await auth("PUT", "/user", { phone: NOBODY_ELSE }, session);
      log(`Phone change by a signed-in user: ${showReply(change)}`);
      if (change.status === 429) return stop(3, "not proven: Auth's rate limit answered first");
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
