#!/usr/bin/env node
/**
 * Phase 2 DoD: "Notifications: delivery success >= 95% in a staging test run; quiet hours respected."
 *
 * Runs against the STAGING project only, from a machine with a real desktop browser. It uses real devices
 * (a stock, headed Chrome over FCM and, optionally, Edge over WNS: Playwright's own Chromium and Firefox
 * builds cannot register with a push service) and the real pipeline: database trigger -> pg_net -> `notify`
 * Edge Function -> push service -> browser -> the app's own `public/sw.js`.
 *
 *   1. Signs in the seeded test users (hosted Auth test OTP numbers) and subscribes each browser as the host.
 *   2. Quiet hours: with the host in a Karachi city, one request notification must stay `pending` with
 *      `deliver_after` = the next 08:00 Karachi when it is 23:00-08:00 there (and be delivered when it is not).
 *   3. Moves the host to a throwaway city in a daytime time zone, then four joiners request to join the host's
 *      approval plan, cancel and request again until COUNT `request_received` notifications were enqueued.
 *   4. Waits, then measures: the database (read-only SQL through the Supabase CLI) and what each browser
 *      actually received (a local collector behind a wrapper around the real service worker).
 *   5. Cleans up (host's city, subscriptions, plan, throwaway city). Pending quiet-hours rows stay (users cannot
 *      delete notification rows); with no subscription left they end `skipped` when they fall due.
 *
 * Required environment (names only; all of these values are public or CLI-held, none is a secret):
 *   STAGING_SUPABASE_URL, STAGING_SUPABASE_PUBLISHABLE_KEY, STAGING_VAPID_PUBLIC_KEY (the key the staging web
 *   build was made with), STAGING_PROJECT_REF, and STAGING_CONFIRM set to the same ref (typed twice on purpose).
 * Optional: STAGING_STAFF_OTP (the admin's code, when staging has its own),
 * COUNT (24), DEVICES ("chrome" or "chrome,edge"), RESULT_FILE, CHROME_PATH, EDGE_PATH.
 * The Supabase CLI must be logged in (`supabase login`); it is only used for read-only SQL.
 */
import { createClient } from "@supabase/supabase-js";
import { chromium } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../..");
const env = process.env;
const URL_ = env.STAGING_SUPABASE_URL ?? "";
const KEY = env.STAGING_SUPABASE_PUBLISHABLE_KEY ?? "";
const VAPID = env.STAGING_VAPID_PUBLIC_KEY ?? "";
const REF = env.STAGING_PROJECT_REF ?? "";
const COUNT = Number(env.COUNT ?? 24);
const DEVICES = (env.DEVICES ?? "chrome").split(",").map((d) => d.trim());
const OTP = "123456";
/** Number 3 is staging's admin (docs/runbooks/deploy.md, "Staging demo data"). */
const codeOf = (n) => (n === 3 && env.STAGING_STAFF_OTP) || OTP;
const PHONES = {
  1: "+923000000001",
  2: "+923000000002",
  3: "+923000000003",
  4: "+923000000004",
  5: "+923000000005",
};

if (!URL_ || !KEY || !VAPID || !REF)
  throw new Error("Set the STAGING_* variables (see the file header).");
if (env.STAGING_CONFIRM !== REF) throw new Error("STAGING_CONFIRM must equal STAGING_PROJECT_REF.");
if (!new URL(URL_).hostname.startsWith(`${REF}.`))
  throw new Error("STAGING_SUPABASE_URL is not that project.");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---- read-only SQL through the Supabase CLI (its own login; nothing secret passes through here) -------------
function sql(query) {
  const file = join(tmpdir(), `qa28-${Date.now()}-${Math.random().toString(36).slice(2)}.sql`);
  writeFileSync(file, query);
  try {
    const out = execFileSync(
      "pnpm",
      [
        "--silent",
        "--filter",
        "@mahol/db",
        "exec",
        "supabase",
        "db",
        "query",
        `--remote=${REF}`,
        "--read-only",
        "--workdir",
        "../..",
        "-f",
        file,
      ],
      {
        cwd: repo,
        encoding: "utf8",
        shell: process.platform === "win32",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    return JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1)).rows;
  } finally {
    rmSync(file, { force: true });
  }
}

// ---- test users, signed in directly against hosted Auth with the staging test OTP numbers ---------------------
async function signIn(n) {
  const client = createClient(URL_, KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  for (let attempt = 1; attempt <= 6; attempt++) {
    const sent = await client.auth.signInWithOtp({ phone: PHONES[n] });
    if (!sent.error) break;
    if (attempt === 6) throw sent.error;
    await sleep(5500);
  }
  const verified = await client.auth.verifyOtp({ phone: PHONES[n], token: codeOf(n), type: "sms" });
  if (verified.error) throw verified.error;
  return { client, id: verified.data.user.id };
}

// ---- local collector: serves a wrapper around the app's real service worker and records every push ------------
const received = [];
const realSw = readFileSync(join(repo, "apps/web/public/sw.js"), "utf8");
const wrapper = `importScripts("/sw-real.js");
const DEVICE = new URL(self.location.href).searchParams.get("device") || "unknown";
self.addEventListener("push", (event) => {
  let data = null;
  try { data = event.data ? event.data.json() : null; } catch (e) { data = { unreadable: true }; }
  event.waitUntil((async () => {
    await fetch("/received", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ device: DEVICE, at: Date.now(), data }) }).catch(() => {});
    await new Promise((r) => setTimeout(r, 800));
    for (const n of await self.registration.getNotifications()) n.close();
  })());
});`;
const collector = http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/received") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      try {
        received.push(JSON.parse(body));
      } catch {
        /* ignore a malformed report */
      }
      res.end("ok");
    });
    return;
  }
  const js = (text) => {
    res.setHeader("content-type", "text/javascript");
    res.end(text);
  };
  if (req.url?.startsWith("/sw.js")) return js(wrapper);
  if (req.url === "/sw-real.js") return js(realSw);
  res.setHeader("content-type", "text/html");
  res.end("<!doctype html><title>qa28 push harness</title>");
});
await new Promise((r) => collector.listen(0, r));
const origin = `http://localhost:${collector.address().port}`;

// ---- stock browsers over CDP -----------------------------------------------------------------------------------
const BROWSERS = {
  chrome: {
    exe: env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe",
    port: 9333,
  },
  edge: {
    exe: env.EDGE_PATH ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    port: 9334,
  },
};
const running = [];
async function startDevice(name) {
  const { exe, port } = BROWSERS[name];
  const dir = mkdtempSync(join(tmpdir(), `qa28-${name}-`));
  const proc = spawn(
    exe,
    [
      `--user-data-dir=${dir}`,
      `--remote-debugging-port=${port}`,
      "--no-first-run",
      "--no-default-browser-check",
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  running.push({ proc, dir });
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(500);
  }
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const context = browser.contexts()[0];
  await context.grantPermissions(["notifications"], { origin });
  const page = await context.newPage();
  await page.goto(origin);
  const sub = await page.evaluate(
    async ({ key, device }) => {
      const reg = await navigator.serviceWorker.register(`/sw.js?device=${device}`);
      await navigator.serviceWorker.ready;
      const pad = "=".repeat((4 - (key.length % 4)) % 4);
      const raw = atob((key + pad).replace(/-/g, "+").replace(/_/g, "/"));
      const s = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)),
      });
      return s.toJSON();
    },
    { key: VAPID, device: name },
  );
  return { name, browser, sub, host: new URL(sub.endpoint).host };
}

// ---- time helpers -----------------------------------------------------------------------------------------------
const localHour = (tz, at = new Date()) =>
  Number(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "2-digit", hourCycle: "h23" }).format(
      at,
    ),
  );
const isQuiet = (tz) => localHour(tz) >= 23 || localHour(tz) < 8;
function next0800Karachi(now = new Date()) {
  // Asia/Karachi is UTC+5 all year: 08:00 local is 03:00 UTC.
  const t = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 3, 0, 0);
  return new Date(t > now.getTime() ? t : t + 86_400_000);
}
const pct = (xs, p) =>
  xs.length
    ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil((p / 100) * xs.length) - 1)]
    : null;

// ---- the run ------------------------------------------------------------------------------------------------------
const result = { startedAt: new Date().toISOString(), count: COUNT, deviceNames: DEVICES };
const cleanup = [];
try {
  log("signing in test users");
  const users = {};
  for (const n of [5, 1, 2, 3, 4]) users[n] = await signIn(n);
  const host = users[5];
  const admin = users[3];
  const joiners = [users[1], users[2], users[3], users[4]];

  const before = sql(
    `select p.city_id, c.timezone from public.profiles p left join public.cities c on c.id = p.city_id where p.id = '${host.id}'`,
  )[0];
  const homeCity = before.city_id;
  result.hostHomeTimezone = before.timezone;

  log("subscribing devices", DEVICES.join(","));
  const devices = [];
  for (const name of DEVICES) {
    const d = await startDevice(name);
    devices.push(d);
    const claimed = await host.client.rpc("claim_push_subscription", {
      p_endpoint: d.sub.endpoint,
      p_p256dh: d.sub.keys.p256dh,
      p_auth: d.sub.keys.auth,
      p_user_agent: `qa-w28-${name}`,
    });
    if (claimed.error)
      throw new Error(`claim_push_subscription (${name}): ${claimed.error.message}`);
    cleanup.push(async () =>
      host.client.from("push_subscriptions").delete().eq("endpoint", d.sub.endpoint),
    );
    log(`  ${name}: subscribed via ${d.host}`);
  }
  result.pushServices = devices.map((d) => `${d.name}:${d.host}`);

  // A throwaway city in a daytime time zone (admin), and the host's plan in it.
  const tzDay = "America/New_York";
  const slug = `qa28-${Date.now().toString(36)}`;
  const city = await admin.client
    .from("cities")
    .insert({ slug, name_en: `QA ${slug}`, name_ur: `QA ${slug}`, is_live: true, timezone: tzDay })
    .select("id")
    .single();
  if (city.error) throw city.error;
  cleanup.push(async () => admin.client.from("cities").delete().eq("id", city.data.id));
  const category = await admin.client
    .from("categories")
    .select("id")
    .eq("is_live", true)
    .order("sort")
    .limit(1)
    .single();
  const starts = new Date(Date.now() + 5 * 86_400_000);
  const plan = await host.client
    .from("plans")
    .insert({
      host_id: host.id,
      city_id: city.data.id,
      category_id: category.data.id,
      title: `QA W2.8 delivery ${slug}`,
      starts_at: starts.toISOString(),
      ends_at: new Date(starts.getTime() + 3 * 3_600_000).toISOString(),
      area_name: "QA area",
      capacity: 10,
      audience: "family",
      join_mode: "approval",
      status: "published",
    })
    .select("id")
    .single();
  if (plan.error) throw plan.error;
  const planId = plan.data.id;
  cleanup.push(async () => admin.client.from("plans").delete().eq("id", planId));
  result.planId = planId;
  // Undo runs last-in first-out: the host must leave the throwaway city before the city is deleted.
  cleanup.push(async () =>
    host.client.from("profiles").update({ city_id: homeCity }).eq("id", host.id),
  );

  let which = 0;
  async function requestOnce() {
    const who = joiners[which++ % joiners.length];
    const joined = await who.client.rpc("join_plan", { p_plan_id: planId });
    if (joined.error) throw new Error(`join_plan: ${joined.error.message}`);
    const left = await who.client.rpc("cancel_membership", { p_plan_id: planId, p_reason: "qa" });
    if (left.error) throw new Error(`cancel_membership: ${left.error.message}`);
  }

  // Quiet hours, with the host still in a Karachi city.
  const t0 = new Date();
  const quietNow = isQuiet("Asia/Karachi");
  log(`quiet-hours probe (Karachi local hour ${localHour("Asia/Karachi")}, quiet=${quietNow})`);
  await requestOnce();
  await sleep(20_000);
  const probe = sql(
    `select id, type, delivery_status, attempts, last_error, created_at, deliver_after, sent_at from public.notifications where user_id = '${host.id}' and payload->>'plan_id' = '${planId}' order by created_at`,
  )[0];
  result.quietProbe = {
    karachiHour: localHour("Asia/Karachi"),
    expectedDeferred: quietNow,
    row: probe,
    expectedDeliverAfter: quietNow ? next0800Karachi(t0).toISOString() : null,
  };

  // Daytime run: the host moves to the New York city, then COUNT requests.
  if (isQuiet(tzDay))
    throw new Error(`${tzDay} is in quiet hours right now; pick another daytime zone`);
  const moved = await host.client
    .from("profiles")
    .update({ city_id: city.data.id })
    .eq("id", host.id);
  if (moved.error) throw moved.error;
  const runStart = new Date();
  log(
    `enqueueing ${COUNT} notifications (host city time zone ${tzDay}, local hour ${localHour(tzDay)})`,
  );
  for (let i = 0; i < COUNT; i++) {
    await requestOnce();
    await sleep(600);
  }

  // Wait until nothing from this run is still pending/failed (the 5-minute sweep retries failures).
  const rowsSql = `select id, type, delivery_status, attempts, last_error, created_at, deliver_after, sent_at from public.notifications where user_id = '${host.id}' and payload->>'plan_id' = '${planId}' and created_at >= '${runStart.toISOString()}' order by created_at`;
  let rows = [];
  for (let waited = 0; waited <= 420; waited += 15) {
    rows = sql(rowsSql);
    const open = rows.filter(
      (r) => r.delivery_status === "pending" || r.delivery_status === "failed",
    ).length;
    log(`  ${rows.length} rows, ${open} not final`);
    if (rows.length >= COUNT && open === 0) break;
    await sleep(15_000);
  }
  await sleep(5000);

  // Measure.
  const by = (s) => rows.filter((r) => r.delivery_status === s).length;
  const sent = by("sent"),
    failed = by("failed"),
    dead = by("dead");
  result.db = {
    rows: rows.length,
    sent,
    failed,
    dead,
    pending: by("pending"),
    skipped: by("skipped"),
    deliveryPct:
      sent + failed + dead ? Math.round((1000 * sent) / (sent + failed + dead)) / 10 : null,
  };
  const lat = rows
    .filter((r) => r.sent_at)
    .map((r) => new Date(r.sent_at) - new Date(r.created_at));
  result.db.sentLatencyMs = {
    p50: pct(lat, 50),
    p95: pct(lat, 95),
    max: lat.length ? Math.max(...lat) : null,
  };
  const ids = new Set(rows.map((r) => r.id));
  result.devices = {};
  for (const d of devices) {
    const tags = received.filter((m) => m.device === d.name).map((m) => String(m.data?.tag ?? ""));
    const mine = new Set(
      tags.filter((t) => ids.has(t.split(":").pop())).map((t) => t.split(":").pop()),
    );
    result.devices[d.name] = {
      service: d.host,
      received: mine.size,
      outOfRun: tags.length - mine.size,
      receivedPct: rows.length ? Math.round((1000 * mine.size) / rows.length) / 10 : null,
    };
  }
  result.errors = Object.fromEntries(
    rows.filter((r) => r.last_error).map((r) => [r.id, r.last_error]),
  );
  result.finishedAt = new Date().toISOString();
} finally {
  for (const undo of cleanup.reverse())
    await Promise.resolve(undo()).catch((e) => log("cleanup:", String(e?.message ?? e)));
  collector.close();
  for (const { proc, dir } of running) {
    try {
      execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      proc.kill();
    }
    await sleep(500);
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* the browser may still hold files */
    }
  }
}
console.log(JSON.stringify(result, null, 2));
if (env.RESULT_FILE) writeFileSync(env.RESULT_FILE, JSON.stringify(result, null, 2));
process.exit(0);
