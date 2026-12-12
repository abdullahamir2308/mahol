// Dry run of the Sentry source map steps in the deploy workflows (docs/runbooks/ci-cd.md, "Testing a
// workflow change"). The real `run:` script of each step is pulled out of the YAML and executed with
// bash under several environments, so a change to the workflow text is tested, not a copy of it.
// Nothing is deployed and nothing talks to Sentry.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const workflowsDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  ".github",
  "workflows",
);
const read = (file: string) => readFileSync(join(workflowsDir, file), "utf8");

const indentOf = (line: string) => line.length - line.trimStart().length;

/** Lines of the step called `name`, up to the next step or comment at the same indentation. */
function stepLines(workflow: string, name: string): string[] {
  const lines = workflow.split("\n");
  const start = lines.findIndex((line) => line.trim() === `- name: ${name}`);
  expect(start, `step "${name}" exists`).toBeGreaterThan(-1);
  const indent = indentOf(lines[start]!);
  let end = start + 1;
  while (end < lines.length && (lines[end]!.trim() === "" || indentOf(lines[end]!) > indent))
    end += 1;
  return lines.slice(start, end);
}

/** The shell script of a step's `run: |` block, dedented. */
function runScript(step: string[]): string {
  const at = step.findIndex((line) => /^\s+run: \|\s*$/.test(line));
  expect(at, "step has a `run: |` block").toBeGreaterThan(-1);
  const indent = indentOf(step[at]!);
  const body: string[] = [];
  for (const line of step.slice(at + 1)) {
    if (line.trim() !== "" && indentOf(line) <= indent) break;
    body.push(line.slice(indent + 2));
  }
  return body.join("\n");
}

/** `KEY: value` pairs of a step's `env:` block. */
function stepEnv(step: string[]): Record<string, string> {
  const at = step.findIndex((line) => /^\s+env:\s*$/.test(line));
  if (at === -1) return {};
  const indent = indentOf(step[at]!);
  const env: Record<string, string> = {};
  for (const line of step.slice(at + 1)) {
    if (line.trim() === "") continue;
    if (indentOf(line) <= indent) break;
    const match = /^\s+([A-Z_]+): (.*)$/.exec(line);
    if (match) env[match[1]!] = match[2]!.trim();
  }
  return env;
}

/** The job-level `env:` block of the job called `job`. */
function jobEnv(workflow: string, job: string): Record<string, string> {
  const lines = workflow.split("\n");
  const jobAt = lines.findIndex((line) => line === `  ${job}:`);
  expect(jobAt, `job "${job}" exists`).toBeGreaterThan(-1);
  const at = lines.findIndex((line, index) => index > jobAt && /^ {4}env:\s*$/.test(line));
  expect(at, `job "${job}" has an env block`).toBeGreaterThan(-1);
  const env: Record<string, string> = {};
  for (const line of lines.slice(at + 1)) {
    if (line.trim() === "") continue;
    if (indentOf(line) <= 4) break;
    const match = /^\s+([A-Z_]+): (.*)$/.exec(line);
    if (match) env[match[1]!] = match[2]!.trim();
  }
  return env;
}

const bash = spawnSync("bash", ["-c", "echo ok"], { encoding: "utf8" });
const hasBash = bash.status === 0 && bash.stdout.trim() === "ok";
const describeWithBash = hasBash ? describe : describe.skip;

function runStep(script: string, env: Record<string, string>) {
  // An empty environment on purpose: nothing from the machine running the test may leak in.
  const clean = {
    NODE_ENV: "test" as const, // Next's typings make NODE_ENV part of ProcessEnv
    PATH: process.env.PATH ?? "",
    SYSTEMROOT: process.env.SYSTEMROOT ?? "",
  };
  const result = spawnSync("bash", ["-c", script], {
    // /dev/null on every platform: the script runs under bash, where "NUL" would be a plain file name
    // and would litter the working directory.
    env: { ...clean, GITHUB_OUTPUT: "/dev/null", ...env },
    encoding: "utf8",
  });
  return { code: result.status, out: result.stdout };
}

const STAGING = { file: "deploy-staging.yml", decide: "Decide what can run" };
const RELEASE = { file: "release.yml", decide: "Sentry source maps (optional)" };

describeWithBash("deploy-staging.yml: Sentry source map notice", () => {
  const script = runScript(stepLines(read(STAGING.file), STAGING.decide));
  // The other half of the step needs these to take the Vercel branch; only the Sentry notice varies.
  const vercel = { VERCEL_TOKEN: "x", VERCEL_ORG_ID: "x", VERCEL_PROJECT_ID: "x" };

  it("says so, and carries on, when SENTRY_AUTH_TOKEN is not set", () => {
    const { code, out } = runStep(script, { ...vercel, SENTRY_TOKEN_SET: "false" });
    expect(code).toBe(0);
    expect(out).toContain("::notice title=Sentry source maps skipped::");
    expect(out).toContain("SENTRY_AUTH_TOKEN is not set");
  });

  it("says so when the token is set but the organisation or project is not", () => {
    const partial: Record<string, string>[] = [
      {},
      { SENTRY_ORG: "acme" },
      { SENTRY_PROJECT: "web" },
    ];
    for (const env of partial) {
      const { code, out } = runStep(script, { ...vercel, SENTRY_TOKEN_SET: "true", ...env });
      expect(code).toBe(0);
      expect(out).toContain("SENTRY_ORG or SENTRY_PROJECT");
    }
  });

  it("is silent when token, organisation and project are all set", () => {
    const env = { ...vercel, SENTRY_TOKEN_SET: "true", SENTRY_ORG: "acme", SENTRY_PROJECT: "web" };
    const { code, out } = runStep(script, env);
    expect(code).toBe(0);
    expect(out).not.toContain("Sentry source maps");
  });

  it("never fails the deploy, whatever is configured", () => {
    expect(runStep(script, { SENTRY_TOKEN_SET: "false" }).code).toBe(0);
    expect(runStep(script, {}).code).toBe(0);
  });
});

describeWithBash("release.yml: Sentry source map notice", () => {
  const script = runScript(stepLines(read(RELEASE.file), RELEASE.decide));

  it("says so, and never blocks a release, when SENTRY_AUTH_TOKEN is not set", () => {
    const { code, out } = runStep(script, { SENTRY_TOKEN_SET: "false" });
    expect(code).toBe(0);
    expect(out).toContain("::notice title=Sentry source maps skipped::");
  });

  it("says so when the organisation or project is missing", () => {
    const { code, out } = runStep(script, { SENTRY_TOKEN_SET: "true" });
    expect(code).toBe(0);
    expect(out).toContain("SENTRY_ORG or SENTRY_PROJECT");
  });

  it("is silent when fully configured", () => {
    const env = { SENTRY_TOKEN_SET: "true", SENTRY_ORG: "acme", SENTRY_PROJECT: "web" };
    expect(runStep(script, env)).toEqual({ code: 0, out: "" });
  });
});

describe("secret handling in the workflows", () => {
  it.each([
    [STAGING.file, STAGING.decide],
    [RELEASE.file, RELEASE.decide],
  ])("%s: the notice step receives a boolean, never the token", (file, step) => {
    const env = stepEnv(stepLines(read(file), step));
    expect(env).not.toHaveProperty("SENTRY_AUTH_TOKEN");
    expect(env.SENTRY_TOKEN_SET).toBe("${{ secrets.SENTRY_AUTH_TOKEN != '' }}");
  });

  it.each([
    [STAGING.file, "Deploy web to staging (Vercel)"],
    [RELEASE.file, "Build and stage the production deployment (no domain yet)"],
  ])(
    "%s: only the build step gets the token, with the release set to the commit SHA",
    (file, step) => {
      const env = stepEnv(stepLines(read(file), step));
      expect(env.SENTRY_AUTH_TOKEN).toBe("${{ secrets.SENTRY_AUTH_TOKEN }}");
      expect(env.SENTRY_RELEASE).toBe("${{ env.SHA }}");
    },
  );

  it.each([STAGING.file, RELEASE.file])(
    "%s: the job env has organisation and project, not the token",
    (file) => {
      const env = jobEnv(read(file), "deploy");
      expect(env.SENTRY_ORG).toBe("${{ vars.SENTRY_ORG }}");
      expect(env.SENTRY_PROJECT).toBe("${{ vars.SENTRY_PROJECT }}");
      expect(env).not.toHaveProperty("SENTRY_AUTH_TOKEN");
    },
  );

  it("release.yml still requires only the original production credentials (Sentry stays optional)", () => {
    const script = runScript(stepLines(read(RELEASE.file), "Require every production credential"));
    expect(script).not.toContain("SENTRY");
  });
});
