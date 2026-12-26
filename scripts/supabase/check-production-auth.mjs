#!/usr/bin/env node
// Read-only check of PRODUCTION before a release changes anything (release.yml). The invite-only switch, the
// lock on draft legal pages and the ban list are all enforced by Auth's Before User Created hook, so without
// it anyone could create an account by calling Auth directly. Passes only when new accounts are impossible
// (`disable_signup`) or that hook is on, and phones are never confirmed without a code. Also asks the
// database whether the web's server key works, when the key is in the environment.
//
//   node scripts/supabase/check-production-auth.mjs
//
// Environment: SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF; optional SUPABASE_SECRET_KEY. Prints no
// secret. Exit codes: 0 pass, 1 a check failed, 2 can't be checked. docs/runbooks/deploy.md, "Auth hooks".

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  BEFORE_USER_CREATED_URI,
  managementApi,
  scrubber,
  STAGING_NAME,
} from "./hosted-auth-config.mjs";

/** What is wrong with these Auth settings; empty = nothing. A missing value counts as wrong. */
export function authProblems(auth) {
  const problems = [];
  const hooked =
    auth.hook_before_user_created_enabled === true &&
    auth.hook_before_user_created_uri === BEFORE_USER_CREATED_URI;
  if (auth.disable_signup !== true && !hooked) {
    problems.push(
      "Anyone could create an account: sign-ups are allowed (disable_signup) while the Before User Created " +
        "hook is off or points elsewhere. Before the first release set disable_signup = true; after it, " +
        "switch the hook on and only then allow sign-ups (infra/MANUAL.md, Supabase).",
    );
  }
  if (auth.sms_autoconfirm !== false) {
    problems.push(
      "Phone numbers could be confirmed without a code: switch on 'Enable phone confirmations' " +
        "(Authentication, Providers, Phone; sms_autoconfirm must be false).",
    );
  }
  return problems;
}

export async function run({
  env = {},
  fetchImpl = globalThis.fetch,
  stdout = console.log,
  stderr = console.error,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
} = {}) {
  const token = env.SUPABASE_ACCESS_TOKEN ?? "";
  const ref = env.SUPABASE_PROJECT_REF ?? "";
  const key = env.SUPABASE_SECRET_KEY ?? "";
  const scrub = scrubber(token, key);
  const log = (text) => stdout(scrub(text));
  const stop = (text) => {
    stderr(scrub(`check-production-auth: ${text}`));
    return 2;
  };
  if (!token) return stop("SUPABASE_ACCESS_TOKEN is not set");
  if (!/^[a-z0-9]{20}$/.test(ref)) return stop("SUPABASE_PROJECT_REF is missing or malformed");

  let problems;
  try {
    const request = managementApi({ token, fetchImpl, log, sleep });
    const project = await request("GET", `/v1/projects/${ref}`);
    if (typeof project?.name !== "string" || STAGING_NAME.test(project.name)) {
      return stop(`project ${ref} has no name or is a staging project`);
    }
    problems = authProblems(await request("GET", `/v1/projects/${ref}/config/auth`));

    if (key) {
      const response = await fetchImpl(
        `https://${ref}.supabase.co/rest/v1/app_settings?select=id&limit=1`,
        { headers: { apikey: key, Authorization: `Bearer ${key}` } },
      );
      log(`The web's server key (SUPABASE_SECRET_KEY): HTTP ${response.status}`);
      // Before the first release the table is missing (404), which still means that the key was accepted.
      if (response.status === 401 || response.status === 403) {
        problems.push(
          "The database refuses SUPABASE_SECRET_KEY, so nobody could sign in. Set it again " +
            "(docs/runbooks/deploy.md, Troubleshooting).",
        );
      } else if (response.status !== 200 && response.status !== 404) {
        return stop("the database didn't answer the check of SUPABASE_SECRET_KEY; run the release again");
      }
    } else {
      log(
        "::notice title=Server key not checked::SUPABASE_SECRET_KEY is not a GitHub secret here, so a wrong " +
          "key in the Vercel project would not be noticed.",
      );
    }
  } catch (err) {
    return stop(err.message);
  }
  for (const problem of problems) log(`::error title=Production Auth is not safe to release::${problem}`);
  if (problems.length === 0) {
    log("PASS: new accounts are off or go through our hook, and phones need a code.");
  }
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await run({ env: process.env });
}
