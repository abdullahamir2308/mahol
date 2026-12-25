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

import { createHmac, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  HOOK_SECRET_SHAPE,
  managementApi,
  readTestOtp,
  scrubber,
  sendSmsHookUri,
  STAGING_NAME,
} from "./hosted-auth-config.mjs";

/**
 * Fit the Pakistani pattern and are nobody's: not test numbers and not seeded demo users (01 to 40), for
 * which Auth answers a phone change with `phone_exists` before it asks the hook.
 */
export const NOBODY = "+923000000000";
export const NOBODY_ELSE = "+923000000099";
/** The seeded female host: the staging smoke run signs in as other users. */
export const TEST_NUMBER = "923000000004";
/** A changed Auth setting or function secret takes a moment to reach the running service. */
export const ATTEMPT_DELAYS_MS = [5_000, 10_000, 20_000, 30_000];

/** A Send SMS event signed as Supabase Auth signs it (Standard Webhooks). */
function signedEvent(secret) {
  const id = `gate_${randomUUID()}`;
  const timestamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({
    user: { id: randomUUID(), phone: NOBODY.slice(1) },
    // Another number than the user's: the function refuses that too (destination_mismatch), so nothing
    // is sent even if somebody announced NOBODY through /auth/otp a moment ago.
    sms: { otp: "000000", phone: NOBODY_ELSE.slice(1) },
  });
  const key = Buffer.from(secret.slice(secret.indexOf("whsec_") + "whsec_".length), "base64");
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return {
    body,
    headers: {
      "Content-Type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": `v1,${signature}`,
    },
  };
}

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
  let apikey;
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

  /** The function itself, asked the way Auth asks it. Nothing can be sent (see signedEvent). */
  const functionRefuses = async () => {
    for (let attempt = 0; ; attempt++) {
      let status = 0;
      let text = "";
      try {
        const init = { method: "POST", ...signedEvent(secret) };
        const response = await fetchImpl(sendSmsHookUri(ref), init);
        status = response.status;
        text = await response.text();
      } catch {
        // No answer: tried again below.
      }
      log(`Signed call to send-sms: HTTP ${status} ${text.slice(0, 200)}`);
      let error;
      try {
        error = JSON.parse(text)?.error;
      } catch {
        // Not JSON: not our function's answer.
      }
      if (status === 200 && error?.http_code === 403 && error.message === "sms_refused: no_allowance") {
        return true;
      }
      // Accepted: trying again would only hide it.
      if (status >= 200 && status < 300 && !error) return false;
      if (attempt === ATTEMPT_DELAYS_MS.length) return false;
      await sleep(ATTEMPT_DELAYS_MS[attempt]);
    }
  };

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
      if (!(await functionRefuses())) {
        return stop(1, "send-sms did not refuse a number without an allowance (runbook: Send SMS hook)");
      }
      log("PASS: the function refuses a number without an allowance.");
      return 0;
    }

    const keys = await request("GET", `/v1/projects/${ref}/api-keys`);
    const found =
      keys.find((key) => key.type === "publishable") ?? keys.find((key) => key.name === "anon");
    if (!found?.api_key) return stop(1, "the project has no publishable or anon key");
    apikey = found.api_key;
    const health = await auth("GET", "/health");
    log(`Auth ${health.json.version ?? "(unknown version)"} on ${target}.`);

    let reply;
    for (let attempt = 0; ; attempt++) {
      reply = await auth("POST", "/otp", { phone: NOBODY, create_user: true });
      log(`Direct /auth/v1/otp call: ${show(reply)}`);
      if (reply.status === 429 || refusedWith(reply, "no_allowance")) break;
      if (reply.status >= 200 && reply.status < 300) {
        return stop(1, "Auth accepted a direct call: the send-sms function did not refuse it");
      }
      if (attempt === ATTEMPT_DELAYS_MS.length) {
        return stop(1, "a direct call was not refused by the send-sms function (runbook: Send SMS hook)");
      }
      await sleep(ATTEMPT_DELAYS_MS[attempt]);
    }
    if (reply.status === 429) return stop(3, "not proven: Auth's rate limit answered first");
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
      return stop(1, `the test number could not sign in: ${show(asked)}, then ${show(signedIn)}`);
    }
    log("PASS: a test number signs in with the hook on.");
    try {
      const change = await auth("PUT", "/user", { phone: NOBODY_ELSE }, session);
      log(`Phone change by a signed-in user: ${show(change)}`);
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
