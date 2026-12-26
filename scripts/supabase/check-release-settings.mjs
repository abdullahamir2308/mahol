#!/usr/bin/env node
// First step of a release (release.yml): lists by NAME every setting that is missing, forbidden in production
// or equal to staging's. Read-only, prints no value. docs/runbooks/deploy.md, "Settings for a release".
//
//   node scripts/supabase/check-release-settings.mjs --fingerprints   in a job with the environment `staging`
//   node scripts/supabase/check-release-settings.mjs --production     in the job that deploys
//
// GitHub never lets one job see the secrets of two environments. So the first call turns staging's values into
// fingerprints for the second one, through a job output. The repository is public and so are its logs, so a
// fingerprint must not help to guess a value: it is salted anew in every run, slow to compute (scrypt) and
// cut to 40 bits.
//
// Environment: VARS_JSON (`toJSON(vars)`), the secrets under their own names, for --production also
// STAGING_FINGERPRINTS and SMOKE_BYPASS_SECRET_SET ("true" when that secret exists).
// Exit codes: 0 pass, 1 something is wrong, 2 can't be checked.

import { randomBytes, scryptSync } from "node:crypto";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { HOOK_SECRET_SHAPE, scrubber } from "./hosted-auth-config.mjs";

const RUNBOOK = 'docs/runbooks/deploy.md, "Settings for a release"';

/** GitHub environment `production`. Optional ones (Sentry, PRODUCTION_DOMAIN, VAPID_SUBJECT) are not listed. */
export const REQUIRED_VARS = [
  "SUPABASE_PROJECT_REF",
  "SUPABASE_PLAN",
  "VERCEL_ORG_ID",
  "VERCEL_PROJECT_ID",
  "PRODUCTION_URL",
  "SEND_EMAIL_HOOK",
  "EMAIL_PROVIDER",
  "EMAIL_FROM",
];
export const REQUIRED_SECRETS = [
  "SUPABASE_ACCESS_TOKEN",
  "SUPABASE_DB_PASSWORD",
  "SUPABASE_SECRET_KEY",
  "VERCEL_TOKEN",
  "PURGE_SECRET",
  "RATE_LIMIT_PEPPER",
  "NOTIFY_SECRET",
  "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
  "SEND_EMAIL_HOOK_SECRET",
  "RESEND_API_KEY",
];
/** Vercel project `mahol`, target Production. Set by Terraform. */
export const REQUIRED_IN_VERCEL = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_SITE_URL",
  "APP_ENV",
  "NEXT_PUBLIC_APP_ENV",
  "NEXT_PUBLIC_GOOGLE_CLIENT_ID",
  "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
  "TURNSTILE_SECRET_KEY",
  "LOG_HASH_SALT",
];
export const FORBIDDEN = ["SMOKE_BYPASS_SECRET", "FLAG_OVERRIDES", "ENABLE_DEBUG_ROUTES"];
/**
 * Must differ from staging: production's name -> staging's. The access tokens and VERCEL_ORG_ID belong to the
 * account, so they may be the same.
 */
export const NEVER_STAGINGS = {
  SUPABASE_PROJECT_REF: "SUPABASE_PROJECT_REF",
  VERCEL_PROJECT_ID: "VERCEL_PROJECT_ID",
  PRODUCTION_URL: "STAGING_URL",
  SUPABASE_DB_PASSWORD: "SUPABASE_DB_PASSWORD",
  SUPABASE_SECRET_KEY: "SUPABASE_SECRET_KEY",
  PURGE_SECRET: "PURGE_SECRET",
  RATE_LIMIT_PEPPER: "RATE_LIMIT_PEPPER",
  NOTIFY_SECRET: "NOTIFY_SECRET",
  VAPID_PUBLIC_KEY: "VAPID_PUBLIC_KEY",
  VAPID_PRIVATE_KEY: "VAPID_PRIVATE_KEY",
  SEND_EMAIL_HOOK_SECRET: "SEND_EMAIL_HOOK_SECRET",
  RESEND_API_KEY: "RESEND_API_KEY",
};
/** Without these staging can't be compared at all: an empty list would look like "nothing is equal". */
const ALWAYS_ON_STAGING = ["SUPABASE_PROJECT_REF", "SUPABASE_DB_PASSWORD", "SUPABASE_SECRET_KEY"];

const clean = (value) => String(value ?? "").trim().replace(/\/+$/, "");
const fingerprint = (value, salt) => scryptSync(clean(value), salt, 5).toString("hex");

export function stagingFingerprints(settings, salt = randomBytes(16).toString("hex")) {
  const prints = {};
  for (const name of new Set(Object.values(NEVER_STAGINGS))) {
    if (clean(settings[name])) prints[name] = fingerprint(settings[name], salt);
  }
  return { salt, prints };
}

/** Problems in the GitHub environment, names only. */
export function githubProblems(vars, secrets, staging, smokeSecretSet) {
  const problems = [];
  const missing = [
    ...REQUIRED_VARS.filter((name) => !clean(vars[name])).map((name) => `variable ${name}`),
    ...REQUIRED_SECRETS.filter((name) => !clean(secrets[name])).map((name) => `secret ${name}`),
  ];
  for (const name of missing) problems.push(`missing: ${name}`);
  for (const name of FORBIDDEN) {
    if (name in vars || name in secrets || (name === "SMOKE_BYPASS_SECRET" && smokeSecretSet)) {
      problems.push(`forbidden in production: ${name}`);
    }
  }

  const all = { ...vars, ...secrets };
  if (clean(vars.SEND_EMAIL_HOOK) && vars.SEND_EMAIL_HOOK !== "on") {
    problems.push("SEND_EMAIL_HOOK must be exactly `on`: without the hook Supabase sends e-mail past our limits");
  }
  if (["disabled", "test"].includes(clean(vars.EMAIL_PROVIDER))) {
    problems.push("EMAIL_PROVIDER must be a real adapter, such as resend");
  }
  if (clean(vars.SUPABASE_PLAN) && !["free", "pro"].includes(vars.SUPABASE_PLAN)) {
    problems.push("SUPABASE_PLAN must be free or pro");
  }
  if (clean(vars.PRODUCTION_URL) && !/^https:\/\/[^/\s]+$/.test(vars.PRODUCTION_URL)) {
    problems.push("PRODUCTION_URL must be https://<host> without a path or a slash at the end");
  }
  if (clean(secrets.SEND_EMAIL_HOOK_SECRET) && !HOOK_SECRET_SHAPE.test(secrets.SEND_EMAIL_HOOK_SECRET)) {
    problems.push("SEND_EMAIL_HOOK_SECRET must look like v1,whsec_<base64>");
  }

  for (const [name, stagingName] of Object.entries(NEVER_STAGINGS)) {
    const print = staging.prints[stagingName];
    if (print && clean(all[name]) && fingerprint(all[name], staging.salt) === print) {
      problems.push(`the same as staging's ${stagingName}: ${name}. Production needs its own`);
    }
  }
  return problems;
}

/** Problems in the Vercel project. Only the values of four public variables are read, and none is printed. */
export async function vercelProblems({ vars, token, bypassSet, fetchImpl }) {
  const id = encodeURIComponent(vars.VERCEL_PROJECT_ID);
  const get = async (path) => {
    const response = await fetchImpl(
      `https://api.vercel.com${path}?teamId=${encodeURIComponent(vars.VERCEL_ORG_ID)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!response.ok) throw new Error(`Vercel answered HTTP ${response.status} to ${path}`);
    return response.json();
  };
  const problems = [];
  const project = await get(`/v9/projects/${id}`);
  if (typeof project.name !== "string" || /staging/i.test(project.name)) {
    problems.push("VERCEL_PROJECT_ID has no name or is a staging project");
  }
  if (project.ssoProtection && !bypassSet) {
    problems.push(
      "missing: secret VERCEL_AUTOMATION_BYPASS_SECRET. The project's deployments are protected, so the smoke tests can't open them",
    );
  }

  const { envs } = await get(`/v10/projects/${id}/env`);
  if (!Array.isArray(envs)) throw new Error("Vercel gave no list of variables");
  const inProduction = envs.filter((env) => [env.target].flat().includes("production"));
  const named = (name) => inProduction.find((env) => env.key === name);
  for (const name of REQUIRED_IN_VERCEL) if (!named(name)) problems.push(`missing in Vercel: ${name}`);
  for (const name of FORBIDDEN) if (named(name)) problems.push(`forbidden in Vercel: ${name}`);

  const expected = {
    NEXT_PUBLIC_SUPABASE_URL: `https://${vars.SUPABASE_PROJECT_REF}.supabase.co`,
    NEXT_PUBLIC_SITE_URL: vars.PRODUCTION_URL,
    APP_ENV: "production",
    NEXT_PUBLIC_APP_ENV: "production",
  };
  for (const [name, value] of Object.entries(expected)) {
    const env = named(name);
    if (!env) continue;
    if (env.type === "sensitive") {
      problems.push(`can't be read back: ${name} in Vercel. It is public, so store it as a plain variable`);
      continue;
    }
    const stored = await get(`/v1/projects/${id}/env/${encodeURIComponent(env.id)}`);
    if (clean(stored.value) !== clean(value)) problems.push(`not production's value in Vercel: ${name}`);
  }
  return problems;
}

function parseStaging(text) {
  try {
    const { salt, prints } = JSON.parse(text);
    if (salt && ALWAYS_ON_STAGING.every((name) => prints[name])) return { salt, prints };
  } catch {
    // Reported by the caller.
  }
  return undefined;
}

export async function run({
  argv = [],
  env = {},
  fetchImpl = globalThis.fetch,
  stdout = console.log,
  stderr = console.error,
  writeOutput = (line) => appendFileSync(env.GITHUB_OUTPUT, line),
} = {}) {
  const secretNames = [...REQUIRED_SECRETS, "VERCEL_AUTOMATION_BYPASS_SECRET"];
  const secrets = Object.fromEntries(secretNames.map((name) => [name, env[name] ?? ""]));
  const scrub = scrubber(...Object.values(secrets));
  const stop = (text) => {
    stderr(scrub(`::error title=Release settings not checked::${text}`));
    return 2;
  };

  let vars;
  try {
    vars = JSON.parse(env.VARS_JSON);
  } catch {
    return stop("VARS_JSON is missing or not JSON");
  }

  if (argv.length === 1 && argv[0] === "--fingerprints") {
    const staging = stagingFingerprints({ ...vars, ...secrets });
    if (!parseStaging(JSON.stringify(staging))) {
      return stop(`the environment staging lacks one of ${ALWAYS_ON_STAGING.join(", ")}`);
    }
    writeOutput(`fingerprints=${JSON.stringify(staging)}\n`);
    stdout(`Staging: ${Object.keys(staging.prints).length} settings ready to be compared.`);
    return 0;
  }
  if (argv.length !== 1 || argv[0] !== "--production") return stop("usage: --fingerprints | --production");

  const staging = parseStaging(env.STAGING_FINGERPRINTS);
  if (!staging) return stop("staging's fingerprints are missing, so nothing could be compared");

  const problems = githubProblems(vars, secrets, staging, env.SMOKE_BYPASS_SECRET_SET === "true");
  let vercelUnread = "";
  if (secrets.VERCEL_TOKEN && vars.VERCEL_PROJECT_ID && vars.VERCEL_ORG_ID) {
    try {
      const bypassSet = Boolean(secrets.VERCEL_AUTOMATION_BYPASS_SECRET);
      problems.push(...(await vercelProblems({ vars, token: secrets.VERCEL_TOKEN, bypassSet, fetchImpl })));
    } catch (err) {
      vercelUnread = err.message;
    }
  }
  for (const problem of problems) stdout(scrub(`::error title=Release settings::${problem}`));
  if (vercelUnread) return stop(`${vercelUnread}. Run the release again`);
  if (problems.length > 0) {
    stdout(`${problems.length} setting(s) to fix, nothing has changed. ${RUNBOOK}`);
    return 1;
  }
  stdout("PASS: every setting is there, none is staging's, none is forbidden.");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await run({ argv: process.argv.slice(2), env: process.env });
}
