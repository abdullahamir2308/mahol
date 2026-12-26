#!/usr/bin/env node
// Checks that deployed Edge Functions have their secrets, and for send-email also that Auth really asks it.
// Read-only: each function gets one call it must refuse.
//
//   node scripts/supabase/check-functions-ready.mjs notify purge-verifications send-email
//   node scripts/supabase/check-functions-ready.mjs --hook-only        only Auth's Send Email hook
//   node scripts/supabase/check-functions-ready.mjs --warn send-sms    says what is wrong, always exits 0
//
// Ready means HTTP 401 `{"error":"unauthorized"}`: the function itself answered (not the gateway's JWT check)
// and has a secret to compare with. `not_configured` fails, unlike in the workflow steps that only ask
// whether a function is there. For send-email, Auth's Send Email hook must be on and point at this project's
// function: without it Supabase sends e-mail by itself, past our limits. It has to stay on in a failed release
// and in a rollback, so both run this at the end. docs/runbooks/deploy.md, "Send Email hook".
//
// With SEND_EMAIL_HOOK_SECRET in the environment, send-email also gets a call signed with it, for an address
// that nobody asked a code for. The function must refuse it for that reason: so it holds the same secret, and
// nothing is sent. This says nothing about Auth's copy.
//
// Environment: SUPABASE_PROJECT_REF; for send-email also SUPABASE_ACCESS_TOKEN and, optional,
// SEND_EMAIL_HOOK_SECRET (neither is ever printed).
// Exit codes: 0 ready, 1 not ready, 2 usage.

import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ATTEMPT_DELAYS_MS, signedEvent } from "./auth-sms-cap.mjs";
import { managementApi, scrubber, sendEmailHookActive } from "./hosted-auth-config.mjs";

const WRONG_SECRET = { notify: "x-notify-secret", "purge-verifications": "x-purge-secret" };
const FUNCTIONS = [...Object.keys(WRONG_SECRET), "send-email", "send-sms"];
const REFUSED = "email_refused: no_allowance";

/** What Auth would send for a code, to an address that can't exist and that nobody can have announced. */
const emailEvent = () => ({
  user: { id: randomUUID(), email: `gate-${randomUUID()}@mahol.invalid` },
  email_data: {
    token: "000000",
    token_hash: "gate",
    token_new: "",
    token_hash_new: "",
    redirect_to: "",
    site_url: "",
    email_action_type: "magiclink",
  },
});

export async function run({
  argv: given = [],
  env = {},
  fetchImpl = globalThis.fetch,
  stdout = console.log,
  stderr = console.error,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
} = {}) {
  const token = env.SUPABASE_ACCESS_TOKEN ?? "";
  const ref = env.SUPABASE_PROJECT_REF ?? "";
  const secret = env.SEND_EMAIL_HOOK_SECRET ?? "";
  const scrub = scrubber(token, secret);
  const log = (text) => stdout(scrub(text));
  const hookOnly = given.length === 1 && given[0] === "--hook-only";
  const warnOnly = given[0] === "--warn";
  const argv = hookOnly ? [] : given.slice(warnOnly ? 1 : 0);
  const checkHook = hookOnly || argv.includes("send-email");
  if ((argv.length === 0 && !hookOnly) || argv.some((name) => !FUNCTIONS.includes(name))) {
    stderr(`check-functions-ready: name one or more of ${FUNCTIONS.join(", ")}`);
    return 2;
  }
  if (!/^[a-z0-9]{20}$/.test(ref) || (checkHook && !token)) {
    stderr("check-functions-ready: SUPABASE_PROJECT_REF or SUPABASE_ACCESS_TOKEN is missing or malformed");
    return 2;
  }

  /** True when send-email refuses a rightly signed event because nobody asked for that code. */
  const refusesSigned = async () => {
    for (let attempt = 0; ; attempt++) {
      let status = 0;
      let text = "";
      try {
        const init = { method: "POST", ...signedEvent(secret, emailEvent()) };
        const response = await fetchImpl(`https://${ref}.supabase.co/functions/v1/send-email`, init);
        status = response.status;
        text = await response.text();
      } catch {
        // No answer: tried again below.
      }
      log(`Signed call to send-email: HTTP ${status} ${text.slice(0, 200)}`);
      let error;
      try {
        error = JSON.parse(text)?.error;
      } catch {
        // Not JSON: not our function's answer.
      }
      if (status === 200 && error?.http_code === 403 && error.message === REFUSED) return true;
      // Accepted: trying again would only hide it.
      if (status >= 200 && status < 300 && !error) return false;
      if (attempt === ATTEMPT_DELAYS_MS.length) return false;
      await sleep(ATTEMPT_DELAYS_MS[attempt]);
    }
  };

  /** True once it refuses us; a new secret takes a moment to arrive. */
  const refusesUs = async (name) => {
    for (let attempt = 0; ; attempt++) {
      let answer = "no answer";
      try {
        const response = await fetchImpl(`https://${ref}.supabase.co/functions/v1/${name}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(WRONG_SECRET[name] ? { [WRONG_SECRET[name]]: "smoke-wrong-secret" } : {}),
          },
          body: "{}",
        });
        const text = await response.text();
        if (response.status === 401 && text === '{"error":"unauthorized"}') return true;
        // Only asked while phone codes are off, when it may have no secret.
        if (name === "send-sms" && text === '{"error":"not_configured"}') return true;
        answer = `HTTP ${response.status} ${text.slice(0, 200)}`;
      } catch {
        // Tried again below.
      }
      log(`${name}: ${answer}`);
      if (attempt === ATTEMPT_DELAYS_MS.length) return false;
      await sleep(ATTEMPT_DELAYS_MS[attempt]);
    }
  };

  let ready = true;
  const report = (ok, good, bad) => {
    log(ok ? `PASS: ${good}` : `::${warnOnly ? "warning" : "error"} title=Not ready::${bad}`);
    ready &&= ok;
  };
  for (const name of argv) {
    report(
      await refusesUs(name),
      `${name} has its secret and refuses a stranger.`,
      `${name} did not refuse a stranger as it does when its secrets are set.`,
    );
  }
  if (argv.includes("send-email") && secret) {
    report(
      await refusesSigned(),
      "send-email holds our hook secret and refuses a code that nobody asked for.",
      `send-email did not answer a signed call with "${REFUSED}": its SEND_EMAIL_HOOK_SECRET is another one, ` +
        "or it sends what nobody asked for (docs/runbooks/deploy.md, Send Email hook).",
    );
  }
  if (checkHook) {
    let active = false;
    try {
      const request = managementApi({ token, fetchImpl, log, sleep });
      active = sendEmailHookActive(await request("GET", `/v1/projects/${ref}/config/auth`), ref);
    } catch (err) {
      log(err.message);
    }
    report(
      active,
      "Auth's Send Email hook is on and points at send-email.",
      "Auth's Send Email hook is off, points elsewhere or couldn't be read. Switch it on in the dashboard at " +
        "once (Authentication, Hooks, Send Email): without it Supabase sends e-mail past our limits.",
    );
  }
  return ready || warnOnly ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await run({ argv: process.argv.slice(2), env: process.env });
}
