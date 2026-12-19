// Dry run of the notification and purge steps in .github/workflows/deploy-staging.yml and the function deploy
// and purge configuration in release.yml (docs/runbooks/ci-cd.md, "Testing a workflow change"). The real `run:` script of each step
// is pulled out of the YAML and executed with bash against stubs of the Supabase CLI, node, curl and jq,
// so a change to the workflow text is what gets tested. Nothing is deployed and nothing talks to Supabase.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { generateVapidKeys } from "../../../../supabase/functions/_scripts/vapid-generate.mjs";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const readWorkflow = (file: string) =>
  readFileSync(join(repoRoot, ".github/workflows", file), "utf8");
const workflow = readWorkflow("deploy-staging.yml");
const releaseWorkflow = readWorkflow("release.yml");

const indentOf = (line: string) => line.length - line.trimStart().length;

/** Lines of the `nth` step called `name` (release.yml reuses a name in two jobs), up to the next step. */
function stepLines(name: string, source = workflow, nth = 0): string[] {
  const lines = source.split("\n");
  const starts = lines.flatMap((line, index) => (line.trim() === `- name: ${name}` ? [index] : []));
  const start = starts[nth] ?? -1;
  expect(start, `step "${name}" #${nth} exists`).toBeGreaterThan(-1);
  const indent = indentOf(lines[start]!);
  let end = start + 1;
  while (end < lines.length && (lines[end]!.trim() === "" || indentOf(lines[end]!) > indent))
    end += 1;
  return lines.slice(start, end);
}

/** The shell script of a step's `run: |` block, dedented. */
function runScript(name: string, source = workflow, nth = 0): string {
  const step = stepLines(name, source, nth);
  const at = step.findIndex((line) => /^\s+run: \|\s*$/.test(line));
  expect(at, `step "${name}" has a run: | block`).toBeGreaterThan(-1);
  const indent = indentOf(step[at]!);
  const body: string[] = [];
  for (const line of step.slice(at + 1)) {
    if (line.trim() !== "" && indentOf(line) <= indent) break;
    body.push(line.slice(indent + 2));
  }
  return body.join("\n").trimEnd();
}

function stepField(name: string, field: string, source = workflow, nth = 0): string | undefined {
  const line = stepLines(name, source, nth).find((l) => l.trim().startsWith(`${field}:`));
  return line?.slice(line.indexOf(":") + 1).trim();
}

/** `KEY: value` pairs of a step's `env:` block. */
function stepEnv(name: string): Record<string, string> {
  const step = stepLines(name);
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

const bash = spawnSync("bash", ["-c", "echo ok"], { encoding: "utf8" });
const describeWithBash =
  bash.status === 0 && bash.stdout.trim() === "ok" ? describe : describe.skip;

const posix = (path: string) => path.replaceAll("\\", "/");

function run(script: string, cwd: string, env: Record<string, string>) {
  const result = spawnSync("bash", ["-c", script], {
    cwd,
    // An empty environment on purpose: nothing from the machine running the test may leak in.
    env: {
      PATH: process.env.PATH ?? "",
      SYSTEMROOT: process.env.SYSTEMROOT ?? "",
      GITHUB_STEP_SUMMARY: "/dev/null",
      NODE_ENV: "test",
      ...env,
    },
    encoding: "utf8",
  });
  return { code: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout };
}

const REF = "abcdefghijklmnopqrst";
// Right-shaped, obviously fake values: 32+ characters, 87 starting with B, 43 (docs/runbooks/notifications.md).
const NOTIFY_SECRET = `n0tify-${"s".repeat(40)}`;
const VAPID_PUBLIC = `B${"p".repeat(86)}`;
const VAPID_PRIVATE = "k".repeat(43);
const SUBJECT = "https://mahol-staging.vercel.app";

let dir = "";
const created: string[] = [];
afterEach(() => {
  for (const path of created.splice(0)) rmSync(path, { recursive: true, force: true });
});

/** A scratch checkout with a stub Supabase CLI that records what it was asked to do. */
function scratch(functions: string[]) {
  dir = mkdtempSync(join(tmpdir(), "mahol-wf-"));
  created.push(dir);
  for (const fn of functions) mkdirSync(join(dir, "supabase/functions", fn), { recursive: true });
  for (const fn of functions.filter((name) => !name.startsWith("_") && name !== "no-entrypoint")) {
    writeFileSync(join(dir, "supabase/functions", fn, "index.ts"), "");
  }
  mkdirSync(join(dir, ".github/scripts"), { recursive: true });
  mkdirSync(join(dir, "runner"), { recursive: true });
  const cli = join(dir, ".github/scripts/supabase.sh");
  writeFileSync(
    cli,
    [
      "#!/usr/bin/env bash",
      'echo "supabase $*" >> "$STUB_LOG"',
      'prev=""',
      'for arg in "$@"; do',
      '  [ "$prev" = "--env-file" ] && cp "$arg" "$STUB_DIR/captured.env"',
      '  [ "$prev" = "--file" ] && cp "$arg" "$STUB_DIR/captured.sql"',
      '  prev="$arg"',
      "done",
      'case " $* " in *" --read-only "*) echo "[{\\"n\\":\\"${STUB_VAULT_COUNT:-2}\\"}]" ;; esac',
      "exit 0",
      "",
    ].join("\n"),
  );
  chmodSync(cli, 0o755);
  const root = posix(dir);
  return {
    root,
    env: {
      SUPABASE_PROJECT_REF: REF,
      STUB_LOG: `${root}/log.txt`,
      STUB_DIR: root,
      RUNNER_TEMP: `${root}/runner`,
    },
    log: () => (existsSync(join(dir, "log.txt")) ? readFileSync(join(dir, "log.txt"), "utf8") : ""),
    read: (file: string) => readFileSync(join(dir, file), "utf8"),
  };
}

describeWithBash("deploy-staging.yml: what can run (notification part)", () => {
  const script = runScript("Decide what can run");
  const base = {
    SUPABASE_ACCESS_TOKEN: "t",
    SUPABASE_PROJECT_REF: REF,
    SUPABASE_DB_PASSWORD: "p",
    NOTIFY_SECRETS_SET: "true",
    PURGE_SECRET_SET: "true",
    VAPID_SUBJECT: SUBJECT,
  };
  let scratchDir = "";
  afterEach(() => rmSync(scratchDir, { recursive: true, force: true }));

  /** Runs the planning step in `cwd` (default: this repository) and reads back what it wrote to GITHUB_OUTPUT. */
  function plan(env: Record<string, string>, cwd?: string) {
    scratchDir = mkdtempSync(join(tmpdir(), "mahol-plan-"));
    const outputFile = join(scratchDir, "github-output.txt");
    writeFileSync(outputFile, "");
    const result = run(script, cwd ?? repoRoot, { ...env, GITHUB_OUTPUT: posix(outputFile) });
    const outputs = Object.fromEntries(
      readFileSync(outputFile, "utf8")
        .split("\n")
        .map((line) => /^(\w+)=(.*?)\r?$/.exec(line))
        .filter((m): m is RegExpExecArray => m !== null)
        .map((m) => [m[1], m[2]]),
    );
    return { ...result, outputs };
  }

  it("turns notifications on when the function is deployed and every secret is set", () => {
    const { code, outputs, out } = plan(base);
    expect(code, out).toBe(0);
    expect(outputs).toMatchObject({ functions: "true", notify: "true" });
    expect(out).not.toContain("Notification secrets skipped");
  });

  it("skips cleanly, with a notice, when a notification secret is missing", () => {
    const { code, outputs, out } = plan({ ...base, NOTIFY_SECRETS_SET: "false" });
    expect(code, out).toBe(0);
    expect(outputs).toMatchObject({ functions: "true", notify: "false" });
    expect(out).toContain("::notice title=Notification secrets skipped::");
    expect(out).toContain("NOTIFY_SECRET, VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY");
  });

  it("skips cleanly when there is no contact for push services", () => {
    const { code, outputs, out } = plan({ ...base, VAPID_SUBJECT: "" });
    expect(code, out).toBe(0);
    expect(outputs.notify).toBe("false");
    expect(out).toContain("VAPID_SUBJECT nor STAGING_URL");
  });

  it("does nothing about notifications when migrations (and so functions) are not running", () => {
    const { code, outputs, out } = plan({ ...base, SUPABASE_ACCESS_TOKEN: "" });
    expect(code, out).toBe(0);
    expect(outputs).toMatchObject({ migrate: "false", functions: "false", notify: "false" });
    expect(out).toContain("the notify function is not deployed in this run");
  });

  it("turns the purge configuration on when the function is deployed and PURGE_SECRET is set", () => {
    const { code, outputs, out } = plan(base);
    expect(code, out).toBe(0);
    expect(outputs).toMatchObject({ functions: "true", purge: "true" });
    expect(out).not.toContain("Purge secret skipped");
  });

  it("skips the purge configuration cleanly, with a notice, when PURGE_SECRET is not set", () => {
    const { code, outputs, out } = plan({ ...base, PURGE_SECRET_SET: "false" });
    expect(code, out).toBe(0);
    expect(outputs).toMatchObject({ functions: "true", notify: "true", purge: "false" });
    expect(out).toContain("::notice title=Purge secret skipped::");
    expect(out).toContain("secret PURGE_SECRET is not set");
  });

  it("does not configure the purge when migrations (and so functions) are not running", () => {
    const { code, outputs, out } = plan({ ...base, SUPABASE_ACCESS_TOKEN: "" });
    expect(code, out).toBe(0);
    expect(outputs).toMatchObject({ functions: "false", purge: "false" });
    expect(out).toContain("the purge-verifications function is not deployed in this run");
  });

  it("is independent of the notification secrets", () => {
    const { outputs } = plan({ ...base, NOTIFY_SECRETS_SET: "false" });
    expect(outputs).toMatchObject({ notify: "false", purge: "true" });
  });

  it("never fails the deploy, whatever is configured", () => {
    expect(plan({}).code).toBe(0);
  });

  it("does not count _shared or _scripts as functions", () => {
    const project = mkdtempSync(join(tmpdir(), "mahol-wf-"));
    try {
      mkdirSync(join(project, "supabase/functions/_shared"), { recursive: true });
      mkdirSync(join(project, "supabase/functions/_scripts"), { recursive: true });
      writeFileSync(join(project, "supabase/functions/_shared/index.ts"), "");
      writeFileSync(join(project, "supabase/config.jsonc"), "{}");
      const { outputs } = plan(base, posix(project));
      expect(outputs).toMatchObject({
        migrate: "true",
        functions: "false",
        notify: "false",
        purge: "false",
      });
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
});

describeWithBash("deploy-staging.yml: function deploy and notification configuration", () => {
  describe("Deploy Edge Functions to staging", () => {
    const script = runScript("Deploy Edge Functions to staging");

    it("deploys every real function by name, and only the database-called ones without a JWT check", () => {
      const s = scratch([
        "_shared",
        "_scripts",
        "notify",
        "other",
        "purge-verifications",
        "no-entrypoint",
      ]);
      const { code } = run(script, s.root, s.env);
      expect(code).toBe(0);
      const deploys = s.log().trim().split("\n");
      expect(deploys).toEqual([
        `supabase functions deploy notify --use-api --yes --no-verify-jwt --remote=${REF}`,
        `supabase functions deploy other --use-api --yes --remote=${REF}`,
        `supabase functions deploy purge-verifications --use-api --yes --no-verify-jwt --remote=${REF}`,
      ]);
    });

    it("stops at the first function that fails to deploy", () => {
      const s = scratch(["notify", "other"]);
      writeFileSync(join(dir, ".github/scripts/supabase.sh"), "#!/usr/bin/env bash\nexit 7\n");
      expect(run(script, s.root, s.env).code).toBe(7);
    });
  });

  describe("Configure notifications on staging (function secrets, Vault)", () => {
    const script = runScript("Configure notifications on staging (function secrets, Vault)");
    // `node` (the staging-project guard) and `jq` are replaced by shell functions; the Supabase CLI by the stub file.
    const prelude = [
      'node() { echo "node $*" >> "$STUB_LOG"; [ "${STUB_STAGING_OK:-1}" = 1 ]; }',
      `jq() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(String(JSON.parse(s)[0].n)+"\\n"))'; }`,
    ].join("\n");
    // The prelude's `node` would shadow the real one inside jq(); give jq the real binary by absolute path.
    const nodeBinary = posix(process.execPath);
    const stubbed = `${prelude.replace("node -e", `"${nodeBinary}" -e`)}\n${script}`;
    const good = {
      NOTIFY_SECRET,
      VAPID_PUBLIC_KEY: VAPID_PUBLIC,
      VAPID_PRIVATE_KEY: VAPID_PRIVATE,
      VAPID_SUBJECT: SUBJECT,
    };

    it("checks the project is staging, sets the function secrets, then writes both Vault entries", () => {
      const s = scratch(["notify"]);
      const { code, out } = run(stubbed, s.root, { ...s.env, ...good });
      expect(code, out).toBe(0);

      const calls = s.log().trim().split("\n");
      expect(calls[0]).toBe(
        "node scripts/supabase/hosted-auth-config.mjs --env staging --check-project",
      );
      expect(calls[1]).toMatch(
        /^supabase secrets set --env-file \S+ --remote=abcdefghijklmnopqrst --yes$/,
      );
      expect(calls[2]).toMatch(/^supabase db query --remote --agent no --yes --file \S+$/);
      expect(calls[3]).toContain(
        "supabase db query --remote --agent no --read-only --output-format json",
      );

      // What the function receives.
      expect(s.read("captured.env").trim().split("\n")).toEqual([
        `NOTIFY_SECRET=${NOTIFY_SECRET}`,
        `VAPID_PUBLIC_KEY=${VAPID_PUBLIC}`,
        `VAPID_PRIVATE_KEY=${VAPID_PRIVATE}`,
        `VAPID_SUBJECT=${SUBJECT}`,
      ]);

      // What the database receives: create-or-update for both names, with the function's URL and secret.
      const sql = s.read("captured.sql");
      expect(sql).toContain(`'https://${REF}.supabase.co/functions/v1/notify'`);
      expect(sql).toContain(`'${NOTIFY_SECRET}'`);
      for (const name of ["notify_url", "notify_secret"]) {
        expect(sql).toContain(`select id into v_id from vault.secrets where name = '${name}'`);
        expect(sql).toContain(`vault.create_secret(`);
        expect(sql).toContain(`vault.update_secret(v_id,`);
        expect(sql).toContain(`'${name}'`);
      }
      expect(sql).toMatch(/^do \$\$/m);
      expect(sql).toMatch(/^\$\$;$/m);
    });

    it("never puts a secret on a command line or in the log, and leaves no files behind", () => {
      const s = scratch(["notify"]);
      const { code, out } = run(stubbed, s.root, { ...s.env, ...good });
      expect(code).toBe(0);
      for (const secret of [NOTIFY_SECRET, VAPID_PRIVATE]) {
        expect(s.log()).not.toContain(secret);
        expect(out).not.toContain(secret);
      }
      expect(existsSync(join(dir, "runner/notify.env"))).toBe(false);
      expect(existsSync(join(dir, "runner/notify-vault.sql"))).toBe(false);
    });

    it("refuses to touch a project that is not staging", () => {
      const s = scratch(["notify"]);
      const { code } = run(stubbed, s.root, { ...s.env, ...good, STUB_STAGING_OK: "0" });
      expect(code).not.toBe(0);
      expect(s.log()).not.toContain("secrets set");
      expect(s.log()).not.toContain("db query");
    });

    it.each([
      [
        "a quote that would break out of the SQL string",
        "NOTIFY_SECRET",
        { NOTIFY_SECRET: `${"a".repeat(32)}'; drop table x; --` },
      ],
      [
        "a newline in a secret",
        "VAPID_PRIVATE_KEY",
        { VAPID_PRIVATE_KEY: `${VAPID_PRIVATE}\nEVIL=1` },
      ],
      ["a space", "NOTIFY_SECRET", { NOTIFY_SECRET: `${"a".repeat(31)} b` }],
      ["an empty NOTIFY_SECRET", "NOTIFY_SECRET", { NOTIFY_SECRET: "" }],
      ["a NOTIFY_SECRET of 31 characters", "NOTIFY_SECRET", { NOTIFY_SECRET: "a".repeat(31) }],
      ["a NOTIFY_SECRET of 256 characters", "NOTIFY_SECRET", { NOTIFY_SECRET: "a".repeat(256) }],
      ["an empty VAPID_PUBLIC_KEY", "VAPID_PUBLIC_KEY", { VAPID_PUBLIC_KEY: "" }],
      [
        "a VAPID_PUBLIC_KEY of 86 characters",
        "VAPID_PUBLIC_KEY",
        { VAPID_PUBLIC_KEY: VAPID_PUBLIC.slice(1) },
      ],
      [
        "a VAPID_PUBLIC_KEY of 88 characters",
        "VAPID_PUBLIC_KEY",
        { VAPID_PUBLIC_KEY: `${VAPID_PUBLIC}p` },
      ],
      [
        "a VAPID_PUBLIC_KEY that does not start with B",
        "VAPID_PUBLIC_KEY",
        { VAPID_PUBLIC_KEY: `A${"p".repeat(86)}` },
      ],
      [
        "a VAPID_PUBLIC_KEY with a non-base64url character",
        "VAPID_PUBLIC_KEY",
        { VAPID_PUBLIC_KEY: `B${"p".repeat(85)}+` },
      ],
      [
        "the private key pasted into the public slot",
        "VAPID_PUBLIC_KEY",
        { VAPID_PUBLIC_KEY: VAPID_PRIVATE },
      ],
      ["an empty VAPID_PRIVATE_KEY", "VAPID_PRIVATE_KEY", { VAPID_PRIVATE_KEY: "" }],
      [
        "a VAPID_PRIVATE_KEY of 42 characters",
        "VAPID_PRIVATE_KEY",
        { VAPID_PRIVATE_KEY: VAPID_PRIVATE.slice(1) },
      ],
      [
        "a VAPID_PRIVATE_KEY of 44 characters",
        "VAPID_PRIVATE_KEY",
        { VAPID_PRIVATE_KEY: `${VAPID_PRIVATE}k` },
      ],
      [
        "a VAPID_PRIVATE_KEY with base64 padding",
        "VAPID_PRIVATE_KEY",
        { VAPID_PRIVATE_KEY: `${"k".repeat(42)}=` },
      ],
      [
        "the public key pasted into the private slot",
        "VAPID_PRIVATE_KEY",
        { VAPID_PRIVATE_KEY: VAPID_PUBLIC },
      ],
      [
        "a subject that is neither mailto: nor https://",
        "VAPID_SUBJECT",
        { VAPID_SUBJECT: "http://insecure.example" },
      ],
      ["an empty subject", "VAPID_SUBJECT", { VAPID_SUBJECT: "" }],
    ])("fails before changing anything for %s", (_label, name, override) => {
      const s = scratch(["notify"]);
      const { code, out } = run(stubbed, s.root, { ...s.env, ...good, ...override });
      expect(code).toBe(1);
      expect(out).toContain(`::error title=Notification secrets::${name}`);
      expect(s.log()).not.toContain("secrets set");
      expect(s.log()).not.toContain("db query");
    });

    it.each([
      ["a NOTIFY_SECRET of exactly 32 characters", { NOTIFY_SECRET: "a".repeat(32) }],
      ["a NOTIFY_SECRET of exactly 255 characters", { NOTIFY_SECRET: "a".repeat(255) }],
      ["a NOTIFY_SECRET from openssl rand -hex 32", { NOTIFY_SECRET: "ab01".repeat(16) }],
      ["a base64url VAPID_PUBLIC_KEY with - and _", { VAPID_PUBLIC_KEY: `B${"p-_".repeat(28)}pp` }],
      ["a base64url VAPID_PRIVATE_KEY with - and _", { VAPID_PRIVATE_KEY: `${"k-_".repeat(14)}k` }],
    ])("accepts %s", (_label, override) => {
      const s = scratch(["notify"]);
      const { code, out } = run(stubbed, s.root, { ...s.env, ...good, ...override });
      expect(code, out).toBe(0);
    });

    it("fails when the Vault entries are not there afterwards", () => {
      const s = scratch(["notify"]);
      const { code, out } = run(stubbed, s.root, { ...s.env, ...good, STUB_VAULT_COUNT: "1" });
      expect(code).toBe(1);
      expect(out).toContain("expected notify_url and notify_secret in Vault, found 1");
    });

    it("accepts a mailto: contact", () => {
      const s = scratch(["notify"]);
      const { code, out } = run(stubbed, s.root, {
        ...s.env,
        ...good,
        VAPID_SUBJECT: "mailto:ops@example.test",
      });
      expect(code, out).toBe(0);
      expect(s.read("captured.env")).toContain("VAPID_SUBJECT=mailto:ops@example.test");
    });
  });
});

const checkCopies = [
  ["deploy-staging.yml", workflow, 0],
  ["release.yml (release job)", releaseWorkflow, 0],
  ["release.yml (rollback job)", releaseWorkflow, 1],
] as const;

const reachabilityChecks = [
  { step: "Check the notify function answers", name: "notify", header: "x-notify-secret" },
  {
    step: "Check the purge-verifications function answers",
    name: "purge-verifications",
    header: "x-purge-secret",
  },
] as const;

for (const { step, name, header } of reachabilityChecks) {
  describeWithBash.each(checkCopies)("%s: " + step, (_file, source, nth) => {
    const script = runScript(step, source, nth);
    /** curl replies with the given bodies in turn (the last repeats); sleep does nothing. The call count lives in a file because the script calls curl inside $(...). */
    const withReplies = (...replies: { body: string; code: number }[]) =>
      [
        "sleep() { :; }",
        "curl() {",
        '  echo "$*" >> "$STUB_COUNT.args"',
        '  n=$(cat "$STUB_COUNT" 2>/dev/null || echo 0); n=$((n + 1)); echo "$n" > "$STUB_COUNT"',
        '  case "$n" in',
        ...replies.map(
          (reply, index) =>
            `    ${index === replies.length - 1 ? "*" : index + 1}) printf '%s\\n%s' '${reply.body}' '${reply.code}' ;;`,
        ),
        "  esac",
        "}",
        script,
      ].join("\n");
    const unauthorized = { body: '{"error":"unauthorized"}', code: 401 };
    const gateway = { body: '{"code":401,"message":"Missing authorization header"}', code: 401 };
    let counterDir = "";
    afterEach(() => rmSync(counterDir, { recursive: true, force: true }));
    const check = (...replies: { body: string; code: number }[]) => {
      counterDir = mkdtempSync(join(tmpdir(), "mahol-curl-"));
      return run(withReplies(...replies), posix(counterDir), {
        SUPABASE_PROJECT_REF: REF,
        STUB_COUNT: `${posix(counterDir)}/count`,
      });
    };

    it("passes when the function itself rejects a wrong secret", () => {
      const { code, out } = check(unauthorized);
      expect(code, out).toBe(0);
      expect(out).toContain(`${name} answered 401 on attempt 1`);
    });

    it("calls its own function with a wrong secret in its own header, and nothing else secret", () => {
      check(unauthorized);
      const args = readFileSync(join(counterDir, "count.args"), "utf8");
      expect(args).toContain(`https://${REF}.supabase.co/functions/v1/${name} `);
      expect(args).toContain(`-H ${header}: smoke-wrong-secret`);
      expect(args).not.toMatch(/authorization|apikey/i);
    });

    it("passes before the secrets are configured (the function answers 503 not_configured)", () => {
      const { code } = check({ body: '{"error":"not_configured"}', code: 503 });
      expect(code).toBe(0);
    });

    it("waits for a function that is still starting", () => {
      const starting = { body: "upstream connect error", code: 503 };
      const { code, out } = check(starting, starting, unauthorized);
      expect(code, out).toBe(0);
      expect(out).toContain(`${name} answered 401 on attempt 3`);
    });

    it("fails when the Supabase gateway answers instead (the function was deployed with a JWT check)", () => {
      const { code, out } = check(gateway);
      expect(code).toBe(1);
      expect(out).toContain(`::error title=${name} function::`);
      expect(out).toContain("--no-verify-jwt");
    });

    it("fails when nothing answers", () => {
      const { code } = check({ body: "", code: 0 });
      expect(code).toBe(1);
    });

    it("is the same script in every workflow that deploys the function", () => {
      expect(script).toBe(runScript(step));
    });
  });
}

const PURGE_SECRET = `pUrge-${"s".repeat(40)}`;

/** The Supabase CLI is the stub file; `node` (the staging-project guard) and `jq` are shell functions. */
function withStubs(script: string): string {
  const prelude = [
    'node() { echo "node $*" >> "$STUB_LOG"; [ "${STUB_STAGING_OK:-1}" = 1 ]; }',
    // jq() needs a real node, by absolute path, because node() above is the guard stub.
    `jq() { "${posix(process.execPath)}" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>process.stdout.write(String(JSON.parse(s)[0].n)+"\\n"))'; }`,
  ].join("\n");
  return `${prelude}\n${script}`;
}

const purgeConfigures = [
  {
    file: "deploy-staging.yml",
    source: workflow,
    step: "Configure purge-verifications on staging (function secret, Vault)",
    guarded: true,
  },
  {
    file: "release.yml",
    source: releaseWorkflow,
    step: "Configure purge-verifications in production (function secret, Vault)",
    guarded: false,
  },
] as const;

describeWithBash.each(purgeConfigures)("$file: $step", ({ source, step, guarded }) => {
  const script = withStubs(runScript(step, source));
  const good = { PURGE_SECRET };

  it("sets the function secret, then writes both Vault entries, and verifies them", () => {
    const s = scratch(["purge-verifications"]);
    const { code, out } = run(script, s.root, { ...s.env, ...good });
    expect(code, out).toBe(0);

    const calls = s.log().trim().split("\n");
    if (guarded) {
      expect(calls.shift()).toBe(
        "node scripts/supabase/hosted-auth-config.mjs --env staging --check-project",
      );
    }
    expect(calls[0]).toMatch(
      /^supabase secrets set --env-file \S+ --remote=abcdefghijklmnopqrst --yes$/,
    );
    expect(calls[1]).toMatch(/^supabase db query --remote --agent no --yes --file \S+$/);
    expect(calls[2]).toContain(
      "supabase db query --remote --agent no --read-only --output-format json",
    );
    expect(calls).toHaveLength(3);

    // The function gets its own secret and nothing else.
    expect(s.read("captured.env").trim().split("\n")).toEqual([`PURGE_SECRET=${PURGE_SECRET}`]);

    // The database gets the function's URL and the same secret under the names the purge job reads.
    const sql = s.read("captured.sql");
    expect(sql).toContain(`'https://${REF}.supabase.co/functions/v1/purge-verifications'`);
    expect(sql).toContain(`'${PURGE_SECRET}'`);
    for (const name of ["purge_url", "purge_secret"]) {
      expect(sql).toContain(`select id into v_id from vault.secrets where name = '${name}'`);
      expect(sql).toContain("vault.create_secret(");
      expect(sql).toContain("vault.update_secret(v_id,");
    }
    expect(sql).not.toMatch(/notify_url|notify_secret|service_role_key|project_url/);
    expect(sql).toMatch(/^do \$\$/m);
    expect(sql).toMatch(/^\$\$;$/m);
  });

  it("never puts the secret on a command line or in the log, and leaves no files behind", () => {
    const s = scratch(["purge-verifications"]);
    const { code, out } = run(script, s.root, { ...s.env, ...good });
    expect(code).toBe(0);
    expect(s.log()).not.toContain(PURGE_SECRET);
    expect(out).not.toContain(PURGE_SECRET);
    expect(existsSync(join(dir, "runner/purge.env"))).toBe(false);
    expect(existsSync(join(dir, "runner/purge-vault.sql"))).toBe(false);
  });

  it.each([
    ["a quote that would break out of the SQL string", `${"a".repeat(32)}'; drop table x; --`],
    ["a newline", `${"a".repeat(32)}\nEVIL=1`],
    ["a space", `${"a".repeat(31)} b`],
    ["31 characters", "a".repeat(31)],
    ["256 characters", "a".repeat(256)],
  ])("fails before changing anything for %s", (_label, secret) => {
    const s = scratch(["purge-verifications"]);
    const { code, out } = run(script, s.root, { ...s.env, PURGE_SECRET: secret });
    expect(code).toBe(1);
    expect(out).toContain("::error title=Purge secret::PURGE_SECRET");
    expect(s.log()).not.toContain("secrets set");
    expect(s.log()).not.toContain("db query");
  });

  it.each([
    ["exactly 32 characters", "a".repeat(32)],
    ["exactly 255 characters", "a".repeat(255)],
    ["openssl rand -hex 32", "ab01".repeat(16)],
  ])("accepts a secret of %s", (_label, secret) => {
    const s = scratch(["purge-verifications"]);
    const { code, out } = run(script, s.root, { ...s.env, PURGE_SECRET: secret });
    expect(code, out).toBe(0);
  });

  it("fails when the Vault entries are not there afterwards", () => {
    const s = scratch(["purge-verifications"]);
    const { code, out } = run(script, s.root, { ...s.env, ...good, STUB_VAULT_COUNT: "1" });
    expect(code).toBe(1);
    expect(out).toContain("expected purge_url and purge_secret in Vault, found 1");
  });

  if (guarded) {
    it("refuses to touch a project that is not staging", () => {
      const s = scratch(["purge-verifications"]);
      const { code } = run(script, s.root, { ...s.env, ...good, STUB_STAGING_OK: "0" });
      expect(code).not.toBe(0);
      expect(s.log()).not.toContain("secrets set");
      expect(s.log()).not.toContain("db query");
    });
  } else {
    it("skips cleanly, with a notice, when PURGE_SECRET is not set in the environment", () => {
      const s = scratch(["purge-verifications"]);
      const { code, out } = run(script, s.root, { ...s.env, PURGE_SECRET: "" });
      expect(code, out).toBe(0);
      expect(out).toContain("::notice title=Purge secret skipped::");
      expect(s.log()).toBe("");
    });
  }
});

describe("deploy-staging.yml: secret handling for notifications", () => {
  it("passes the planning step booleans and a non-secret subject, never the secrets", () => {
    const env = stepEnv("Decide what can run");
    expect(env.NOTIFY_SECRETS_SET).toBe(
      "${{ secrets.NOTIFY_SECRET != '' && secrets.VAPID_PUBLIC_KEY != '' && secrets.VAPID_PRIVATE_KEY != '' }}",
    );
    expect(env.VAPID_SUBJECT).toBe("${{ vars.VAPID_SUBJECT || vars.STAGING_URL }}");
    for (const name of ["NOTIFY_SECRET", "VAPID_PRIVATE_KEY", "VAPID_PUBLIC_KEY"]) {
      expect(env).not.toHaveProperty(name);
    }
  });

  it("gives only the configuration step the secret values", () => {
    const env = stepEnv("Configure notifications on staging (function secrets, Vault)");
    expect(env).toMatchObject({
      NOTIFY_SECRET: "${{ secrets.NOTIFY_SECRET }}",
      VAPID_PUBLIC_KEY: "${{ secrets.VAPID_PUBLIC_KEY }}",
      VAPID_PRIVATE_KEY: "${{ secrets.VAPID_PRIVATE_KEY }}",
    });
    // Not in the job-wide env, where every step (and the web build) would see the private key.
    const jobEnvBlock = workflow.slice(
      workflow.indexOf("    env:\n      SHA:"),
      workflow.indexOf("    steps:"),
    );
    expect(jobEnvBlock).not.toMatch(/NOTIFY_SECRET|VAPID_PRIVATE_KEY|PURGE_SECRET/);
  });

  it("gives the planning step only a boolean for PURGE_SECRET, and only the purge steps the value", () => {
    expect(stepEnv("Decide what can run").PURGE_SECRET_SET).toBe(
      "${{ secrets.PURGE_SECRET != '' }}",
    );
    expect(stepEnv("Decide what can run")).not.toHaveProperty("PURGE_SECRET");
    expect(stepEnv("Configure purge-verifications on staging (function secret, Vault)")).toEqual({
      PURGE_SECRET: "${{ secrets.PURGE_SECRET }}",
    });
    // Not in either job-wide env, where every step (and the web build) would see it.
    const deployJob = releaseWorkflow.slice(
      releaseWorkflow.indexOf("    name: deploy to production"),
    );
    const releaseJobEnv = deployJob.slice(
      deployJob.indexOf("    env:\n"),
      deployJob.indexOf("    steps:"),
    );
    expect(releaseJobEnv).toContain("SUPABASE_PROJECT_REF");
    expect(releaseJobEnv).not.toContain("PURGE_SECRET");
    expect(
      stepLines(
        "Configure purge-verifications in production (function secret, Vault)",
        releaseWorkflow,
      ).join("\n"),
    ).toContain("PURGE_SECRET: ${{ secrets.PURGE_SECRET }}");
  });

  it("builds the web app with the public key only", () => {
    const env = stepEnv("Deploy web to staging (Vercel)");
    expect(env.NEXT_PUBLIC_VAPID_PUBLIC_KEY).toBe("${{ secrets.VAPID_PUBLIC_KEY }}");
    expect(env).not.toHaveProperty("VAPID_PRIVATE_KEY");
  });

  it("runs the notification steps before the web deploy, and the Vault write last of the three", () => {
    const names = [...workflow.matchAll(/^ {6}- name: (.+)$/gm)].map((m) => m[1]);
    const at = (name: string) => names.indexOf(name);
    expect(at("Apply migrations to staging")).toBeLessThan(at("Deploy Edge Functions to staging"));
    expect(at("Deploy Edge Functions to staging")).toBeLessThan(
      at("Configure notifications on staging (function secrets, Vault)"),
    );
    expect(at("Configure notifications on staging (function secrets, Vault)")).toBeLessThan(
      at("Deploy web to staging (Vercel)"),
    );
    expect(at("Check the notify function answers")).toBeLessThan(
      at("Deploy web to staging (Vercel)"),
    );
    // The purge function and its secret exist before the database is told where to post.
    expect(at("Deploy Edge Functions to staging")).toBeLessThan(
      at("Configure purge-verifications on staging (function secret, Vault)"),
    );
    expect(at("Configure purge-verifications on staging (function secret, Vault)")).toBeLessThan(
      at("Check the purge-verifications function answers"),
    );
    expect(at("Check the purge-verifications function answers")).toBeLessThan(
      at("Deploy web to staging (Vercel)"),
    );
  });

  it("keeps the rollback, smoke and failure-issue steps", () => {
    for (const step of [
      "Remember the current staging deployment (for rollback)",
      "Smoke tests against the new deployment",
      "Revert staging web to the previous deployment",
      "Open an issue with the run link",
    ]) {
      expect(workflow, step).toContain(`- name: ${step}`);
    }
    expect(stepField("Revert staging web to the previous deployment", "if")).toContain(
      "steps.web.outcome == 'success'",
    );
  });
});

describeWithBash("release.yml: Edge Functions in production", () => {
  const release = runScript("Apply migrations and deploy Edge Functions", releaseWorkflow);
  const rollback = runScript("Redeploy Edge Functions from the tag", releaseWorkflow);

  it("applies migrations, then deploys each function by name, the database-called ones without a JWT check", () => {
    const s = scratch([
      "_shared",
      "_scripts",
      "notify",
      "other",
      "purge-verifications",
      "no-entrypoint",
    ]);
    const { code, out } = run(release, s.root, s.env);
    expect(code, out).toBe(0);
    expect(s.log().trim().split("\n")).toEqual([
      `supabase link --project-ref ${REF}`,
      "supabase db push --remote --yes",
      `supabase functions deploy notify --use-api --yes --no-verify-jwt --remote=${REF}`,
      `supabase functions deploy other --use-api --yes --remote=${REF}`,
      `supabase functions deploy purge-verifications --use-api --yes --no-verify-jwt --remote=${REF}`,
    ]);
  });

  it("deploys nothing when there are only shared folders", () => {
    const s = scratch(["_shared", "_scripts"]);
    expect(run(release, s.root, s.env).code).toBe(0);
    expect(s.log()).not.toContain("functions deploy");
  });

  it("stops the release when a function fails to deploy", () => {
    const s = scratch(["notify"]);
    writeFileSync(join(dir, ".github/scripts/supabase.sh"), "#!/usr/bin/env bash\nexit 9\n");
    expect(run(release, s.root, s.env).code).toBe(9);
  });

  it("redeploys from the tag the same way, and says so when the tag has no functions", () => {
    const s = scratch(["_shared", "notify", "other", "purge-verifications"]);
    const { code, out } = run(rollback, s.root, { ...s.env, TAG: "v1.2.3" });
    expect(code, out).toBe(0);
    expect(s.log().trim().split("\n")).toEqual([
      `supabase functions deploy notify --use-api --yes --no-verify-jwt --remote=${REF}`,
      `supabase functions deploy other --use-api --yes --remote=${REF}`,
      `supabase functions deploy purge-verifications --use-api --yes --no-verify-jwt --remote=${REF}`,
    ]);

    const none = scratch(["_shared"]);
    const result = run(rollback, none.root, { ...none.env, TAG: "v1.0.0" });
    expect(result.code).toBe(0);
    expect(result.out).toContain("No Edge Functions in v1.0.0");
    expect(none.log()).toBe("");
  });

  it("checks that notify answers on its own before the web deploy, and again after a rollback", () => {
    const names = [...releaseWorkflow.matchAll(/^ {6}- name: (.+)$/gm)].map((m) => m[1]);
    const at = (name: string, nth: number) =>
      names.flatMap((n, i) => (n === name ? [i] : []))[nth] ?? -1;
    const deploy = at("Apply migrations and deploy Edge Functions", 0);
    const purge = at("Configure purge-verifications in production (function secret, Vault)", 0);
    const check = at("Check the notify function answers", 0);
    const web = at("Build and stage the production deployment (no domain yet)", 0);
    expect(deploy).toBeGreaterThan(-1);
    // Function and secret exist before the database is told where to post; both checks come before the web deploy.
    expect(purge).toBe(deploy + 1);
    expect(check).toBe(purge + 1);
    expect(at("Check the purge-verifications function answers", 0)).toBe(check + 1);
    expect(at("Check the purge-verifications function answers", 0)).toBeLessThan(web);
    expect(at("Check the notify function answers", 1)).toBe(
      at("Redeploy Edge Functions from the tag", 0) + 1,
    );
    expect(at("Check the purge-verifications function answers", 1)).toBe(
      at("Check the notify function answers", 1) + 1,
    );
    for (const nth of [0, 1]) {
      expect(stepField("Check the notify function answers", "if", releaseWorkflow, nth)).toBe(
        "hashFiles('supabase/functions/notify/index.ts') != ''",
      );
      expect(
        stepField("Check the purge-verifications function answers", "if", releaseWorkflow, nth),
      ).toBe("hashFiles('supabase/functions/purge-verifications/index.ts') != ''");
    }
  });
});

describe("deploy-staging.yml: secret shapes", () => {
  const shape = (name: string) => {
    const match = new RegExp(`${name}='([^']+)'`).exec(workflow);
    expect(match, `${name} is defined in the configure step`).not.toBeNull();
    return new RegExp(match![1]!);
  };

  it("accepts exactly what `pnpm vapid:generate` prints, so a fresh key pair always passes", async () => {
    for (let i = 0; i < 5; i++) {
      const keys = await generateVapidKeys();
      expect(keys.publicKey).toMatch(shape("public_shape"));
      expect(keys.privateKey).toMatch(shape("private_shape"));
    }
  });

  it("accepts `openssl rand -hex 32` and rejects anything shorter for NOTIFY_SECRET", () => {
    expect("a".repeat(64)).toMatch(shape("secret_shape"));
    expect("a".repeat(31)).not.toMatch(shape("secret_shape"));
  });
});

describe("workflows: Supabase CLI 3.6 flags", () => {
  const files = ["deploy-staging.yml", "release.yml", "ci.yml", "infra.yml", "lighthouse.yml"];

  it("never passes --project-ref to `functions deploy` (it does not exist; the flag is --remote)", () => {
    for (const file of files) {
      const text = readWorkflow(file);
      for (const line of text.split("\n")) {
        if (line.includes("functions deploy") && !line.trim().startsWith("#")) {
          expect(line, `${file}: ${line.trim()}`).not.toContain("--project-ref");
          expect(line, `${file}: ${line.trim()}`).toContain("--remote=");
        }
      }
    }
  });

  it("deploys every function with --yes (hosted changes refuse to run without it)", () => {
    for (const file of ["deploy-staging.yml", "release.yml"]) {
      const text = readWorkflow(file);
      expect(text.match(/flags=\(--use-api --yes\)/g)?.length, file).toBeGreaterThan(0);
      expect(text, file).toContain("notify|purge-verifications) flags+=(--no-verify-jwt)");
    }
  });
});
