#!/usr/bin/env node
// Read-only look at PRODUCTION's Supabase project before a release changes anything (release.yml): it is not
// paused, it holds no demo data, and there is a backup to go back to. docs/runbooks/deploy.md, "Backup before
// a release".
//
//   node scripts/supabase/check-production-project.mjs
//
// The free plan has no backups, so there a release needs a run of our own backup.yml that started in the last
// 24 hours and succeeded. That workflow must therefore FAIL, not skip, when it stored nothing. Without any
// account and without an earlier release tag there is nothing to lose: the very first release. On a paid plan Supabase makes
// the backups and the latest is only written down.
//
// Environment: SUPABASE_ACCESS_TOKEN, SUPABASE_PROJECT_REF, SUPABASE_PLAN (free or pro), TAG, GH_TOKEN (needs
// `actions: read`), GITHUB_REPOSITORY, on free BACKUP_PROJECT_REF; optional GITHUB_STEP_SUMMARY. Prints no secret.
// Exit codes: 0 pass, 1 the release must not go on, 2 can't be checked.

import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { backupEnvironmentProblem } from "../backup/environment.mjs";
import { managementApi, scrubber, STAGING_NAME } from "./hosted-auth-config.mjs";

export const BACKUP_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Auth's own table, so it is there before our first migration. The second column is the seed's first user. */
export const STATE_QUERY =
  "select count(*)::int as accounts, " +
  "coalesce(bool_or(id = '00000000-0000-4000-8000-000000000001'), false) as seeded from auth.users";

/** Why a project in this state can't take a release; undefined when it can. */
export function statusProblem(status) {
  if (status === "ACTIVE_HEALTHY") return undefined;
  if (status === "INACTIVE" || status === "PAUSING") {
    return (
      "The production project is paused (a free project sleeps after a week with little activity). Open it in " +
      "the Supabase dashboard, press Restore project, wait until it is healthy and run the release again."
    );
  }
  return `The production project is not healthy (${status ?? "no status"}). Look at the Supabase dashboard and run the release again later.`;
}

/** Start of our last good backup run in milliseconds, undefined when there is none. */
async function ownBackup({ repository, token, fetchImpl }) {
  const response = await fetchImpl(
    `https://api.github.com/repos/${repository}/actions/workflows/backup.yml/runs?branch=main&status=success&per_page=1`,
    { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } },
  );
  if (response.status === 404) return undefined; // no such workflow yet
  if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status} to the question about backup.yml`);
  const started = Date.parse((await response.json()).workflow_runs?.[0]?.run_started_at ?? "");
  return Number.isNaN(started) ? undefined : started;
}

/** Release tags other than this release's own, which a failed first try leaves behind. */
async function earlierTags({ repository, token, tag, fetchImpl }) {
  const response = await fetchImpl(
    `https://api.github.com/repos/${repository}/git/matching-refs/tags/v`,
    { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } },
  );
  if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status} to the question about release tags`);
  return (await response.json())
    .map(({ ref }) => ref.replace("refs/tags/", ""))
    .filter((name) => /^v\d+\./.test(name) && name !== tag);
}

/** Supabase's latest finished backup in milliseconds, undefined when there is none. */
export function latestSupabaseBackup({ backups = [], physical_backup_data: physical } = {}) {
  const times = backups
    .filter((backup) => backup.status === "COMPLETED")
    .map((backup) => Date.parse(backup.inserted_at));
  if (physical?.latest_physical_backup_date_unix) times.push(physical.latest_physical_backup_date_unix * 1000);
  const known = times.filter((time) => !Number.isNaN(time));
  return known.length > 0 ? Math.max(...known) : undefined;
}

export async function run({
  env = {},
  fetchImpl = globalThis.fetch,
  stdout = console.log,
  stderr = console.error,
  now = Date.now(),
  sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
  writeSummary = (text) => env.GITHUB_STEP_SUMMARY && appendFileSync(env.GITHUB_STEP_SUMMARY, text),
} = {}) {
  const token = env.SUPABASE_ACCESS_TOKEN ?? "";
  const ref = env.SUPABASE_PROJECT_REF ?? "";
  const plan = env.SUPABASE_PLAN ?? "";
  const scrub = scrubber(token, env.GH_TOKEN);
  const log = (text) => stdout(scrub(text));
  const refuse = (text) => {
    log(`::error title=Production is not ready for a release::${text}`);
    return 1;
  };
  const stop = (text) => {
    stderr(scrub(`check-production-project: ${text}`));
    return 2;
  };
  if (!token) return stop("SUPABASE_ACCESS_TOKEN is not set");
  if (!/^[a-z0-9]{20}$/.test(ref)) return stop("SUPABASE_PROJECT_REF is missing or malformed");
  if (plan !== "free" && plan !== "pro") return stop("SUPABASE_PLAN must be free or pro");

  try {
    const request = managementApi({ token, fetchImpl, log, sleep });
    const project = await request("GET", `/v1/projects/${ref}`);
    if (typeof project?.name !== "string" || STAGING_NAME.test(project.name)) {
      return stop(`project ${ref} has no name or is a staging project`);
    }
    const asleep = statusProblem(project.status);
    if (asleep) return refuse(asleep);

    // A wrong `pro` would skip the only check that a backup exists.
    const { plan: real } = await request("GET", `/v1/organizations/${project.organization_slug}`);
    if ((real === "free") !== (plan === "free")) {
      return refuse(
        `The variable SUPABASE_PLAN says ${plan}, but the organization is on ${real ?? "an unknown plan"}. ` +
          "Correct it (workspace variable supabase_plan).",
      );
    }

    const rows = await request("POST", `/v1/projects/${ref}/database/query/read-only`, { query: STATE_QUERY });
    const { accounts, seeded } = rows?.[0] ?? {};
    if (typeof accounts !== "number" || typeof seeded !== "boolean") {
      return stop("the database didn't say how many accounts it has");
    }
    if (seeded) return refuse("Production holds staging's demo users (supabase/seed.sql). They have a public code.");

    const note = (text) => {
      log(text);
      writeSummary(`### Backup before the release\n${text}\n`);
      return 0;
    };
    const github = { repository: env.GITHUB_REPOSITORY, token: env.GH_TOKEN, fetchImpl };
    if (accounts === 0) {
      const earlier = await earlierTags({ ...github, tag: env.TAG });
      if (earlier.length === 0) {
        return note("No account and no earlier release exist, so there is nothing to back up (first release).");
      }
      log(
        `::warning title=No accounts::Production has no account, but there is an earlier release (${earlier.at(-1)}). ` +
          "If people had signed up, stop and look at the database first.",
      );
    }

    if (plan === "pro") {
      const latest = latestSupabaseBackup(await request("GET", `/v1/projects/${ref}/database/backups`));
      if (latest === undefined) {
        log("::warning title=No backup::Supabase lists no finished backup of production.");
        return note("Supabase lists no finished backup.");
      }
      return note(`Supabase's latest backup: ${new Date(latest).toISOString()}.`);
    }

    // A green backup.yml is only proof when it dumps this project and only main can run it with the secrets.
    if ((env.BACKUP_PROJECT_REF ?? "") !== ref) {
      return refuse(
        "The repository variable BACKUP_PROJECT_REF is not the production project (SUPABASE_PROJECT_REF), so " +
          "backup.yml proves nothing. Correct it, run the backup and then the release again.",
      );
    }
    const unguarded = await backupEnvironmentProblem(github);
    if (unguarded) return refuse(unguarded);
    const last = await ownBackup(github);
    if (last === undefined || now - last > BACKUP_MAX_AGE_MS) {
      return refuse(
        `The free plan has no backups, and our own last good one (backup.yml) is ` +
          `${last === undefined ? "missing" : `from ${new Date(last).toISOString()}`}. ` +
          "Run it, wait until it is green, then run the release again.",
      );
    }
    return note(`Our own latest backup (backup.yml): ${new Date(last).toISOString()}.`);
  } catch (err) {
    return stop(err.message);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await run({ env: process.env });
}
