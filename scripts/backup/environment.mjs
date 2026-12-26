#!/usr/bin/env node
// Is the GitHub environment `backup`, which holds production's database password, limited to `main`? Asked by
// backup.yml and deletion-ledger.yml before they use a secret, and by the release check. Read-only.
// Environment: GH_TOKEN (actions: read), GITHUB_REPOSITORY. Exit codes: 0 limited, 1 not, 2 can't be read.

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** Why the environment is not safe; undefined when only `main` may use it. Throws when it can't be read. */
export async function backupEnvironmentProblem({
  repository,
  token,
  fetchImpl = globalThis.fetch,
}) {
  const get = async (path) => {
    const response = await fetchImpl(
      `https://api.github.com/repos/${repository}/environments/backup${path}`,
      {
        headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
      },
    );
    if (response.status === 404) return undefined;
    if (!response.ok)
      throw new Error(`GitHub answered HTTP ${response.status} about the environment backup`);
    return response.json();
  };
  const fix = "Apply Terraform (infra/envs/production), see docs/runbooks/restore.md.";
  const environment = await get("");
  if (!environment) return `The GitHub environment backup does not exist. ${fix}`;
  if (environment.deployment_branch_policy?.custom_branch_policies !== true) {
    return `The GitHub environment backup is not limited to main. ${fix}`;
  }
  const policies = (await get("/deployment-branch-policies"))?.branch_policies ?? [];
  const onlyMain =
    policies.length === 1 &&
    policies[0].name === "main" &&
    (policies[0].type ?? "branch") === "branch";
  return onlyMain
    ? undefined
    : `The GitHub environment backup allows more than the branch main. ${fix}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const problem = await backupEnvironmentProblem({
      repository: process.env.GITHUB_REPOSITORY,
      token: process.env.GH_TOKEN,
    });
    if (problem) console.log(`::error title=Backup environment::${problem}`);
    process.exitCode = problem ? 1 : 0;
  } catch (error) {
    console.log(`::error title=Backup environment::${error.message}`);
    process.exitCode = 2;
  }
}
