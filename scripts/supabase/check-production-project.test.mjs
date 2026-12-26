// Unit tests for check-production-project.mjs. fetch is mocked: no network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { run } from "./check-production-project.mjs";

const REF = "abcdefghijklmnopqrst";
const TOKEN = "fake-access-token-for-unit-tests";
const GH_TOKEN = "fake-github-token-for-unit-tests";
const NOW = Date.parse("2027-01-10T12:00:00Z");
const hoursAgo = (hours) => new Date(NOW - hours * 60 * 60 * 1000).toISOString();

async function check({
  status = "ACTIVE_HEALTHY",
  name = "mahol-prod",
  plan = "free",
  realPlan = plan,
  state = { accounts: 12, seeded: false },
  ownRun,
  backupStatus = 200,
  backups = [],
  physical,
  tags = [],
  backupRef = REF,
  branchPolicy = { custom_branch_policies: true },
} = {}) {
  const lines = [];
  const calls = [];
  let summary = "";
  const fetchImpl = async (url, init = {}) => {
    const { pathname } = new URL(url);
    calls.push(`${init.method ?? "GET"} ${pathname}`);
    if (pathname.includes("/matching-refs/")) {
      return Response.json(tags.map((tag) => ({ ref: `refs/tags/${tag}` })));
    }
    if (pathname.endsWith("/deployment-branch-policies")) {
      return Response.json({ branch_policies: [{ name: "main", type: "branch" }] });
    }
    if (pathname.endsWith("/environments/backup")) {
      return Response.json({ deployment_branch_policy: branchPolicy });
    }
    if (url.startsWith("https://api.github.com/")) {
      const workflow_runs = ownRun ? [{ run_started_at: ownRun }] : [];
      return Response.json({ workflow_runs }, { status: backupStatus });
    }
    if (pathname.endsWith("/read-only")) return Response.json([state], { status: 201 });
    if (pathname.endsWith("/backups")) return Response.json({ backups, physical_backup_data: physical });
    if (pathname.includes("/organizations/")) return Response.json({ plan: realPlan });
    return Response.json({ name, status, organization_slug: "org" });
  };
  const print = (line) => lines.push(line);
  const code = await run({
    env: {
      SUPABASE_ACCESS_TOKEN: TOKEN,
      SUPABASE_PROJECT_REF: REF,
      SUPABASE_PLAN: plan,
      BACKUP_PROJECT_REF: backupRef,
      TAG: "v0.1.0",
      GH_TOKEN,
      GITHUB_REPOSITORY: "owner/repo",
    },
    fetchImpl,
    stdout: print,
    stderr: print,
    now: NOW,
    sleep: async () => {},
    writeSummary: (text) => (summary += text),
  });
  const out = lines.join("\n");
  assert.ok(!out.includes(TOKEN) && !out.includes(GH_TOKEN), "no secret is printed");
  assert.ok(
    calls.every((call) => call.startsWith("GET ") || call.endsWith("/database/query/read-only")),
    "it only reads",
  );
  return { code, out, calls, summary };
}

describe("check-production-project.mjs", () => {
  it("stops a release while the project is paused, before anything else, and says what to do", async () => {
    for (const status of ["INACTIVE", "PAUSING"]) {
      const { code, out, calls } = await check({ status });
      assert.equal(code, 1);
      assert.match(out, /is paused .*Restore project/);
      assert.equal(calls.length, 1);
    }
    for (const status of ["ACTIVE_UNHEALTHY", "RESTORING", undefined]) {
      assert.equal((await check({ status: status ?? "" })).code, 1);
    }
  });

  it("free plan: needs our own good backup from the last 24 hours", async () => {
    const good = await check({ ownRun: hoursAgo(23) });
    assert.equal(good.code, 0, good.out);
    assert.match(good.summary, /Our own latest backup/);
    for (const bad of [{ ownRun: hoursAgo(25) }, {}, { backupStatus: 404 }]) {
      const { code, out } = await check(bad);
      assert.equal(code, 1);
      assert.match(out, /free plan has no backups/);
    }
    assert.equal((await check({ backupStatus: 500 })).code, 2, "no answer is not a pass");
  });

  it("the first release has nothing to back up and says so", async () => {
    const state = { accounts: 0, seeded: false };
    // Its own tag may be there already, from a first try that failed.
    for (const tags of [[], ["v0.1.0"], ["very-old-note"]]) {
      const { code, summary } = await check({ state, tags });
      assert.equal(code, 0);
      assert.match(summary, /nothing to back up \(first release\)/);
    }
    // No accounts after an earlier release is suspicious, and never a way around the backup.
    const later = await check({ state, tags: ["v0.0.9", "v0.1.0"] });
    assert.equal(later.code, 1);
    assert.match(later.out, /::warning title=No accounts::.*v0\.0\.9/);
    assert.equal((await check({ state, tags: ["v0.0.9"], ownRun: hoursAgo(1) })).code, 0);
  });

  it("pro plan: writes Supabase's latest finished backup down, or warns", async () => {
    const backups = [
      { status: "COMPLETED", inserted_at: hoursAgo(30) },
      { status: "COMPLETED", inserted_at: hoursAgo(6) },
      { status: "FAILED", inserted_at: hoursAgo(1) },
    ];
    const daily = await check({ plan: "pro", backups });
    assert.equal(daily.code, 0);
    assert.ok(daily.summary.includes(hoursAgo(6)));
    const physical = { latest_physical_backup_date_unix: NOW / 1000 };
    assert.ok((await check({ plan: "pro", physical })).summary.includes(hoursAgo(0)));
    assert.match((await check({ plan: "pro" })).out, /::warning title=No backup/);
  });

  it("refuses a plan setting that isn't true, so the backup check can't be skipped by mistake", async () => {
    for (const [plan, realPlan] of [["pro", "free"], ["free", "pro"]]) {
      const { code, out } = await check({ plan, realPlan, ownRun: hoursAgo(1) });
      assert.equal(code, 1);
      assert.match(out, /SUPABASE_PLAN says/);
    }
    assert.equal((await check({ plan: "" })).code, 2);
  });

  it("refuses the demo data, a staging project and an unclear answer", async () => {
    assert.equal((await check({ state: { accounts: 40, seeded: true }, ownRun: hoursAgo(1) })).code, 1);
    assert.equal((await check({ name: "mahol-staging" })).code, 2);
    assert.equal((await check({ state: {} })).code, 2);
  });

  it("on free, refuses a backup of another project and an environment that every branch may use", async () => {
    const other = await check({ ownRun: hoursAgo(1), backupRef: "zzzzzzzzzzzzzzzzzzzz" });
    assert.equal(other.code, 1);
    assert.match(other.out, /BACKUP_PROJECT_REF is not the production project/);
    const open = await check({ ownRun: hoursAgo(1), branchPolicy: null });
    assert.equal(open.code, 1);
    assert.match(open.out, /not limited to main/);
    assert.equal((await check({ plan: "pro", backupRef: "", branchPolicy: null })).code, 0);
  });
});
