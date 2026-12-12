#!/usr/bin/env node
/**
 * Measures the initial JavaScript a browser downloads for a route of a running
 * `next start` server. Next 16 no longer prints "First Load JS", so we derive it:
 * fetch the route HTML, collect every <script src> / <link rel=preload as=script>
 * that a modern browser loads (nomodule polyfills excluded), gzip each file and sum.
 *
 * Usage (after `pnpm build` and `pnpm start`):
 *   node scripts/measure-bundle.mjs [--url http://localhost:3000] [--route /discover,/plans] [--budget 150]
 * Signed-in routes (Discover, My plans, Create) need a session: pass `--cookie "<Cookie header>"` or set MEASURE_COOKIE.
 * Measure a production server only (`next start`); `next dev` ships devtools and unminified React (>1 MB).
 * Exits 1 when the gzipped total of any route is above the budget (KB below means KiB = 1024 bytes, a
 * slightly conservative reading of the "150 KB gzipped" budget). Level-6 gzip, like most servers; Vercel
 * serves brotli, which is about 6% smaller (both are printed).
 */
import { gzipSync, brotliCompressSync, constants } from "node:zlib";

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) {
  args.set(process.argv[i]?.replace(/^--/, ""), process.argv[i + 1]);
}
const base = args.get("url") ?? "http://localhost:3000";
const routes = (args.get("route") ?? "/discover").split(",");
const budgetKb = Number(args.get("budget") ?? 150);
const cookie = args.get("cookie") ?? process.env.MEASURE_COOKIE ?? "";
const KB = 1024;

const htmlRes = async (route) => {
  const res = await fetch(new URL(route, base), {
    headers: {
      "accept-encoding": "identity",
      "user-agent": "mahol-bundle-check",
      ...(cookie ? { cookie } : {}),
    },
    redirect: "follow",
  });
  if (!res.ok) throw new Error(`${route} responded ${res.status}`);
  if (new URL(res.url).pathname !== route.split("?")[0])
    throw new Error(
      `${route} redirected to ${new URL(res.url).pathname} (no session, or the wrong one?)`,
    );
  return res.text();
};

const attr = (tag, name) => {
  const m = tag.match(
    new RegExp(`\\s${name}(?:=(?:"([^"]*)"|'([^']*)'|([^\\s>]+)))?(?=[\\s>/])`, "i"),
  );
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
};

let failed = false;
for (const route of routes) {
  const html = await htmlRes(route);
  const urls = new Set();
  const skipped = new Set();
  for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) {
    const src = attr(tag, "src");
    if (!src) continue;
    (attr(tag, "nomodule") !== null ? skipped : urls).add(src);
  }
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (attr(tag, "rel") === "preload" && attr(tag, "as") === "script") {
      const href = attr(tag, "href");
      if (href && !skipped.has(href)) urls.add(href);
    }
  }

  const rows = [];
  for (const url of urls) {
    const res = await fetch(new URL(url, base), { headers: { "accept-encoding": "identity" } });
    const buf = Buffer.from(await res.arrayBuffer());
    rows.push({
      url,
      raw: buf.length,
      gzip: gzipSync(buf).length,
      brotli: brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length,
    });
  }
  rows.sort((a, b) => b.gzip - a.gzip);
  const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
  const fmt = (n) => (n / KB).toFixed(1).padStart(7);

  console.log(`\nRoute ${route}: ${rows.length} scripts`);
  for (const r of rows)
    console.log(`${fmt(r.gzip)} KB gz  ${fmt(r.raw)} KB raw  ${r.url.split("/").pop()}`);
  console.log(
    `TOTAL initial JS  gzip ${fmt(sum("gzip")).trim()} KB | brotli ${fmt(sum("brotli")).trim()} KB | raw ${fmt(sum("raw")).trim()} KB` +
      `  (budget ${budgetKb} KB gzip; ${skipped.size} nomodule polyfill file(s) not counted)`,
  );
  if (sum("gzip") / KB > budgetKb) {
    console.error(`FAIL ${route}: ${fmt(sum("gzip")).trim()} KB gz > ${budgetKb} KB budget`);
    failed = true;
  }
}
process.exitCode = failed ? 1 : 0; // not process.exit(): on Windows it can crash Node while fetch handles close
