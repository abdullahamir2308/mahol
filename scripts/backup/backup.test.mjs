// Tests for our own backup: the shell scripts run with bash against stubbed tools, and the two workflows'
// gating together with release.yml's real question (check-production-project.mjs). No network, no database.
// The whole chain against a real database is the restore drill (docs/runbooks/restore.md).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { run as productionCheck } from "../supabase/check-production-project.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const workflow = (name) =>
  readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8").replaceAll(
    "\r\n",
    "\n",
  );
const PASSWORD = "not-a-real-password-for-tests";
const RECIPIENT = `age1${"q".repeat(58)}`;
const temps = [];
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), "mahol-backup-"));
  temps.push(dir);
  for (const name of ["work", "bin", "scripts"]) mkdirSync(join(dir, name));
  for (const file of readdirSync(HERE).filter((name) => name.endsWith(".sh"))) {
    writeFileSync(
      join(dir, "scripts", file),
      readFileSync(join(HERE, file), "utf8").replaceAll("\r\n", "\n"),
    );
  }
  return dir;
}

function bash(dir, script, env) {
  const result = spawnSync("bash", ["-c", script, "./scripts/backup.sh"], {
    cwd: dir,
    env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT ?? "", ...env },
    encoding: "utf8",
  });
  return { code: result.status, out: result.stdout + result.stderr };
}

const TABLES = [
  "auth.users",
  "auth.identities",
  "public.profiles",
  "public.app_settings",
  "private.phone_blocks",
];

// Stand-ins for the tools. Behaviour is switched with STUB_* variables; every call is noted in calls.txt.
const STUBS = `
note() { echo "$*" >>"$CALLS"; }
psql() {
  out=""; query=""
  while [ $# -gt 0 ]; do
    case "$1" in -o) out=$2; shift ;; -c) query=$2; shift ;; esac; shift
  done
  case "$query" in
    *has_table_privilege*) echo storage.buckets_vectors ;;
    *schema_migrations*) echo 20261229100000 >"$out" ;;
    *cron.job*) echo "select cron.schedule('a', '* * * * *', 'select 1');" >"$out" ;;
    *vault*) printf '%s' "\${STUB_KEY-abc123}" >"$out" ;;
  esac
}
pg_dump() {
  note "pg_dump $*"
  [ -z "\${STUB_DUMP_FAILS:-}" ] || return 1
  : >data.sql
  for table in ${TABLES.join(" ")}; do
    [ "$table" = "\${STUB_MISSING_TABLE:-}" ] || printf 'COPY %s (id) FROM stdin;\\n1\\n\\\\.\\n' "$table" >>data.sql
  done
}
age() { note "age $*"; cat >/dev/null; echo ENCRYPTED; }
rclone() {
  note "rclone $*"
  case "$1" in
    copyto) [ -z "\${STUB_UPLOAD_FAILS:-}" ] || return 1; cp "$2" stored.age ;;
    lsl) echo "\${STUB_STORED_SIZE:-$(wc -c <stored.age 2>/dev/null || wc -c <"$OLDDIR/stored.age")} x" ;;
  esac
}
curl() { eval "note curl \\\${$#}"; }
`;

function backup(env = {}) {
  const dir = scratch();
  // The script changes directory, so the stubs get absolute paths as bash sees them.
  const script = `export CALLS="$PWD/calls.txt" OLDDIR="$PWD"; : >"$CALLS"
${STUBS.replaceAll('cp "$2" stored.age', 'cp "$2" "$OLDDIR/stored.age"').replaceAll("<stored.age", '<"$OLDDIR/stored.age"')}
. ./scripts/backup.sh`;
  const result = bash(dir, script, {
    PGHOST: "pooler.example.test",
    PGUSER: "postgres.ref",
    PGPASSWORD: PASSWORD,
    BACKUP_AGE_RECIPIENT: RECIPIENT,
    BACKUP_DEST: "r2:bucket",
    BACKUP_HEARTBEAT_URL: "https://beat.example.test/h",
    BACKUP_MIN_BYTES: "10",
    BACKUP_WORK: "work",
    ...env,
  });
  const calls = readFileSync(join(dir, "calls.txt"), "utf8");
  assert.ok(
    !(result.out + calls).includes(PASSWORD),
    "the password is never printed or passed as an argument",
  );
  assert.deepEqual(readdirSync(join(dir, "work")), [], "no plaintext is left behind");
  return { ...result, calls };
}

describe("backup.sh", () => {
  it("stores the encrypted file, keeps about seven days and reports to the heartbeat", () => {
    const { code, out, calls } = backup();
    assert.equal(code, 0, out);
    assert.match(out, /Stored mahol-\d{8}T\d{6}Z\.tar\.gz\.age \(\d+ bytes, encrypted\)/);
    assert.match(calls, /age -r age1q+\n/);
    assert.match(calls, /rclone copyto \S+backup\.age r2:bucket\/db\/mahol-/);
    assert.match(calls, /rclone delete --min-age 156h r2:bucket\/db\n/);
    assert.match(calls, /curl https:\/\/beat\.example\.test\/h\n/);
    assert.match(calls, /pg_dump .*--exclude-table=storage\.buckets_vectors/);
    for (const part of [
      "--schema=auth",
      "--schema=public",
      "--schema=private",
      "--schema=storage",
    ]) {
      assert.ok(calls.includes(part), part);
    }
  });

  const failures = {
    "a setting is missing": [{ PGPASSWORD: "" }, /missing settings: PGPASSWORD/],
    "the key is not a public key": [
      { BACKUP_AGE_RECIPIENT: "AGE-SECRET-KEY-1X" },
      /not an age public key/,
    ],
    "pg_dump fails": [{ STUB_DUMP_FAILS: "1" }, /pg_dump failed/],
    "the dump is too small": [{ BACKUP_MIN_BYTES: "1000000" }, /too small/],
    "a table is missing": [{ STUB_MISSING_TABLE: "auth.users" }, /no table auth\.users/],
    "the Vault key is missing": [{ STUB_KEY: "" }, /no phone_hash_key/],
    "the upload fails": [{ STUB_UPLOAD_FAILS: "1" }, /upload failed/],
    "the stored file is short": [{ STUB_STORED_SIZE: "3" }, /has 3 bytes instead of/],
  };
  for (const [name, [env, message]] of Object.entries(failures)) {
    it(`fails, prunes nothing and never reports success when ${name}`, () => {
      const { code, out, calls } = backup(env);
      assert.equal(code, 1, out);
      assert.match(out, message);
      assert.doesNotMatch(calls, /rclone delete/);
      assert.doesNotMatch(calls, /curl https:\/\/beat\.example\.test\/h\n/);
      if (!("BACKUP_AGE_RECIPIENT" in env) || env.BACKUP_AGE_RECIPIENT) {
        assert.match(calls, /curl https:\/\/beat\.example\.test\/h\/fail\n/);
      }
    });
  }
});

const HOSTED = {
  BACKUP_AGE_RECIPIENT: RECIPIENT,
  BACKUP_R2_BUCKET: "bucket",
  BACKUP_PG_HOST: "pooler.example.test",
  BACKUP_PROJECT_REF: "abcdefghijklmnopqrst",
  SUPABASE_DB_PASSWORD: PASSWORD,
  BACKUP_R2_ENDPOINT: "https://r2.example.test",
  BACKUP_R2_ACCESS_KEY_ID: "fake-id",
  BACKUP_R2_SECRET_ACCESS_KEY: "fake-r2-secret",
};

function hosted(env) {
  const dir = scratch();
  writeFileSync(
    join(dir, "bin/docker"),
    '#!/usr/bin/env bash\necho "$*" >docker.txt\necho "$PGUSER $BACKUP_DEST $PGPORT" >env.txt\n',
  );
  chmodSync(join(dir, "bin/docker"), 0o755);
  const result = bash(dir, 'PATH="$PWD/bin:$PATH" bash ./scripts/run-hosted.sh backup.sh', env);
  const read = (name) => {
    try {
      return readFileSync(join(dir, name), "utf8");
    } catch {
      return "";
    }
  };
  return { ...result, docker: read("docker.txt"), env: read("env.txt") };
}

describe("run-hosted.sh", () => {
  it("hands settings to the container by name, through the session pooler, with plaintext in memory", () => {
    const { code, out, docker, env } = hosted(HOSTED);
    assert.equal(code, 0, out);
    assert.match(
      docker,
      /^run --rm --tmpfs \/work .*-e PGPASSWORD .* mahol-backup \/opt\/backup\/backup\.sh/,
    );
    assert.ok(
      !docker.includes(PASSWORD) && !docker.includes("fake-r2-secret"),
      "no value on the command line",
    );
    assert.equal(env, "postgres.abcdefghijklmnopqrst r2:bucket 5432\n");
  });

  it("names what is missing and starts nothing", () => {
    const { code, out, docker } = hosted({
      ...HOSTED,
      SUPABASE_DB_PASSWORD: "",
      BACKUP_R2_ENDPOINT: "",
    });
    assert.equal(code, 1);
    assert.match(out, /missing settings: SUPABASE_DB_PASSWORD BACKUP_R2_ENDPOINT/);
    assert.equal(docker, "");
  });
});

// GitHub's rule: a job whose `if` is false is skipped, and a run with only skipped jobs concludes "skipped".
function jobRuns(file, event, vars) {
  const source = workflow(file);
  assert.equal(source.split("\n").filter((line) => /^ {2}[\w-]+:$/.test(line)).length >= 1, true);
  const jobs = source.slice(source.indexOf("\njobs:\n"));
  assert.equal(
    jobs.match(/^ {2}[\w-]+:$/gm).length,
    1,
    "one job only, or a skipped backup could end green",
  );
  const condition = jobs.match(/^ {4}if: (.+)$/m)[1];
  const js = condition
    .replaceAll("github.event_name", JSON.stringify(event))
    .replace(/vars\.(\w+)/g, (_, name) => JSON.stringify(vars[name] ?? ""));
  return new Function(`return ${js};`)();
}

const NOW = Date.parse("2027-01-10T12:00:00Z");

/** release.yml's question, with GitHub answering for the given runs of backup.yml the way status=success does. */
async function release(runs) {
  const fetchImpl = async (url) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith("/backup.yml/runs")) {
      assert.equal(searchParams.get("status"), "success");
      return Response.json({ workflow_runs: runs.filter((r) => r.conclusion === "success") });
    }
    if (pathname.endsWith("/read-only"))
      return Response.json([{ accounts: 5, seeded: false }], { status: 201 });
    if (pathname.includes("/organizations/")) return Response.json({ plan: "free" });
    return Response.json({
      name: "mahol-prod",
      status: "ACTIVE_HEALTHY",
      organization_slug: "org",
    });
  };
  return productionCheck({
    env: {
      SUPABASE_ACCESS_TOKEN: "fake",
      SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
      SUPABASE_PLAN: "free",
      TAG: "v0.2.0",
    },
    fetchImpl,
    stdout: () => {},
    stderr: () => {},
    now: NOW,
    sleep: async () => {},
    writeSummary: () => {},
  });
}
const ran = (conclusion) => [
  { conclusion, run_started_at: new Date(NOW - 3600_000).toISOString() },
];

describe("backup.yml and the release check", () => {
  it("nothing set up: the nightly run is skipped, not red, and a release does not take it for a backup", async () => {
    assert.equal(jobRuns("backup.yml", "schedule", {}), false);
    assert.equal(jobRuns("deletion-ledger.yml", "schedule", {}), false);
    assert.match(workflow("backup.yml"), /'Backup NOT set up: nothing stored'/);
    assert.equal(await release(ran("skipped")), 1);
  });

  it("production mode: any one setting, or a run by hand, runs the job, which fails when nothing is stored", async () => {
    for (const name of [
      "BACKUP_AGE_RECIPIENT",
      "BACKUP_R2_BUCKET",
      "BACKUP_PG_HOST",
      "BACKUP_PROJECT_REF",
    ]) {
      assert.equal(jobRuns("backup.yml", "schedule", { [name]: "x" }), true, name);
    }
    assert.equal(jobRuns("backup.yml", "workflow_dispatch", {}), true);
    assert.equal(hosted({ BACKUP_R2_BUCKET: "bucket" }).code, 1);
    assert.equal(await release(ran("failure")), 1);
  });

  it("only a stored backup lets a release through", async () => {
    assert.equal(await release(ran("success")), 0);
  });

  it("the workflow has no step that could hide a failure or publish data", () => {
    for (const file of ["backup.yml", "deletion-ledger.yml"]) {
      const source = workflow(file);
      assert.doesNotMatch(
        source,
        /continue-on-error|upload-artifact|actions\/cache|GITHUB_STEP_SUMMARY/,
        file,
      );
      assert.match(source, /environment: backup/, file);
    }
  });
});
