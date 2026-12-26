#!/usr/bin/env node
// First step of a release (release.yml): lists by NAME every setting that is missing, forbidden in production
// or equal to staging's. Read-only, prints no value. docs/runbooks/deploy.md, "Settings for a release".
//
//   node scripts/supabase/check-release-settings.mjs --fingerprints   in a job with the environment `staging`
//   node scripts/supabase/check-release-settings.mjs --production     in the job that deploys
//
// GitHub never lets one job see the secrets of two environments. So the first call turns staging's values into
// fingerprints for the second one, through a job output. The repository is public and so are its logs, so a
// fingerprint must not give a value away. It is salted anew in every run, slow to compute (scrypt) and cut to
// 40 bits, but the salt is public too, so anyone can try guesses. That is why only long random keys and public
// values are compared, never something a person may have chosen, such as the database password.
//
// Environment: the variables and secrets under their own names, for --production also STAGING_FINGERPRINTS
// and <NAME>_SET ("true" when it exists) for each forbidden name.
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
/** The adapters of send-email that really send (supabase/functions/send-email/provider.ts). */
const EMAIL_SENDERS = ["resend", "brevo"];
export const FORBIDDEN = ["SMOKE_BYPASS_SECRET", "FLAG_OVERRIDES", "ENABLE_DEBUG_ROUTES"];
/** Public values that only the Vercel project holds in production: its name there -> staging's in GitHub. */
export const VERCEL_VS_STAGING = {
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: "GOOGLE_CLIENT_ID",
};
/** Cloudflare's published test keys (1x000...AA, 2x000...AB, 3x000...FF): they let everybody in, or nobody. */
const TURNSTILE_TEST_KEY = /^[123]x0{8}/;
/** Made by hand with openssl. Compared only if they look like it, see the note about guesses above. */
const TYPED_KEYS = ["RATE_LIMIT_PEPPER", "PURGE_SECRET", "NOTIFY_SECRET"];
const LOOKS_RANDOM = /^(?=.*\d)[A-Za-z0-9+/]{32,}={0,2}$/;
/**
 * Must differ from staging: production's name -> staging's. The access tokens and VERCEL_ORG_ID belong to the
 * account, so they may be the same.
 */
export const NEVER_STAGINGS = {
  SUPABASE_PROJECT_REF: "SUPABASE_PROJECT_REF",
  VERCEL_PROJECT_ID: "VERCEL_PROJECT_ID",
  PRODUCTION_URL: "STAGING_URL",
  SUPABASE_SECRET_KEY: "SUPABASE_SECRET_KEY",
  PURGE_SECRET: "PURGE_SECRET",
  RATE_LIMIT_PEPPER: "RATE_LIMIT_PEPPER",
  NOTIFY_SECRET: "NOTIFY_SECRET",
  VAPID_PUBLIC_KEY: "VAPID_PUBLIC_KEY",
  VAPID_PRIVATE_KEY: "VAPID_PRIVATE_KEY",
  SEND_EMAIL_HOOK_SECRET: "SEND_EMAIL_HOOK_SECRET",
  RESEND_API_KEY: "RESEND_API_KEY",
  BREVO_API_KEY: "BREVO_API_KEY",
};
/** Without these staging can't be compared at all: an empty list would look like "nothing is equal". */
const ALWAYS_ON_STAGING = ["SUPABASE_PROJECT_REF", "SUPABASE_SECRET_KEY"];

const clean = (value) => String(value ?? "").trim().replace(/\/+$/, "");
const fingerprint = (value, salt) => scryptSync(clean(value), salt, 5).toString("hex");

export function stagingFingerprints(settings, salt = randomBytes(16).toString("hex")) {
  const prints = {};
  const skipped = [];
  for (const name of [...Object.values(NEVER_STAGINGS), ...Object.values(VERCEL_VS_STAGING)]) {
    if (!clean(settings[name])) continue;
    if (TYPED_KEYS.includes(name) && !LOOKS_RANDOM.test(settings[name])) skipped.push(name);
    else prints[name] = fingerprint(settings[name], salt);
  }
  return { salt, prints, skipped };
}

/** Problems in the GitHub environment, names only. */
export function githubProblems(vars, secrets, staging, exists) {
  const problems = [];
  const missing = [
    ...REQUIRED_VARS.filter((name) => !clean(vars[name])).map((name) => `variable ${name}`),
    ...REQUIRED_SECRETS.filter((name) => !clean(secrets[name])).map((name) => `secret ${name}`),
  ];
  // The fallback sender's key: the workflow passes it only when that sender is chosen.
  if (vars.EMAIL_PROVIDER === "brevo" && !clean(secrets.BREVO_API_KEY)) missing.push("secret BREVO_API_KEY");
  for (const name of missing) problems.push(`missing: ${name}`);
  for (const name of FORBIDDEN) {
    if (exists(name)) problems.push(`forbidden in production: ${name}`);
  }

  const all = { ...vars, ...secrets };
  if (clean(vars.SEND_EMAIL_HOOK) && vars.SEND_EMAIL_HOOK !== "on") {
    problems.push("SEND_EMAIL_HOOK must be exactly `on`: without the hook Supabase sends e-mail past our limits");
  }
  // Exactly: with a misspelt name the function would refuse every code, found only after the migrations.
  if (clean(vars.EMAIL_PROVIDER) && !EMAIL_SENDERS.includes(vars.EMAIL_PROVIDER)) {
    problems.push(`EMAIL_PROVIDER must be exactly ${EMAIL_SENDERS.join(" or ")}`);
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

/** Problems in the Vercel project. Only the values of six public variables are read, and none is printed. */
export async function vercelProblems({ vars, token, bypassSet, staging, fetchImpl, warn }) {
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
  for (const name of [...Object.keys(expected), ...Object.keys(VERCEL_VS_STAGING)]) {
    const env = named(name);
    if (!env) continue;
    if (env.type === "sensitive") {
      problems.push(`can't be read back: ${name} in Vercel. It is public, so store it as a plain variable`);
      continue;
    }
    const stored = await get(`/v1/projects/${id}/env/${encodeURIComponent(env.id)}`);
    const value = clean(stored.value);
    if (name in expected) {
      if (value !== clean(expected[name])) problems.push(`not production's value in Vercel: ${name}`);
      continue;
    }
    if (!value) problems.push(`empty in Vercel: ${name}`);
    if (name === "NEXT_PUBLIC_TURNSTILE_SITE_KEY" && TURNSTILE_TEST_KEY.test(value)) {
      problems.push(`one of Cloudflare's public test keys in Vercel: ${name}`);
    }
    const print = staging.prints[VERCEL_VS_STAGING[name]];
    if (!print || !value || fingerprint(value, staging.salt) !== print) continue;
    if (name === "NEXT_PUBLIC_GOOGLE_CLIENT_ID") {
      // Google allows one client for several addresses, so this can be meant.
      warn(
        `${name} is staging's client. It works when that client lists both addresses, but then a sign-in ` +
          "proof made on staging is good for production too. Better: a client of its own",
      );
    } else {
      problems.push(`the same as staging's in Vercel: ${name}. Production needs its own`);
    }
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
  const secretNames = [...REQUIRED_SECRETS, "BREVO_API_KEY", "VERCEL_AUTOMATION_BYPASS_SECRET"];
  const secrets = Object.fromEntries(secretNames.map((name) => [name, env[name] ?? ""]));
  const scrub = scrubber(...Object.values(secrets));
  const stop = (text) => {
    stderr(scrub(`::error title=Release settings not checked::${text}`));
    return 2;
  };

  const varNames = [...REQUIRED_VARS, "STAGING_URL", ...Object.values(VERCEL_VS_STAGING)];
  const vars = Object.fromEntries(varNames.map((name) => [name, env[name] ?? ""]));

  if (argv.length === 1 && argv[0] === "--fingerprints") {
    const { skipped, ...staging } = stagingFingerprints({ ...vars, ...secrets });
    if (skipped.length > 0) {
      stdout(
        `::notice title=Not compared with staging::${skipped.join(", ")}: staging's value doesn't look like a ` +
          "random key of 32 characters or more, so its fingerprint could help to guess it.",
      );
    }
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

  const problems = githubProblems(vars, secrets, staging, (name) => env[`${name}_SET`] === "true");
  let vercelUnread = "";
  if (secrets.VERCEL_TOKEN && vars.VERCEL_PROJECT_ID && vars.VERCEL_ORG_ID) {
    try {
      const bypassSet = Boolean(secrets.VERCEL_AUTOMATION_BYPASS_SECRET);
      const token = secrets.VERCEL_TOKEN;
      const warn = (text) => stdout(`::warning title=Release settings::${text}`);
      problems.push(...(await vercelProblems({ vars, token, bypassSet, staging, fetchImpl, warn })));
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
  stdout("PASS: every setting is there, none that was compared is staging's, none is forbidden.");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await run({ argv: process.argv.slice(2), env: process.env });
}
