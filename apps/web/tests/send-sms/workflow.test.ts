// Dry run of the Send SMS hook steps in deploy-staging.yml and release.yml: each step's real `run:` script
// is taken out of the YAML and executed with bash against stubs of the Supabase CLI, node and curl (same
// method as tests/notify/workflow.test.ts). Nothing is deployed and nothing talks to Supabase.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { SECRET } from "./fixtures";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (file: string) =>
  readFileSync(join(repoRoot, ".github/workflows", file), "utf8").replaceAll("\r\n", "\n");
const staging = read("deploy-staging.yml");
const release = read("release.yml");

/** The step's text, from its name to the next step (steps are indented by six spaces). */
function step(source: string, name: string, nth = 0): string {
  const parts = source.split(/^ {6}- /m).filter((part) => part.startsWith(`name: ${name}\n`));
  expect(parts.length, `step "${name}" #${nth} exists`).toBeGreaterThan(nth);
  return parts[nth]!;
}

function script(source: string, name: string, nth = 0): string {
  const body = step(source, name, nth).split(/^ {8}run: \|\n/m)[1];
  expect(body, `step "${name}" has a run: | block`).toBeDefined();
  const lines = body!.split("\n");
  const end = lines.findIndex((line) => line !== "" && !line.startsWith("          "));
  return lines
    .slice(0, end === -1 ? undefined : end)
    .map((line) => line.slice(10))
    .join("\n");
}

const names = (source: string) =>
  [...source.matchAll(/^ {6}- name: (.+)$/gm)].map((match) => match[1]!);

const bash = spawnSync("bash", ["-c", "echo ok"], { encoding: "utf8" });
const describeWithBash = bash.stdout?.trim() === "ok" ? describe : describe.skip;

const REF = "abcdefghijklmnopqrst";
let dir = "";
afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));

/** Runs a step's script the way GitHub does (`bash -e`), with stubs recording what it was asked to do. */
function run(source: string, env: Record<string, string> = {}, stubs = "") {
  dir = mkdtempSync(join(tmpdir(), "mahol-sms-wf-"));
  mkdirSync(join(dir, ".github/scripts"), { recursive: true });
  mkdirSync(join(dir, "runner"));
  writeFileSync(
    join(dir, ".github/scripts/supabase.sh"),
    '#!/usr/bin/env bash\necho "supabase $*" >> log.txt\ncp "$4" captured.env\n',
    { mode: 0o755 },
  );
  const defaults = [
    'node() { echo "node $*" >> log.txt; echo "${STUB_NODE_OUT:-}"; return "${STUB_NODE_CODE:-0}"; }',
    'curl() { echo "curl $*" >> log.txt; printf "%s\\n%s" "$STUB_BODY" "$STUB_CODE"; }',
    "sleep() { :; }",
  ].join("\n");
  const result = spawnSync("bash", ["-e", "-c", `${defaults}\n${stubs}\n${source}`], {
    cwd: dir,
    env: {
      PATH: process.env.PATH ?? "",
      SYSTEMROOT: process.env.SYSTEMROOT ?? "",
      NODE_ENV: "test",
      SUPABASE_PROJECT_REF: REF,
      RUNNER_TEMP: "runner",
      GITHUB_STEP_SUMMARY: "summary.md",
      ...env,
    },
    encoding: "utf8",
  });
  const file = (name: string) =>
    existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : "";
  return { code: result.status, out: `${result.stdout}${result.stderr}`, file };
}

describeWithBash.each([
  {
    file: "deploy-staging.yml",
    source: staging,
    name: "Configure send-sms on staging (function secrets)",
    guard: "node scripts/supabase/hosted-auth-config.mjs --env staging --check-project",
  },
  {
    file: "release.yml",
    source: release,
    name: "Configure send-sms in production (function secrets)",
    guard: "node scripts/supabase/release-send-sms-hook.mjs --dry-run",
  },
])("$file: function secrets", ({ source, name, guard }) => {
  const good = { SEND_SMS_HOOK_SECRET: SECRET, SMS_PROVIDER: "someprovider" };

  it("checks the project first, then sets both secrets through a file it removes", () => {
    const { code, out, file } = run(script(source, name), good);
    expect(code, out).toBe(0);
    expect(file("log.txt").trim().split("\n")).toEqual([
      guard,
      `supabase secrets set --env-file runner/send-sms.env --remote=${REF} --yes`,
    ]);
    expect(file("captured.env")).toBe(
      `SEND_SMS_HOOK_SECRET=${SECRET}\nSMS_PROVIDER=someprovider\n`,
    );
    expect(file("runner/send-sms.env")).toBe("");
    for (const text of [out, file("log.txt"), file("summary.md")])
      expect(text).not.toContain(SECRET);
  });

  it("sets nothing when the guard refuses", () => {
    const { code, file } = run(script(source, name), { ...good, STUB_NODE_CODE: "2" });
    expect(code).not.toBe(0);
    expect(file("log.txt")).not.toContain("secrets set");
  });
});

describeWithBash("deploy-staging.yml: Send SMS hook", () => {
  const configure = script(staging, "Configure send-sms on staging (function secrets)");

  it.each([
    ["an empty secret", { SEND_SMS_HOOK_SECRET: "" }],
    ["a secret without its prefix", { SEND_SMS_HOOK_SECRET: SECRET.slice("v1,".length) }],
    ["a truncated secret", { SEND_SMS_HOOK_SECRET: "v1,whsec_abcd" }],
    ["a second line", { SEND_SMS_HOOK_SECRET: `${SECRET}\nSMS_PROVIDER=test` }],
    ["the test adapter", { SMS_PROVIDER: "test" }],
    ["no adapter", { SMS_PROVIDER: "" }],
  ])("refuses %s before setting anything, without printing it", (_label, bad) => {
    const env = { SEND_SMS_HOOK_SECRET: SECRET, SMS_PROVIDER: "disabled", ...bad };
    const { code, out, file } = run(configure, env);
    expect(code).toBe(1);
    expect(out).toContain("::error title=Send SMS hook::");
    if (env.SEND_SMS_HOOK_SECRET) expect(out).not.toContain(env.SEND_SMS_HOOK_SECRET);
    expect(file("log.txt")).not.toContain("secrets set");
  });

  it("plans the hook only when the function and its secret are there", () => {
    const plan = (set: string, ref = REF) => {
      const planning = [
        'GITHUB_OUTPUT="$PWD/output.txt"',
        `cd "${repoRoot.replaceAll("\\", "/")}"`,
        script(staging, "Decide what can run"),
      ].join("\n");
      const result = run(planning, {
        SUPABASE_ACCESS_TOKEN: "t",
        SUPABASE_DB_PASSWORD: "p",
        SUPABASE_PROJECT_REF: ref,
        SEND_SMS_SECRET_SET: set,
      });
      expect(result.code, result.out).toBe(0);
      return result.out + result.file("output.txt");
    };
    expect(plan("true")).toContain("sms_hook=true");
    expect(plan("false")).toContain("sms_hook=false");
    expect(plan("false")).toContain("::notice title=Send SMS hook skipped::");
    expect(plan("true", "")).toContain("sms_hook=false");
  });

  it("points Auth at the hook only after migrations, the function, its secret and its answer, before the web", () => {
    const order = names(staging);
    const at = (name: string) => {
      expect(order).toContain(name);
      return order.indexOf(name);
    };
    const wanted = [
      "Apply migrations to staging",
      "Deploy Edge Functions to staging",
      "Configure send-sms on staging (function secrets)",
      "Check the send-sms function answers",
      "Apply staging Auth config",
      "Check that direct OTP calls are refused (staging)",
      "Deploy web to staging (Vercel)",
    ].map(at);
    expect(wanted).toEqual([...wanted].sort((a, b) => a - b));
  });

  it("gives the hook secret to the two steps that need it, and only a boolean to the planning step", () => {
    const users = names(staging).filter((name) =>
      /secrets\.SEND_SMS_HOOK_SECRET(?! != '')/.test(step(staging, name)),
    );
    expect(users).toEqual([
      "Configure send-sms on staging (function secrets)",
      "Apply staging Auth config",
    ]);
    expect(step(staging, "Configure send-sms on staging (function secrets)")).toContain(
      "vars.SMS_PROVIDER || 'disabled'",
    );
  });

  it("passes only when the direct-call check does, and puts its report in the summary", () => {
    const check = script(staging, "Check that direct OTP calls are refused (staging)");
    for (const [stub, code] of [
      ["0", 0],
      ["1", 1],
      // Auth's rate limit answered first: not a pass.
      ["3", 3],
    ] as const) {
      const result = run(check, { STUB_NODE_CODE: stub, STUB_NODE_OUT: "the report" });
      expect(result.code).toBe(code);
      expect(result.out.includes("::error title=Direct OTP check not proven::")).toBe(stub === "3");
      expect(result.file("summary.md")).toContain("the report");
      expect(result.file("log.txt")).toContain("check-send-sms-gate.mjs --env staging");
    }
  });
});

describe("deploy-staging.yml: Auth's hourly SMS limit", () => {
  it("goes back down right after the direct-call check fails, whatever its exit code", () => {
    const order = names(staging);
    const check = "Check that direct OTP calls are refused (staging)";
    const lower = "Put Auth's low hourly SMS limit back (staging)";
    expect(order.indexOf(lower)).toBe(order.indexOf(check) + 1);
    expect(step(staging, check)).toContain("        id: direct_otp\n");
    expect(step(staging, lower)).toContain(
      "        if: failure() && steps.direct_otp.outcome == 'failure'\n",
    );
    expect(step(staging, lower)).toContain(
      "run: node scripts/supabase/hosted-auth-config.mjs --env staging --low-sms-limit\n",
    );
  });
});

describeWithBash("release.yml: Send SMS hook", () => {
  const rollbackAt = release.indexOf("\n  rollback:\n");
  const deployJob = release.slice(release.indexOf("\n  deploy:\n"), rollbackAt);
  const rollbackJob = release.slice(rollbackAt);
  const hookSteps = [
    "Configure send-sms in production (function secrets)",
    "Check that send-sms refuses a number without an allowance",
    "Point production Auth at the send-sms function",
    "Check the Send SMS hook in production",
  ];
  const webBack = "Roll production web back to the previous deployment";
  const hookOff = "Turn the Send SMS hook off (before the web goes back)";
  const inOrder = (source: string, wanted: string[]) => {
    const order = names(source);
    for (const name of wanted) expect(order).toContain(name);
    expect(order.filter((name) => wanted.includes(name))).toEqual(wanted);
  };

  it("touches the hook only after the web that writes allowances is live, and before the watch", () => {
    inOrder(deployJob, [
      "Decide whether this release turns the Send SMS hook on",
      "Check the Send SMS hook settings",
      "Check that nobody can sign up past our rules",
      "Create the tag",
      "Apply migrations and deploy Edge Functions",
      "Check the send-sms function answers",
      "Smoke tests against the staged deployment (read-only)",
      "Promote to production domains",
      ...hookSteps,
      "Watch production for 15 minutes",
      hookOff,
      webBack,
    ]);
  });

  it("checks production's sign-up settings in every release", () => {
    const text = step(deployJob, "Check that nobody can sign up past our rules");
    expect(text).toContain("run: node scripts/supabase/check-production-auth.mjs\n");
    expect(text).not.toContain("if:");
  });

  it("skips every hook step unless SEND_SMS_HOOK is exactly `on`, with a notice", () => {
    for (const name of ["Check the Send SMS hook settings", ...hookSteps]) {
      expect(step(deployJob, name)).toContain("        if: steps.sms.outputs.hook == 'true'\n");
    }
    const name = "Decide whether this release turns the Send SMS hook on";
    expect(step(deployJob, name)).toContain("SEND_SMS_HOOK: ${{ vars.SEND_SMS_HOOK }}");
    const decide = (value: string) => {
      const env = { SEND_SMS_HOOK: value, GITHUB_OUTPUT: "output.txt" };
      const result = run(script(deployJob, name), env);
      expect(result.code, result.out).toBe(0);
      return { output: result.file("output.txt"), out: result.out };
    };
    expect(decide("on")).toEqual({ output: "hook=true\n", out: "" });
    for (const value of ["", "off", "ON", "true", "on "]) {
      const { output, out } = decide(value);
      expect(output).toBe("hook=false\n");
      expect(out).toContain("::notice title=Send SMS hook skipped::");
    }
  });

  it("needs no hook setting in a step that always runs", () => {
    const users = names(release).filter((name) =>
      /(secrets\.SEND_SMS_HOOK_SECRET|vars\.SMS_PROVIDER)/.test(step(release, name)),
    );
    expect(users).toEqual(["Check the Send SMS hook settings", ...hookSteps]);
    expect(release).not.toContain("vars.SMS_PROVIDER ||");
    // The staging script, which sets test numbers, never runs here.
    expect(release).not.toMatch(/run:.*hosted-auth-config/);
  });

  it("checks the function before Auth uses it, then the settings too, and lets no failure pass", () => {
    const gate = "node scripts/supabase/check-send-sms-gate.mjs --env production";
    expect(step(deployJob, hookSteps[1]!)).toContain(`run: ${gate} --function-only\n`);
    expect(step(deployJob, hookSteps[3]!)).toContain(`run: ${gate}\n`);
    expect(deployJob).not.toContain("continue-on-error");
    expect(deployJob).not.toContain("--env staging");
  });

  it("turns the hook off before a failed release puts the previous web back", () => {
    const off = step(deployJob, hookOff);
    expect(off).toContain("run: node scripts/supabase/release-send-sms-hook.mjs --off\n");
    expect(off).toContain(
      "if: failure() && steps.promote.outcome == 'success' && steps.sms.outputs.hook == 'true'\n",
    );
    expect(step(deployJob, webBack)).toContain(
      "if: failure() && steps.promote.outcome == 'success'\n",
    );
  });

  it("turns the hook off first in a rollback, with main's script and not the tag's", () => {
    const off = "Turn the Send SMS hook off";
    inOrder(rollbackJob, [
      off,
      "Redeploy Edge Functions from the tag",
      "Return production web to the deployment built for the tag",
    ]);
    expect(step(rollbackJob, off)).toContain(
      "run: node scripts/supabase/release-send-sms-hook.mjs --off\n",
    );
    expect(step(rollbackJob, off)).not.toContain("if:");
    const before = rollbackJob.slice(0, rollbackJob.indexOf(`- name: ${off}\n`));
    expect(before.match(/uses: actions\/checkout/g)).toHaveLength(1);
    expect(before).not.toContain("ref:");
  });
});

describeWithBash("Check the send-sms function answers", () => {
  const all = [
    script(staging, "Check the send-sms function answers"),
    script(release, "Check the send-sms function answers", 0),
    script(release, "Check the send-sms function answers", 1),
  ];

  it("is the same in every workflow that deploys the function, and every deploy skips the JWT check", () => {
    expect(new Set(all.map((text) => text.trim())).size).toBe(1);
    const deploys = `${staging}${release}`.match(/case "\$name" in \S+\) flags.*$/gm) ?? [];
    expect(deploys).toHaveLength(3);
    for (const line of deploys) {
      expect(line).toContain("send-sms|notify|purge-verifications) flags+=(--no-verify-jwt)");
    }
  });

  it.each([
    ["the function refuses the unsigned call", '{"error":"unauthorized"}', "401", 0],
    ["the function has no secret yet", '{"error":"not_configured"}', "500", 0],
    [
      "the gateway answers instead",
      '{"code":401,"message":"Missing authorization header"}',
      "401",
      1,
    ],
    ["nothing answers", "", "000", 1],
  ])("when %s", (_label, body, status, code) => {
    expect(run(all[0]!, { STUB_BODY: body, STUB_CODE: status }).code).toBe(code);
  });
});

describeWithBash("deploy-staging.yml: the web app's server key", () => {
  const name = "Check the web app's server key";
  const keys = {
    SECRET_KEY: "fake-secret-key",
    SERVICE_ROLE_KEY: "fake-service-key",
    GITHUB_OUTPUT: "output",
  };
  /** curl that accepts only the key named in GOOD, which it reads from the headers on stdin. */
  const stub =
    'curl() { local headers; headers="$(cat)"; echo "curl $*" >> log.txt; ' +
    'if [ -n "$GOOD" ] && [[ "$headers" == *"Bearer $GOOD"* ]]; then printf 200; else printf "${DENY:-401}"; fi; }';
  const check = (env: Record<string, string>) => {
    const result = run(script(staging, name), { ...keys, ...env }, stub);
    for (const text of [result.out, result.file("log.txt"), result.file("output")])
      expect(text).not.toMatch(/fake-(secret|service)-key/);
    return result;
  };

  it("uses the secret key when the database accepts it", () => {
    const { code, out, file } = check({ GOOD: "fake-secret-key" });
    expect(code, out).toBe(0);
    expect(file("output")).toBe("name=SUPABASE_SECRET_KEY\n");
    expect(out).not.toContain("::warning");
  });

  it.each(["fake-secret-key-masked", ""])(
    "falls back with a warning (stored value: %j)",
    (value) => {
      const { code, out, file } = check({ SECRET_KEY: value, GOOD: "fake-service-key" });
      expect(code, out).toBe(0);
      expect(file("output")).toBe("name=SUPABASE_SERVICE_ROLE_KEY\n");
      expect(out).toContain("::warning title=SUPABASE_SECRET_KEY refused");
    },
  );

  it.each(["000", "503"])("an answer of %s is no reason to fall back", (status) => {
    const { code, out, file } = check({ GOOD: "fake-service-key", DENY: status });
    expect(code).toBe(1);
    expect(file("output")).toBe("");
    expect(out).toContain("::error title=Server key not checked");
  });

  it("stops the deploy when neither key works, before the web is deployed", () => {
    const { code, out, file } = check({ GOOD: "" });
    expect(code).toBe(1);
    expect(file("output")).toBe("");
    expect(out).toContain("::error title=No working server key");
    const order = names(staging);
    expect(order.indexOf(name)).toBeLessThan(order.indexOf("Deploy web to staging (Vercel)"));
    expect(step(staging, "Deploy web to staging (Vercel)")).toContain(
      "steps.server_key.outputs.name",
    );
  });
});
