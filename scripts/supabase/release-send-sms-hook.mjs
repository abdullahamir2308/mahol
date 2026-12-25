#!/usr/bin/env node
// Points PRODUCTION Auth at the send-sms Edge Function, or switches that hook off. Run by release.yml
// only (docs/runbooks/deploy.md, "Send SMS hook"). It changes the three hook keys and nothing else; every
// other Auth setting in production is made by hand or by Terraform.
//
//   node scripts/supabase/release-send-sms-hook.mjs [--dry-run]   after the web that writes allowances is live
//   node scripts/supabase/release-send-sms-hook.mjs --off         before an older web comes back
//
// Environment: SUPABASE_ACCESS_TOKEN (never printed) and SUPABASE_PROJECT_REF; to switch the hook on also
// SEND_SMS_HOOK_SECRET (never printed) and SMS_PROVIDER. --off needs neither, so a rollback can't fail
// because one of them is missing.
//
// Switching on refuses, before changing anything: an adapter that delivers nothing (`disabled`, `test` or
// none: every real sign-in would fail), and any test OTP number in the project (each is a sign-in with a
// public code). Both directions refuse a staging project (hosted-auth-config.mjs does those).

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  diffLines,
  HOOK_SECRET_SHAPE,
  managementApi,
  parseTestOtp,
  scrubber,
  sendSmsHookPatch,
  sendSmsHookUri,
  STAGING_NAME,
} from "./hosted-auth-config.mjs";

export async function run({
  argv = [],
  env = {},
  fetchImpl = globalThis.fetch,
  stdout = console.log,
  stderr = console.error,
  sleep,
} = {}) {
  const token = env.SUPABASE_ACCESS_TOKEN ?? "";
  const secret = env.SEND_SMS_HOOK_SECRET ?? "";
  const ref = env.SUPABASE_PROJECT_REF ?? "";
  const provider = env.SMS_PROVIDER ?? "";
  const scrub = scrubber(token, secret);
  const log = (text) => stdout(scrub(text));
  const refuse = (text, code = 2) => {
    stderr(scrub(`release-send-sms-hook: ${text}`));
    return code;
  };

  const dryRun = argv.includes("--dry-run");
  const off = argv.includes("--off");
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
  }

  const request = managementApi({ token, fetchImpl, log, ...(sleep ? { sleep } : {}) });
  try {
    const project = await request("GET", `/v1/projects/${ref}`);
    if (typeof project?.name !== "string" || STAGING_NAME.test(project.name)) {
      return refuse(`refusing: project ${ref} has no name or is a staging project`);
    }
    const current = await request("GET", `/v1/projects/${ref}/config/auth`);
    if (off) {
      if (current.hook_send_sms_enabled === false) {
        log("Send SMS hook is already off.");
        return 0;
      }
      await request("PATCH", `/v1/projects/${ref}/config/auth`, { hook_send_sms_enabled: false });
      const now = await request("GET", `/v1/projects/${ref}/config/auth`);
      if (now.hook_send_sms_enabled !== false) return refuse("the hook is still on", 1);
      log("Send SMS hook switched off and verified. Auth sends codes through its own provider again.");
      return 0;
    }
    const testNumbers = Object.keys(parseTestOtp(current.sms_test_otp)).length;
    if (testNumbers > 0 || String(current.sms_test_otp ?? "").trim() !== "") {
      return refuse(
        `refusing: production Auth has ${testNumbers} test OTP number(s). Remove them in the dashboard ` +
          "(Authentication, Providers, Phone), then run the release again.",
      );
    }

    const wanted = { uri: sendSmsHookUri(ref), secret };
    const patch = sendSmsHookPatch(current, wanted);
    for (const line of diffLines(current, patch)) log(line);
    if (dryRun) {
      log("Dry run: nothing applied.");
      return 0;
    }
    if (Object.keys(patch).length === 0) {
      log("Send SMS hook already up to date.");
      return 0;
    }
    await request("PATCH", `/v1/projects/${ref}/config/auth`, patch);
    const after = await request("GET", `/v1/projects/${ref}/config/auth`);
    const left = Object.keys(sendSmsHookPatch(after, wanted)).filter(
      (key) => key !== "hook_send_sms_secrets",
    );
    if (left.length > 0) return refuse(`these keys did not take effect: ${left.join(", ")}`, 1);
    log("Send SMS hook applied and verified.");
    return 0;
  } catch (err) {
    return refuse(err.message, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await run({ argv: process.argv.slice(2), env: process.env });
}
