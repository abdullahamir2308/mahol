#!/usr/bin/env node
/**
 * Lighthouse CI for the Phase 1 pages: landing, Discover (signed in) and a plan page, mobile emulation
 * with Lighthouse's simulated slow 4G (RTT 150 ms, 1.6 Mbps, 4x CPU slowdown), 3 runs each, median.
 * docs/qa/phase-1/lighthouse.md explains the setup and the numbers.
 *
 *   pnpm --filter @mahol/web build                       (against the local Supabase stack)
 *   pnpm --filter @mahol/web exec next start --port 3100 (production build only; never `next dev`)
 *   pnpm --filter @mahol/e2e run lighthouse
 *
 * Env: LH_BASE_URL (default http://localhost:3100), LH_RUNS (3), LH_MIN_PERF (85, exit 1 below it),
 *      LH_PLAN_ID (a published family plan; default: the soonest one),
 *      CHROME_PATH (default: Playwright's Chromium), NEXT_PUBLIC_SUPABASE_URL / _PUBLISHABLE_KEY
 *      (default: `supabase status` for localhost, else read from the site itself), VERCEL_AUTOMATION_BYPASS_SECRET (staging: sent as
 *      x-vercel-protection-bypass so Vercel Authentication lets Lighthouse through).
 *
 * Staging (lighthouse.yml, target=staging): the same test OTP numbers exist on the hosted staging project
 * (scripts/supabase/hosted-auth-config.mjs), so the Discover sign-in works there too. It uses number 1, an ordinary
 * member: only staff numbers can have another code there (STAGING_STAFF_OTP).
 */
import { createServerClient } from "@supabase/ssr";
import { chromium } from "@playwright/test";
import { execSync, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { maskInLog } from "../fixtures/public-supabase.ts";
import { deployedSupabase } from "./deployed-supabase.mjs";
import { scrubReports } from "./scrub-reports.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const outDir = join(root, ".lighthouseci");
const base = process.env.LH_BASE_URL ?? "http://localhost:3100";
const runs = Number(process.env.LH_RUNS ?? 3);
const minPerf = Number(process.env.LH_MIN_PERF ?? 85);

async function supabaseEnv() {
  let url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.E2E_SUPABASE_URL;
  let key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.E2E_SUPABASE_PUBLISHABLE_KEY;
  if ((!url || !key) && new URL(base).hostname !== "localhost") return deployedSupabase(base);
  if (!url || !key) {
    const out = execSync("pnpm --filter @mahol/db exec supabase status -o json --workdir ../..", {
      cwd: resolve(root, ".."),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const status = JSON.parse(out.slice(out.indexOf("{")));
    url ??= status.API_URL;
    key ??= status.PUBLISHABLE_KEY ?? status.ANON_KEY;
  }
  return { url, key };
}

async function planId({ url, key }) {
  if (process.env.LH_PLAN_ID) return process.env.LH_PLAN_ID;
  const headers = { apikey: key, "content-type": "application/json" };
  const res = await fetch(`${url}/rest/v1/rpc/list_public_plans_soon`, {
    method: "POST",
    headers,
    body: JSON.stringify({ p_limit: 1 }),
  });
  const [plan] = await res.json();
  if (plan) return plan.id;
  throw new Error("No published family plan found; seed the database.");
}

/** Cookie header for seeded user 1 (test OTP: local stack and hosted staging). */
async function signedInCookie({ url, key }) {
  const phone = "+923000000001";
  const jar = new Map();
  const client = createServerClient(url, key, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => {
        for (const { name, value } of list) {
          if (value) jar.set(name, value);
          else jar.delete(name);
        }
      },
    },
  });
  let sent = await client.auth.signInWithOtp({ phone });
  for (let attempt = 0; sent.error && attempt < 5; attempt++) {
    await new Promise((r) => setTimeout(r, 5500));
    sent = await client.auth.signInWithOtp({ phone });
  }
  if (sent.error) throw sent.error;
  const verified = await client.auth.verifyOtp({ phone, token: "123456", type: "sms" });
  if (verified.error) throw verified.error;
  // Without the current terms accepted, Discover answers with the consent page (Phase 2.5, G4).
  const legal = await client.rpc("get_legal_version");
  const version = legal.data?.[0]?.version;
  if (!version) throw legal.error ?? new Error("no legal version");
  const accepted = await client.rpc("accept_legal_terms", { p_version: version, p_locale: "en" });
  if (accepted.error) throw accepted.error;
  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

const lhci = join(
  dirname(createRequire(import.meta.url).resolve("@lhci/cli/package.json")),
  "src/cli.js",
);
const chromePath = process.env.CHROME_PATH ?? chromium.executablePath();

const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;

function collect(url, cookie) {
  const args = [
    lhci,
    "collect",
    "--additive",
    `--url=${url}`,
    `--numberOfRuns=${runs}`,
    `--chromePath=${chromePath}`,
    "--settings.chromeFlags=--no-sandbox --disable-dev-shm-usage",
    "--settings.onlyCategories=performance",
  ];
  // extraHeaders go to every request of the run; the page only talks to our own origins (Vercel, Supabase).
  const headers = {
    ...(cookie ? { Cookie: cookie } : {}),
    ...(bypass ? { "x-vercel-protection-bypass": bypass } : {}),
  };
  if (Object.keys(headers).length) args.push(`--settings.extraHeaders=${JSON.stringify(headers)}`);
  const run = spawnSync(process.execPath, args, { cwd: root, stdio: "inherit" });
  // Before anything can fail: the workflow uploads the reports in any case.
  scrubReports(outDir, [bypass, cookie, env.key]);
  if (run.status !== 0) throw new Error(`lhci collect failed for ${url} (exit ${run.status})`);
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const env = await supabaseEnv();
const id = await planId(env);
const targets = [
  { name: "Landing", path: "/", signedIn: false },
  { name: "Discover (signed in)", path: "/discover", signedIn: true },
  { name: "Plan page (logged out)", path: `/p/${id}`, signedIn: false },
];

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const cookie = await signedInCookie(env);
maskInLog(cookie);
for (const target of targets)
  collect(new URL(target.path, base).href, target.signedIn ? cookie : undefined);

const reports = readdirSync(outDir)
  .filter((f) => /^lhr-.*\.json$/.test(f))
  .map((f) => JSON.parse(readFileSync(join(outDir, f), "utf8")));

const rows = [];
let failed = false;
for (const target of targets) {
  const url = new URL(target.path, base).href;
  const mine = reports.filter((r) => r.requestedUrl === url);
  const final = new Set(mine.map((r) => new URL(r.finalUrl).pathname));
  if (mine.length !== runs || (target.signedIn && final.has("/sign-in"))) {
    throw new Error(
      `${target.name}: expected ${runs} runs of ${url}, got ${mine.length} (final: ${[...final]})`,
    );
  }
  const num = (r, audit) => r.audits[audit].numericValue;
  const perf = mine.map((r) => Math.round(r.categories.performance.score * 100));
  const row = {
    name: target.name,
    scores: perf,
    perf: median(perf),
    fcp: median(mine.map((r) => num(r, "first-contentful-paint"))),
    lcp: median(mine.map((r) => num(r, "largest-contentful-paint"))),
    tbt: median(mine.map((r) => num(r, "total-blocking-time"))),
    cls: median(mine.map((r) => num(r, "cumulative-layout-shift"))),
    si: median(mine.map((r) => num(r, "speed-index"))),
  };
  if (row.perf < minPerf) failed = true;
  rows.push(row);
}

const s = (ms) => (ms / 1000).toFixed(1);
const table = [
  `Lighthouse ${reports[0].lighthouseVersion}, mobile, simulated slow 4G, ${runs} runs, median (${base})`,
  "",
  "| Page | Performance (runs) | FCP | LCP | TBT | CLS | Speed Index |",
  "|---|---|---|---|---|---|---|",
  ...rows.map(
    (r) =>
      `| ${r.name} | **${r.perf}** (${r.scores.join(", ")}) | ${s(r.fcp)} s | ${s(r.lcp)} s | ${Math.round(r.tbt)} ms | ${r.cls.toFixed(3)} | ${s(r.si)} s |`,
  ),
  "",
  failed ? `FAIL: a median is below ${minPerf}` : `OK: every median is at least ${minPerf}`,
].join("\n");
writeFileSync(join(outDir, "summary.md"), `${table}\n`);
process.stdout.write(`\n${table}\n`);
process.exitCode = failed ? 1 : 0;
