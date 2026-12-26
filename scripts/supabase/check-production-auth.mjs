#!/usr/bin/env node
// Read-only check of PRODUCTION before a release changes anything (release.yml). The invite-only switch, the
// lock on draft legal pages and the ban list are all enforced by Auth's Before User Created hook, so without
// it anyone could create an account by calling Auth directly. Passes only when new accounts are impossible
// (`disable_signup`) or that hook is on, and nothing is confirmed without a code. Then the ways to sign in:
// Google and e-mail on, Auth's Send Email hook on (without it Supabase would send by itself, past our limits),
// no test numbers, and phone sign-in off, unless SEND_SMS_HOOK is `on`, the switch for phone codes. Also asks
// the database whether the web's server key works, when the key is in the environment.
//
//   node scripts/supabase/check-production-auth.mjs
//
// Environment: SUPABASE_ACCESS_TOKEN and SUPABASE_PROJECT_REF; optional SUPABASE_SECRET_KEY,
// SEND_EMAIL_HOOK_SECRET (compared with what Auth shows; only a warning), SEND_SMS_HOOK and
// SMS_HOOK_PROBE_PHONE_SET ("true" when that secret exists). Prints no secret. Exit codes: 0 pass, 1 a check failed, 2 can't be checked. docs/runbooks/deploy.md, "Auth hooks".

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  BEFORE_USER_CREATED_URI,
  EMAIL_CODE,
  EMAIL_RATE_LIMIT_BEHIND_HOOK,
  isStoredSecret,
  managementApi,
  scrubber,
  sendEmailHookActive,
  STAGING_NAME,
} from "./hosted-auth-config.mjs";

/** What is wrong with these Auth settings; empty = nothing. A missing value counts as wrong. */
export function authProblems(auth, { ref, phoneCodes = false, probePhoneSet = false }) {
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
  if (auth.mailer_autoconfirm !== false) {
    problems.push(
      "E-mail addresses could be confirmed without a code: switch on 'Confirm email' (Authentication, " +
        "Providers, Email; mailer_autoconfirm must be false).",
    );
  }
  if (auth.external_anonymous_users_enabled === true) {
    problems.push("Anonymous sign-ins are on. Switch them off (Authentication, Sign In / Providers).");
  }
  if (auth.external_google_enabled !== true || !auth.external_google_client_id) {
    problems.push("Sign-in with Google is off or has no client id (Authentication, Providers, Google).");
  }
  if (auth.external_email_enabled !== true) {
    problems.push("Sign-in by e-mail is off (Authentication, Providers, Email).");
  } else {
    const { mailer_otp_exp: seconds, mailer_otp_length: digits } = auth;
    if (!(typeof seconds === "number" && seconds > 0 && seconds <= EMAIL_CODE.seconds)) {
      problems.push(
        `Codes by e-mail must expire after ${EMAIL_CODE.seconds} seconds at most: Auth counts no wrong tries per code ` +
          "(Authentication, Providers, Email, 'Email OTP Expiration'; mailer_otp_exp).",
      );
    }
    if (digits !== EMAIL_CODE.digits) {
      problems.push(
        `Codes by e-mail must have ${EMAIL_CODE.digits} digits (Authentication, Providers, Email, ` +
          "'Email OTP Length'; mailer_otp_length).",
      );
    }
  }
  if (!sendEmailHookActive(auth, ref)) {
    problems.push(
      "Auth's Send Email hook is off or doesn't point at this project's send-email function, so Supabase " +
        "would send e-mail by itself, past our limits (Authentication, Hooks, Send Email).",
    );
  }
  // The other way round is fine: the hook has to be on before phone sign-in opens (runbook, "Phone codes").
  if (!phoneCodes && auth.external_phone_enabled === true) {
    problems.push(
      "Phone sign-in is on in Auth, but production sends no codes by phone. Switch it off " +
        "(Authentication, Providers, Phone), or see 'Phone codes in production' in the runbook.",
    );
  }
  if (phoneCodes && probePhoneSet && auth.external_phone_enabled !== true) {
    problems.push(
      "SMS_HOOK_PROBE_PHONE is set while phone sign-in is off in Auth: the release would ask Auth for a code by " +
        "phone, get another refusal than ours and roll back. Delete that secret until phone sign-in is open.",
    );
  }
  if (String(auth.sms_test_otp ?? "").trim() !== "") {
    problems.push(
      "Auth has test OTP numbers: each is a sign-in with a public code. Remove them (Authentication, " +
        "Providers, Phone).",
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
  const emailHookSecret = env.SEND_EMAIL_HOOK_SECRET ?? "";
  const phoneCodes = env.SEND_SMS_HOOK === "on"; // exactly, as in release.yml
  const scrub = scrubber(token, key, emailHookSecret);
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
    const auth = await request("GET", `/v1/projects/${ref}/config/auth`);
    const probePhoneSet = env.SMS_HOOK_PROBE_PHONE_SET === "true";
    problems = authProblems(auth, { ref, phoneCodes, probePhoneSet });
    // Never a refusal: how the API shows a hook secret isn't documented, and on staging it is neither the
    // secret nor its SHA-256. check-functions-ready.mjs proves the function's copy with a signed call.
    if (emailHookSecret && !isStoredSecret(auth.hook_send_email_secrets, emailHookSecret)) {
      log(
        "::warning title=Send Email hook secret not confirmed::What Auth shows of its hook secret can't be " +
          "matched with SEND_EMAIL_HOOK_SECRET. That is usual, but if codes by e-mail fail after this release, " +
          "apply Terraform: both come from the workspace variable send_email_hook_secret.",
      );
    }
    if (!(auth.rate_limit_email_sent >= EMAIL_RATE_LIMIT_BEHIND_HOOK)) {
      log(
        "::warning title=Auth's hourly e-mail limit is low::Refused calls count towards it, so a stranger " +
          `could block e-mail codes. rate_limit_email_sent should be ${EMAIL_RATE_LIMIT_BEHIND_HOOK} (apply Terraform).`,
      );
    }

    if (key) {
      const response = await fetchImpl(
        `https://${ref}.supabase.co/rest/v1/app_settings?select=id,sms_sends_per_hour&limit=1`,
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
      } else if (response.status === 200 && !phoneCodes) {
        const [settings] = await response.json();
        if (settings?.sms_sends_per_hour !== 0) {
          log(
            "::warning title=Second lock for SMS is open::Phone codes are off, so app_settings.sms_sends_per_hour " +
              "should be 0 (docs/runbooks/deploy.md, After the first release).",
          );
        }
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
    log("PASS: new accounts are off or go through our hook, sign-in is as planned, and e-mail goes through our function.");
  }
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await run({ env: process.env });
}
