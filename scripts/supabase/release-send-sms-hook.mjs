#!/usr/bin/env node
// Points PRODUCTION Auth at the send-sms Edge Function, or switches that hook off. Run by release.yml
// only (docs/runbooks/deploy.md, "Send SMS hook"). It changes the three hook keys and Auth's hourly SMS limit,
// which goes with them (auth-sms-cap.mjs: raised last, after Auth itself refused a direct call; lowered
// first, before the hook goes off; low after any failure). Every other Auth setting in production is made by
// hand or by Terraform.
//
//   node scripts/supabase/release-send-sms-hook.mjs [--dry-run]   after the web that writes allowances is live
//   node scripts/supabase/release-send-sms-hook.mjs --off         before an older web comes back
//
// Environment: SUPABASE_ACCESS_TOKEN (never printed) and SUPABASE_PROJECT_REF; to switch the hook on also
// SEND_SMS_HOOK_SECRET (never printed) and SMS_PROVIDER. --off needs neither, so a rollback can't fail
// because one of them is missing. Optional: SMS_HOOK_PROBE_PHONE (never printed), the number of a production
// account of our own. Auth is asked for a code for it, which the hook must refuse; without it Auth's hourly
// limit stays low. If the hook didn't work after all, that phone gets one real code.
//
// With ROLLBACK=true, --off must not hold a rollback up when no phone code is at stake. It asks Auth first: with
// phone sign-in off, or when Auth's settings can't be read, a failure is only reported (exit code 0). With
// phone sign-in on it fails as always. It writes phone_codes=on, off or unknown to GITHUB_OUTPUT.
//
// Switching on refuses, before changing anything: an adapter that delivers nothing (`disabled`, `test` or
// none: every real sign-in would fail), and any test OTP number in the project (each is a sign-in with a
// public code). Both directions refuse a staging project (hosted-auth-config.mjs does those).

import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { applyAuthSettings, sendSmsHookUri, SMS_RATE_LIMIT_BEHIND_HOOK } from "./auth-sms-cap.mjs";
import {
  diffLines,
  HOOK_SECRET_SHAPE,
  managementApi,
  parseTestOtp,
  scrubber,
  sendSmsHookPatch,
  STAGING_NAME,
} from "./hosted-auth-config.mjs";

export async function run({
  argv = [],
  env = {},
  fetchImpl = globalThis.fetch,
  stdout = console.log,
  stderr = console.error,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  writeOutput = (line) => env.GITHUB_OUTPUT && appendFileSync(env.GITHUB_OUTPUT, line),
} = {}) {
  const token = env.SUPABASE_ACCESS_TOKEN ?? "";
  const secret = env.SEND_SMS_HOOK_SECRET ?? "";
  const ref = env.SUPABASE_PROJECT_REF ?? "";
  const provider = env.SMS_PROVIDER ?? "";
  const probePhone = (env.SMS_HOOK_PROBE_PHONE ?? "").trim();
  const scrub = scrubber(token, secret, probePhone, probePhone.replace(/^\+/, ""));
  const log = (text) => stdout(scrub(text));
  const dryRun = argv.includes("--dry-run");
  const off = argv.includes("--off");
  const rollback = off && env.ROLLBACK === "true";
  let phoneCodes = "unknown";
  const refuse = (text, code = 2) => {
    stderr(scrub(`release-send-sms-hook: ${text}`));
    if (!rollback || phoneCodes === "on") return code;
    if (phoneCodes === "off") {
      log(
        "::warning title=Send SMS hook not checked::Phone sign-in is off, so the rollback goes on. Look at the " +
          "hook and Auth's hourly SMS limit when Supabase answers again.",
      );
      return 0;
    }
    writeOutput("phone_codes=unknown\n");
    log(
      "::error title=CHECK BY HAND: Send SMS hook::Auth's settings could not be read. The rollback goes on, " +
        "because the web comes first. If people sign in by phone, open the dashboard at once: Authentication, " +
        "Rate Limits, SMS messages per hour to 30, then Authentication, Hooks, Send SMS off. If phone sign-in " +
        "is off, nothing is needed.",
    );
    return 0;
  };
  if (argv.length > 1 || (argv.length === 1 && !dryRun && !off)) {
    return refuse("usage: [--dry-run | --off]");
  }
  if (!token) return refuse("SUPABASE_ACCESS_TOKEN is not set");
  if (!/^[a-z0-9]{20}$/.test(ref)) return refuse("SUPABASE_PROJECT_REF is missing or malformed");
  if (!off) {
    if (!HOOK_SECRET_SHAPE.test(secret)) {
      return refuse("SEND_SMS_HOOK_SECRET is missing or doesn't look like v1,whsec_<base64>");
    }
    if (!/^[a-z][a-z0-9_-]*$/.test(provider)) return refuse("SMS_PROVIDER is not set");
    if (provider === "test" || provider === "disabled") {
      return refuse(`refusing SMS_PROVIDER=${provider}: with the hook on, nobody could sign in`);
    }
    if (probePhone && (!/^\+923\d{9}$/.test(probePhone) || probePhone.startsWith("+9230000000"))) {
      return refuse("SMS_HOOK_PROBE_PHONE must be a real number of our own, like +923XXXXXXXXX");
    }
  }

  const request = managementApi({ token, fetchImpl, log, sleep });
  try {
    const project = await request("GET", `/v1/projects/${ref}`);
    if (typeof project?.name !== "string" || STAGING_NAME.test(project.name)) {
      return refuse(`refusing: project ${ref} has no name or is a staging project`);
    }
    const showPatch = (current, patch) => {
      for (const line of diffLines(current, patch)) log(line);
    };
    const shared = { request, ref, showPatch, fetchImpl, sleep, log };
    if (rollback) {
      const auth = await request("GET", `/v1/projects/${ref}/config/auth`);
      phoneCodes = auth.external_phone_enabled === false ? "off" : "on";
      writeOutput(`phone_codes=${phoneCodes}\n`);
    }
    if (off) {
      // If the limit can't be lowered the hook stays on: off with a high limit is the one state to avoid.
      const { changed } = await applyAuthSettings({
        ...shared,
        hook: "off",
        patchOf: (auth) =>
          auth.hook_send_sms_enabled === false ? {} : { hook_send_sms_enabled: false },
      });
      log(
        changed
          ? "Auth's hourly SMS limit is low and the Send SMS hook is off, verified. Auth sends codes through its own provider again."
          : "Send SMS hook is already off, and Auth's hourly SMS limit is low.",
      );
      return 0;
    }
    const current = await request("GET", `/v1/projects/${ref}/config/auth`);
    const testNumbers = Object.keys(parseTestOtp(current.sms_test_otp)).length;
    if (testNumbers > 0 || String(current.sms_test_otp ?? "").trim() !== "") {
      return refuse(
        `refusing: production Auth has ${testNumbers} test OTP number(s). Remove them in the dashboard ` +
          "(Authentication, Providers, Phone), then run the release again.",
      );
    }

    const wanted = { uri: sendSmsHookUri(ref), secret };
    if (dryRun) {
      showPatch(current, sendSmsHookPatch(current, wanted));
      log(
        probePhone
          ? `Then, once Auth refuses a direct call: rate_limit_sms_sent ${SMS_RATE_LIMIT_BEHIND_HOOK}.`
          : `SMS_HOOK_PROBE_PHONE is not set: rate_limit_sms_sent stays low, not ${SMS_RATE_LIMIT_BEHIND_HOOK}.`,
      );
      log("Dry run: nothing applied.");
      return 0;
    }
    const { changed, proven } = await applyAuthSettings({
      ...shared,
      hook: { secret },
      probePhone,
      patchOf: (auth) => sendSmsHookPatch(auth, wanted),
    });
    log(changed ? "Send SMS hook applied and verified." : "Send SMS hook already up to date.");
    if (!proven) {
      log(
        "::warning title=Auth's hourly SMS limit stays low::The hook is on but not proven through Auth " +
          "(SMS_HOOK_PROBE_PHONE is not set, or Auth's own rate limit answered), so direct calls can still use " +
          "up Auth's limit and block sign-ins. docs/runbooks/deploy.md, 'Hourly message limit'.",
      );
    }
    return 0;
  } catch (err) {
    return refuse(err.message, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await run({ argv: process.argv.slice(2), env: process.env });
}
