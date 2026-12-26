#!/usr/bin/env node
// Checks that deployed Edge Functions have their secrets, and for send-email also that Auth really asks it.
// Read-only: each function gets one call it must refuse.
//
//   node scripts/supabase/check-functions-ready.mjs notify purge-verifications send-email
//
// Ready means HTTP 401 `{"error":"unauthorized"}`: the function itself answered (not the gateway's JWT check)
// and has a secret to compare with. `not_configured` fails, unlike in the workflow steps that only ask
// whether a function is there. For send-email, Auth's Send Email hook must be on and point at this project's
// function: without it Supabase sends e-mail by itself, past our limits. It has to stay on in a failed release
// and in a rollback, so both run this at the end. docs/runbooks/deploy.md, "Send Email hook".
//
// Environment: SUPABASE_PROJECT_REF; for send-email also SUPABASE_ACCESS_TOKEN (never printed).
// Exit codes: 0 ready, 1 not ready, 2 usage.

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ATTEMPT_DELAYS_MS } from "./auth-sms-cap.mjs";
import { managementApi, scrubber, sendEmailHookActive } from "./hosted-auth-config.mjs";

const WRONG_SECRET = { notify: "x-notify-secret", "purge-verifications": "x-purge-secret" };
const FUNCTIONS = [...Object.keys(WRONG_SECRET), "send-email"];

export async function run({
  argv = [],
  env = {},
  fetchImpl = globalThis.fetch,
  stdout = console.log,
  stderr = console.error,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
} = {}) {
  const token = env.SUPABASE_ACCESS_TOKEN ?? "";
  const ref = env.SUPABASE_PROJECT_REF ?? "";
  const log = (text) => stdout(scrubber(token)(text));
  if (argv.length === 0 || argv.some((name) => !FUNCTIONS.includes(name))) {
    stderr(`check-functions-ready: name one or more of ${FUNCTIONS.join(", ")}`);
    return 2;
  }
  if (!/^[a-z0-9]{20}$/.test(ref) || (argv.includes("send-email") && !token)) {
    stderr("check-functions-ready: SUPABASE_PROJECT_REF or SUPABASE_ACCESS_TOKEN is missing or malformed");
    return 2;
  }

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
    log(ok ? `PASS: ${good}` : `::error title=Not ready::${bad}`);
    ready &&= ok;
  };
  for (const name of argv) {
    report(
      await refusesUs(name),
      `${name} has its secret and refuses a stranger.`,
      `${name} did not refuse a stranger as it does when its secrets are set.`,
    );
  }
  if (argv.includes("send-email")) {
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
  return ready ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await run({ argv: process.argv.slice(2), env: process.env });
}
