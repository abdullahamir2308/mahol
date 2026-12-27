#!/usr/bin/env node
// Applies Mahol's Auth settings to a HOSTED Supabase project through the Management API
// (GET, then PATCH only what differs, then GET again to verify). docs/runbooks/deploy.md, "Auth hooks".
//
//   node scripts/supabase/hosted-auth-config.mjs --env staging [--dry-run]
//
//   node scripts/supabase/hosted-auth-config.mjs --env staging --check-project
//     (only checks that the project is a staging project; used to guard the seed step)
//
// Environment: SUPABASE_ACCESS_TOKEN (never printed), SUPABASE_PROJECT_REF, STAGING_URL, and for the
// Send SMS hook (optional; without it the hook settings are left alone):
//   SEND_SMS_HOOK_SECRET   `v1,whsec_<base64>` (never printed): points Auth at the send-sms function
//   SEND_SMS_HOOK=off      switches the hook off instead, whatever the secret says
// Sign-in by e-mail and with Google (optional; without them those settings are left alone):
//   SEND_EMAIL_HOOK=on     with SEND_EMAIL_HOOK_SECRET (`v1,whsec_<base64>`, never printed): e-mail codes on,
//                          sent by the send-email function
//   SEND_EMAIL_HOOK=off    hook and e-mail sign-in off together: without the hook Supabase would send by itself
//   GOOGLE_CLIENT_ID       Google on, for this OAuth client
// STAGING_STAFF_OTP (6 digits, never printed): the code of the staff test numbers instead of the public one.
//
// Auth's hourly SMS limit follows the hook (auth-sms-cap.mjs): high only once the hook is on, the
// function has refused a signed call and Auth itself a direct one, 30 in every other case, also after a failure half way.
//
//   node scripts/supabase/hosted-auth-config.mjs --env staging --low-sms-limit
//     (only puts the low limit back; for when a later check of the hook fails. The next run raises it again)
//
// Staging only. It sets fixed test OTPs and, when no SMS provider is configured, inert placeholder
// Twilio credentials, so it refuses every --env except `staging` and any project whose name does
// not contain "staging" (an allow-list: a missing name is refused too). Production Auth is
// configured by hand (docs/runbooks/deploy.md). Plain Node, no deps.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  applyAuthSettings,
  lowerSmsLimit,
  sendSmsHookUri,
  SMS_RATE_LIMIT_BEHIND_HOOK,
  SMS_RATE_LIMIT_MAX,
} from "./auth-sms-cap.mjs";

export const API_BASE = "https://api.supabase.com";
export const BEFORE_USER_CREATED_URI = "pg-functions://postgres/private/hook_before_user_created";
/** Supabase's format: `v1,whsec_` and 24 to 64 bytes in base64. Same shape as deploy-staging.yml checks. */
export const HOOK_SECRET_SHAPE = /^v1,whsec_[A-Za-z0-9+/]{32,86}={0,2}$/;
/**
 * Supabase Auth's PER-IP limits, raised on purpose (W2.8 M4). Every OTP request now comes from our
 * server (POST /auth/otp on Vercel, a small pool of IPs), so Auth's own per-IP budget would throttle
 * all users together. The real controls are the app's limiter (Turnstile, otp_phone 5/h, otp_phone_day
 * 10/day, otp_ip 30/h per client IP; packages/core OTP_RATE_LIMITS) and the project-wide hourly limit
 * (app_settings.sms_sends_per_hour).
 *   rate_limit_otp     sign-ups + sign-ins (OTP sends) per 5 minutes per IP   (Supabase default 30)
 *   rate_limit_verify  OTP verifications per 5 minutes per IP (browser, CGNAT) (Supabase default 30)
 * A higher value set by hand is kept.
 */
export const AUTH_PER_IP_RATE_LIMITS = { rate_limit_otp: 1000, rate_limit_verify: 300 };
/**
 * Auth's hourly limit for e-mails behind the Send Email hook. As for SMS, Auth counts the calls that the hook
 * refuses too, so a low limit would let anyone block real codes; the limit that counts is ours.
 */
export const EMAIL_RATE_LIMIT_BEHIND_HOOK = 1_000_000;
/**
 * A code by e-mail. Auth counts no wrong tries per code, so its length and short life are what limit guessing.
 * Same in Terraform. Phone codes have settings of their own (sms_otp_length, sms_otp_exp) and keep 6 digits.
 */
export const EMAIL_CODE = { digits: 8, seconds: 600 };
/**
 * The test numbers whose seeded account is staff (supabase/seed.sql; the unit test compares). The other test codes
 * are public, and a public code for an admin makes everybody staging's admin.
 */
export const STAFF_TEST_PHONES = ["923000000003"];
/** Test OTPs expire; CI keeps pushing the date out, so they lapse if staging deploys stop. */
export const TEST_OTP_VALID_DAYS = 90;
export const TEST_OTP_REFRESH_DAYS = 30;
/** Same placeholders as supabase/config.jsonc locally: no real number can receive an SMS. */
export const PLACEHOLDER_TWILIO = {
  sms_provider: "twilio",
  sms_twilio_account_sid: `AC${"0".repeat(32)}`,
  sms_twilio_message_service_sid: `MG${"0".repeat(32)}`,
  sms_twilio_auth_token: "0".repeat(32),
};

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_CONFIG = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "supabase",
  "config.jsonc",
);
const SECRET_KEY = /token|secret|password|api_key|access_key|private_key/i;
/** Only projects whose name matches this are touched (allow-list, never a deny-list). */
export const STAGING_NAME = /staging/i;
/**
 * Identifying fields of every SMS provider. If ANY is set (whatever sms_provider says), a provider
 * counts as configured and placeholders are never written over it.
 */
export const PROVIDER_ID_FIELDS = [
  "sms_twilio_account_sid",
  "sms_twilio_message_service_sid",
  "sms_twilio_verify_account_sid",
  "sms_twilio_verify_message_service_sid",
  "sms_messagebird_access_key",
  "sms_messagebird_originator",
  "sms_textlocal_api_key",
  "sms_textlocal_sender",
  "sms_vonage_api_key",
  "sms_vonage_from",
];
/** Retries for HTTP 429/5xx and network errors (two retries, growing backoff). */
export const RETRY_DELAYS_MS = [1000, 3000];

const USAGE = `Usage: node scripts/supabase/hosted-auth-config.mjs --env staging [--dry-run | --check-project | --low-sms-limit]
Env: SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF, STAGING_URL (https, no trailing slash needed).`;

export class UsageError extends Error {}

export function parseArgs(argv) {
  const args = { env: undefined, dryRun: false, checkProject: false, lowSmsLimit: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--check-project") args.checkProject = true;
    else if (arg === "--low-sms-limit") args.lowSmsLimit = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg === "--env") args.env = argv[++i];
    else if (arg.startsWith("--env=")) args.env = arg.slice("--env=".length);
    else throw new UsageError(`unknown argument: ${arg}`);
  }
  return args;
}

/** JSON with // and /* comments and trailing commas (the supabase/config.jsonc dialect). */
export function parseJsonc(text) {
  let noComments = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      noComments += ch;
      if (ch === "\\") noComments += text[++i] ?? "";
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      noComments += ch;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      noComments += "\n";
    } else if (ch === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2);
      if (i === -1) throw new SyntaxError("unterminated block comment");
      i++;
    } else {
      noComments += ch;
    }
  }
  let out = "";
  inString = false;
  for (let i = 0; i < noComments.length; i++) {
    const ch = noComments[i];
    if (inString) {
      out += ch;
      if (ch === "\\") out += noComments[++i] ?? "";
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === ",") {
      const next = noComments.slice(i + 1).match(/^\s*(.)/s);
      if (!next || (next[1] !== "}" && next[1] !== "]")) out += ch;
    } else {
      out += ch;
    }
  }
  return JSON.parse(out);
}

/** The test numbers from supabase/config.jsonc (auth.sms.test_otp): one source of truth. */
export async function readTestOtp(configPath = DEFAULT_CONFIG) {
  const config = parseJsonc(await readFile(configPath, "utf8"));
  const otp = config?.auth?.sms?.test_otp;
  if (!otp || typeof otp !== "object" || Object.keys(otp).length === 0) {
    throw new Error(`no auth.sms.test_otp entries in ${configPath}`);
  }
  for (const [phone, code] of Object.entries(otp)) {
    if (!/^\d{8,15}$/.test(phone) || !/^\d{6}$/.test(String(code))) {
      throw new Error(`bad test_otp entry in ${configPath}: ${phone}`);
    }
  }
  return Object.fromEntries(Object.entries(otp).map(([p, c]) => [p, String(c)]));
}

/** Management API format: "923000000001=123456,923000000002=123456", sorted for stable diffs. */
export function formatTestOtp(map) {
  return Object.keys(map)
    .sort()
    .map((phone) => `${phone}=${map[phone]}`)
    .join(",");
}

export function parseTestOtp(value) {
  const map = {};
  for (const pair of String(value ?? "").split(",")) {
    const [phone, code] = pair.split(/[=:]/).map((s) => s.trim()); // API uses "=", GoTrue env ":"
    if (phone && code) map[phone.replace(/^\+/, "")] = code;
  }
  return map;
}

function splitList(value) {
  return String(value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function smsProviderConfigured(auth) {
  return PROVIDER_ID_FIELDS.some((field) => Boolean(auth[field]));
}

export function usesPlaceholderSms(auth) {
  return (
    auth.sms_provider === "twilio" &&
    auth.sms_twilio_account_sid === PLACEHOLDER_TWILIO.sms_twilio_account_sid
  );
}

/**
 * The hook keys that differ. The API may give the secret back as it is, hashed, or not at all; anything
 * we don't recognise is written again, which is harmless.
 */
function hookPatch(hook, current, { uri, secret }) {
  const patch = {};
  if (current[`${hook}_enabled`] !== true) patch[`${hook}_enabled`] = true;
  if (current[`${hook}_uri`] !== uri) patch[`${hook}_uri`] = uri;
  if (!isStoredSecret(current[`${hook}_secrets`], secret)) patch[`${hook}_secrets`] = secret;
  return patch;
}
export const isStoredSecret = (stored, secret) =>
  stored === secret || stored === createHash("sha256").update(secret).digest("hex");
export const sendSmsHookPatch = (current, wanted) => hookPatch("hook_send_sms", current, wanted);

export const sendEmailHookUri = (ref) => `https://${ref}.supabase.co/functions/v1/send-email`;
export const sendEmailHookActive = (auth, ref) =>
  auth?.hook_send_email_enabled === true && auth.hook_send_email_uri === sendEmailHookUri(ref);

/**
 * The smallest PATCH body that brings `current` (GET /config/auth) to the staging settings, all but the
 * hourly SMS limit (auth-sms-cap.mjs).
 * Empty object = already up to date. Never touches a real SMS provider. `sendSmsHook` is
 * `{ uri, secret }`, "off", or undefined to leave an HTTP Send SMS hook alone; `sendEmailHook` the same.
 */
export function desiredPatch(
  current,
  { siteUrl, testOtp, now, sendSmsHook, sendEmailHook, googleClientId },
) {
  const patch = {};
  const set = (key, value) => {
    if (current[key] !== value) patch[key] = value;
  };

  set("site_url", siteUrl);
  // Add the staging and local redirect URLs, keep any added by hand (preview URLs).
  const existing = splitList(current.uri_allow_list);
  const missing = [`${siteUrl}/**`, "http://localhost:3000/**"].filter(
    (url) => !existing.includes(url),
  );
  if (missing.length > 0) patch.uri_allow_list = [...existing, ...missing].join(",");

  set("external_phone_enabled", true);
  // Otherwise a phone and password sign-up would count as confirmed without any code.
  set("sms_autoconfirm", false);
  // Hosted Auth only enables phone sign-in with an SMS provider. Without one, use inert
  // placeholders (as config.jsonc does locally); a real provider configured later is left alone.
  if (!smsProviderConfigured(current)) {
    for (const [key, value] of Object.entries(PLACEHOLDER_TWILIO)) set(key, value);
  }

  // Supabase answers 400 when only one of these two is sent, so they always go together.
  const otpDiffers = formatTestOtp(parseTestOtp(current.sms_test_otp)) !== formatTestOtp(testOtp);
  const validUntil = Date.parse(current.sms_test_otp_valid_until ?? "");
  const expiresSoon =
    Number.isNaN(validUntil) || validUntil - now < TEST_OTP_REFRESH_DAYS * DAY_MS;
  if (otpDiffers || expiresSoon) {
    patch.sms_test_otp = formatTestOtp(testOtp);
    patch.sms_test_otp_valid_until = new Date(now + TEST_OTP_VALID_DAYS * DAY_MS).toISOString();
  }

  set("hook_before_user_created_enabled", true);
  set("hook_before_user_created_uri", BEFORE_USER_CREATED_URI);
  if (sendSmsHook && sendSmsHook !== "off") {
    Object.assign(patch, sendSmsHookPatch(current, sendSmsHook));
  } else if (
    current.hook_send_sms_enabled &&
    // A Postgres Send SMS hook cannot deliver SMS: every SMS would silently stop (runbook).
    (sendSmsHook === "off" || /^pg-functions:/.test(current.hook_send_sms_uri ?? ""))
  ) {
    patch.hook_send_sms_enabled = false;
  }

  if (sendEmailHook === "off") {
    set("external_email_enabled", false);
    set("hook_send_email_enabled", false);
  } else if (sendEmailHook) {
    Object.assign(patch, hookPatch("hook_send_email", current, sendEmailHook));
    set("external_email_enabled", true);
    set("mailer_autoconfirm", false);
    set("mailer_otp_length", EMAIL_CODE.digits);
    set("mailer_otp_exp", EMAIL_CODE.seconds);
    set("rate_limit_email_sent", EMAIL_RATE_LIMIT_BEHIND_HOOK);
  }
  if (googleClientId) {
    set("external_google_enabled", true);
    set("external_google_client_id", googleClientId);
    set("external_google_skip_nonce_check", false);
  }

  for (const [key, min] of Object.entries(AUTH_PER_IP_RATE_LIMITS)) {
    const value = current[key];
    if (typeof value !== "number" || value < min) patch[key] = min;
  }
  return patch;
}

function show(key, value) {
  if (SECRET_KEY.test(key)) return value ? "[redacted]" : "(empty)";
  // Numbers are shown so the diff is reviewable; the codes are not.
  if (key === "sms_test_otp") {
    const phones = Object.keys(parseTestOtp(value)).sort();
    return phones.length ? JSON.stringify(phones.map((p) => `${p}=******`).join(",")) : "(empty)";
  }
  return JSON.stringify(value ?? null);
}

/** One line per changed key; secret values are never shown. */
export function diffLines(current, patch) {
  return Object.keys(patch)
    .sort()
    .map((key) => `  ${key}: ${show(key, current[key])} -> ${show(key, patch[key])}`);
}

function normaliseSiteUrl(raw) {
  const value = String(raw ?? "")
    .trim()
    .replace(/\/+$/, "");
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new UsageError("STAGING_URL must be an absolute https URL");
  }
  if (url.protocol !== "https:") throw new UsageError("STAGING_URL must use https");
  return value;
}

/**
 * Replaces every given secret in a text (empty ones are ignored). Of a webhook secret
 * (`v1,whsec_<base64>`) the base64 part alone is the key, so it is replaced on its own too.
 */
export function scrubber(...secrets) {
  const parts = secrets.map((secret) => /whsec_([A-Za-z0-9+/]{8,})/.exec(secret ?? "")?.[1]);
  return (text) =>
    [...secrets, ...parts]
      .filter(Boolean)
      .reduce((out, secret) => out.split(secret).join("[redacted]"), String(text));
}

export function managementApi({
  token,
  fetchImpl,
  log,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  retryDelaysMs = RETRY_DELAYS_MS,
}) {
  // Every call here is safe to repeat (GETs, and a PATCH of absolute values), so 429, 5xx and
  // network errors are retried. Other 4xx fail at once.
  return async (method, path, body) => {
    for (let attempt = 0; ; attempt++) {
      let response;
      let networkError;
      try {
        response = await fetchImpl(`${API_BASE}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json",
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch (err) {
        networkError = err;
      }
      const retryable = networkError || response.status === 429 || response.status >= 500;
      if (retryable && attempt < retryDelaysMs.length) {
        const why = networkError ? networkError.message : `HTTP ${response.status}`;
        log(`${method} ${path}: ${why}, retrying in ${retryDelaysMs[attempt]} ms`);
        await sleep(retryDelaysMs[attempt]);
        continue;
      }
      if (networkError) throw new Error(`${method} ${path} failed: ${networkError.message}`);
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`${method} ${path} failed: HTTP ${response.status} ${text.slice(0, 500)}`);
      }
      return text ? JSON.parse(text) : {};
    }
  };
}

export async function run({
  argv = [],
  env = {},
  fetchImpl = globalThis.fetch,
  stdout = console.log,
  stderr = console.error,
  now = Date.now(),
  configPath = DEFAULT_CONFIG,
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  retryDelaysMs = RETRY_DELAYS_MS,
} = {}) {
  const token = env.SUPABASE_ACCESS_TOKEN ?? "";
  const hookSecret = env.SEND_SMS_HOOK_SECRET ?? "";
  const emailHookSecret = env.SEND_EMAIL_HOOK_SECRET ?? "";
  const staffOtp = env.STAGING_STAFF_OTP ?? "";
  // Belt and braces: whatever is printed, the token and the hook secrets never are.
  const scrub = scrubber(token, hookSecret, emailHookSecret, staffOtp);
  const log = (text) => stdout(scrub(text));
  const fail = (text) => stderr(scrub(`hosted-auth-config: ${text}`));

  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    fail(`${err.message}\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    log(USAGE);
    return 0;
  }
  if (args.env !== "staging") {
    fail(
      `${args.env ? `--env ${args.env} is not supported` : "--env staging is required"}. ` +
        "This script sets test OTP numbers and placeholder SMS credentials, which must never reach " +
        "production. Production Auth is configured by hand: docs/runbooks/deploy.md, 'Auth hooks'.",
    );
    return 2;
  }

  const ref = env.SUPABASE_PROJECT_REF ?? "";
  let siteUrl;
  let sendSmsHook;
  let sendEmailHook;
  const googleClientId = (env.GOOGLE_CLIENT_ID ?? "").trim();
  try {
    if (!token) throw new UsageError("SUPABASE_ACCESS_TOKEN is not set");
    if (!/^[a-z0-9]{20}$/.test(ref)) throw new UsageError("SUPABASE_PROJECT_REF is missing or malformed");
    if ([args.checkProject, args.dryRun, args.lowSmsLimit].filter(Boolean).length > 1) {
      throw new UsageError("--check-project, --dry-run and --low-sms-limit do not combine");
    }
    if (!args.checkProject && !args.lowSmsLimit) {
      siteUrl = normaliseSiteUrl(env.STAGING_URL);
      if (!["", "on", "off"].includes(env.SEND_SMS_HOOK ?? "")) {
        throw new UsageError("SEND_SMS_HOOK must be on, off or empty");
      }
      if (env.SEND_SMS_HOOK === "off") sendSmsHook = "off";
      else if (hookSecret) {
        if (!HOOK_SECRET_SHAPE.test(hookSecret)) {
          throw new UsageError("SEND_SMS_HOOK_SECRET must look like v1,whsec_<base64>");
        }
        sendSmsHook = { uri: sendSmsHookUri(ref), secret: hookSecret };
      }
      if (!["", "on", "off"].includes(env.SEND_EMAIL_HOOK ?? "")) {
        throw new UsageError("SEND_EMAIL_HOOK must be on, off or empty");
      }
      if (env.SEND_EMAIL_HOOK === "off") sendEmailHook = "off";
      else if (env.SEND_EMAIL_HOOK === "on") {
        if (!HOOK_SECRET_SHAPE.test(emailHookSecret)) {
          throw new UsageError("SEND_EMAIL_HOOK_SECRET must look like v1,whsec_<base64>");
        }
        sendEmailHook = { uri: sendEmailHookUri(ref), secret: emailHookSecret };
      }
      if (googleClientId && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(googleClientId)) {
        throw new UsageError("GOOGLE_CLIENT_ID must end in .apps.googleusercontent.com");
      }
      if (staffOtp && !/^\d{6}$/.test(staffOtp)) throw new UsageError("STAGING_STAFF_OTP must be 6 digits");
    }
  } catch (err) {
    fail(err.message);
    return 2;
  }

  const request = managementApi({ token, fetchImpl, log, sleep, retryDelaysMs });

  try {
    const project = await request("GET", `/v1/projects/${ref}`);
    const name = typeof project?.name === "string" ? project.name : "";
    if (!STAGING_NAME.test(name)) {
      fail(
        `refusing: project ${ref} is named ${name ? `"${name}"` : "(no name)"}; ` +
          `only a project whose name contains "staging" is allowed. Test OTPs are staging only.`,
      );
      return 2;
    }
    log(`Project ${ref} (${name})${args.dryRun ? ", dry run" : ""}`);
    if (args.checkProject) {
      log("Project check passed: this is a staging project.");
      return 0;
    }

    if (args.lowSmsLimit) {
      const { rate_limit_sms_sent: limit } = await lowerSmsLimit({ request, ref, log });
      log(`Auth's hourly SMS limit is ${limit}.`);
      return 0;
    }

    const testOtp = await readTestOtp(configPath);
    const publicCodes = Object.values(testOtp);
    if (staffOtp && publicCodes.includes(staffOtp)) {
      fail("STAGING_STAFF_OTP is the public test code. Choose another one.");
      return 2;
    }
    for (const phone of STAFF_TEST_PHONES) if (staffOtp && phone in testOtp) testOtp[phone] = staffOtp;
    if (!staffOtp) {
      log(
        "::warning title=Anyone can be staging's admin::secret STAGING_STAFF_OTP is not set, so the admin test number " +
          'keeps the public code. How to set it: docs/runbooks/deploy.md, "Staging demo data".',
      );
    }
    const patchOf = (current) => desiredPatch(current, { siteUrl, testOtp, now, sendSmsHook, sendEmailHook, googleClientId });
    const showPatch = (current, patch) => {
      log(`Auth config changes (${Object.keys(patch).length}):`);
      for (const line of diffLines(current, patch)) log(line);
    };
    const notePlaceholder = (auth) => {
      if (!usesPlaceholderSms(auth)) return;
      log(
        "Note: SMS provider is the inert Twilio placeholder. Only the test OTP numbers can sign in; " +
          "real numbers cannot receive an SMS on this project.",
      );
    };
    if (!sendSmsHook) log("Send SMS hook: SEND_SMS_HOOK_SECRET is not set, left as it is.");
    if (!sendEmailHook) log("Send Email hook: SEND_EMAIL_HOOK is not set, left as it is.");

    if (args.dryRun) {
      const current = await request("GET", `/v1/projects/${ref}/config/auth`);
      const patch = patchOf(current);
      showPatch(current, patch);
      const limit =
        typeof sendSmsHook === "object"
          ? `${SMS_RATE_LIMIT_BEHIND_HOOK} once the hook is on, and the function and Auth refuse a test call`
          : `at most ${SMS_RATE_LIMIT_MAX}, before anything else`;
      log(`Auth's hourly SMS limit: now ${current.rate_limit_sms_sent ?? "(unset)"}, wanted ${limit}.`);
      notePlaceholder({ ...current, ...patch });
      log("Dry run: nothing applied.");
      return 0;
    }

    const { auth, changed } = await applyAuthSettings({
      request,
      ref,
      hook: sendSmsHook,
      callAuth: true,
      patchOf,
      showPatch,
      fetchImpl,
      sleep,
      log,
    });
    notePlaceholder(auth);
    log(changed ? "Applied and verified." : "Auth config already up to date. Nothing to change.");
    return 0;
  } catch (err) {
    fail(err.message);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await run({ argv: process.argv.slice(2), env: process.env });
}
