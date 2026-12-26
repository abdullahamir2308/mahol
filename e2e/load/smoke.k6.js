/* global __ENV */
// k6 smoke profile (docs/ops.md §8.5): 20 VUs for 5 minutes over the READ-ONLY endpoints a visitor hits.
// No sign-in, OTP or write path is touched (never point this at auth or writes on staging).
//
//   docker run --rm -i -e BASE_URL -e SUPABASE_URL -e SUPABASE_PUBLISHABLE_KEY \
//     -e VERCEL_AUTOMATION_BYPASS_SECRET -v "$PWD/e2e/load:/load" grafana/k6 run /load/smoke.k6.js
//
// Environment (names only; values come from the shell or CI, never from this file or the command line):
//   BASE_URL                         https://mahol-staging.vercel.app (default)
//   SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY   the staging project's public values: used to find real public plan ids
//                                    and to time the anonymous preview RPC the landing page is built from
//   VERCEL_AUTOMATION_BYPASS_SECRET  sent as x-vercel-protection-bypass (Vercel Authentication is on for staging)
//   VUS (20), DURATION (5m)          override for a shorter dry run
//   RTT_ALLOWANCE_MS (0)             network floor added to the 800 ms bar when k6 runs far from Mumbai
//
// Pass criteria are the SLOs in docs/ops.md §9.1: plan page and Discover p95 < 800 ms (plus RTT_ALLOWANCE_MS), errors < 1%
// (the preview RPC is timed against the database API directly and gets a looser 1.5 s guard).
import http from "k6/http";
import { check, sleep } from "k6";
import { Rate } from "k6/metrics";

const BASE = (__ENV.BASE_URL || "https://mahol-staging.vercel.app").replace(/\/$/, "");
const SUPABASE_URL = (__ENV.SUPABASE_URL || "").replace(/\/$/, "");
const KEY = __ENV.SUPABASE_PUBLISHABLE_KEY || "";
const BYPASS = __ENV.VERCEL_AUTOMATION_BYPASS_SECRET || "";
// The SLO is measured from Pakistan; a GitHub runner is in the US. RTT_ALLOWANCE_MS adds the network floor to the
// 800 ms bar (measure it: the median of /api/health, about 300 ms from a US runner to Vercel bom1). 0 from a
// Pakistani machine.
const ALLOW = Number(__ENV.RTT_ALLOWANCE_MS || 0);
const SLO = `p(95)<${800 + ALLOW}`;

// Anything but the page itself answering as expected counts here (a Vercel login wall is a failure, not a pass).
const wrongAnswer = new Rate("wrong_answer");

export const options = {
  scenarios: {
    smoke: {
      executor: "constant-vus",
      vus: Number(__ENV.VUS || 20),
      duration: __ENV.DURATION || "5m",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    wrong_answer: ["rate<0.01"],
    "http_req_duration{kind:plan}": [SLO],
    "http_req_duration{kind:discover}": [SLO],
    "http_req_duration{kind:landing}": [SLO],
    "http_req_duration{kind:health}": [SLO],
    // Straight to the database API from wherever k6 runs (a GitHub runner is in the US, the project in
    // Mumbai): not the user path, so it only guards against breakage, not the 800 ms web SLO.
    "http_req_duration{kind:previews}": ["p(95)<1500"],
  },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};

function webHeaders() {
  return BYPASS ? { "x-vercel-protection-bypass": BYPASS } : {};
}

/** Public family plan ids, read once through the anonymous RPC the landing page uses. */
export function setup() {
  if (!SUPABASE_URL || !KEY) {
    throw new Error("SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are needed to find public plans");
  }
  const rest = { headers: { apikey: KEY, authorization: `Bearer ${KEY}` } };
  // The cities with demo plans; asking all 200 would be the load test.
  const cities = http.get(
    `${SUPABASE_URL}/rest/v1/cities?select=id&slug=in.(islamabad,lahore,peshawar)`,
    rest,
  );
  const ids = [];
  const cityIds = cities.status === 200 ? cities.json().map((c) => c.id) : [];
  for (const cityId of cityIds) {
    const res = http.post(
      `${SUPABASE_URL}/rest/v1/rpc/list_public_plan_previews`,
      JSON.stringify({ p_city_id: cityId, p_limit: 20 }),
      { headers: { ...rest.headers, "content-type": "application/json" } },
    );
    if (res.status === 200) for (const plan of res.json()) ids.push(plan.id);
  }
  if (ids.length === 0) throw new Error("no public plans found on the target");
  const gate = http.get(`${BASE}/api/health`, { headers: webHeaders() });
  if (gate.status !== 200) {
    throw new Error(
      `the target answers ${gate.status} on /api/health (bypass secret missing or wrong?)`,
    );
  }
  return { planIds: ids, cityIds };
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function get(path, kind, expectStatus, extra = {}) {
  const res = http.get(`${BASE}${path}`, {
    headers: webHeaders(),
    tags: { kind },
    redirects: 0,
    ...extra,
  });
  const ok = check(res, { [`${kind} answers ${expectStatus}`]: (r) => r.status === expectStatus });
  wrongAnswer.add(!ok);
  return res;
}

export default function (data) {
  const roll = Math.random();
  if (roll < 0.4) {
    // The plan page: the thing every WhatsApp link opens.
    const res = get(`/p/${pick(data.planIds)}`, "plan", 200);
    check(res, { "plan page has an h1": (r) => r.body && r.body.includes("<h1") });
  } else if (roll < 0.6) {
    get("/", "landing", 200);
  } else if (roll < 0.75) {
    // Signed out, Discover sends you to sign-in and brings you back: that redirect is the answer.
    const res = get("/discover", "discover", 307);
    check(res, {
      "discover redirects to sign-in": (r) => String(r.headers.Location).includes("/sign-in"),
    });
  } else if (roll < 0.85) {
    get("/sign-in", "signin", 200);
  } else if (roll < 0.93) {
    const res = get("/api/health", "health", 200);
    check(res, { "health says ok": (r) => r.json("status") === "ok" });
  } else {
    // The anonymous preview RPC on Supabase directly (what the landing page is built from).
    const res = http.post(
      `${SUPABASE_URL}/rest/v1/rpc/list_public_plan_previews`,
      JSON.stringify({ p_city_id: pick(data.cityIds), p_limit: 20 }),
      {
        headers: {
          apikey: KEY,
          authorization: `Bearer ${KEY}`,
          "content-type": "application/json",
        },
        tags: { kind: "previews" },
      },
    );
    wrongAnswer.add(!check(res, { "previews answer 200": (r) => r.status === 200 }));
  }
  sleep(1);
}
