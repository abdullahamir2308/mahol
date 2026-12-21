// Urdu review sidecar for co-founders (docs/phases/phase-2.md W2.7).
//
//   node scripts/review.mjs sync    add new ur keys as "machine draft", drop removed ones, keep human decisions
//   node scripts/review.mjs export  print a tab-separated sheet (key, status, en, ur) for a reviewer
//   node scripts/review.mjs check   exit 1 when the sidecar and ur.json list different keys
//
// `messages/ur.review.json` is NOT imported by the app. A reviewer sets a key to "reviewed" after reading
// (and, if needed, fixing) its Urdu text in `ur.json`. `src/messages.test.ts` runs the same consistency check.
import { readFileSync, writeFileSync } from "node:fs";

const messages = new URL("../messages/", import.meta.url);
const DRAFT = "machine draft";
const REVIEWED = "reviewed";

/** Nothing for a reviewer to judge: a native language name, the brand asset, punctuation and arguments only. */
const REVIEWED_BY_DEFAULT = new Set([
  "brand.name",
  "locale.en",
  "locale.ur",
  "ui.avatarStack.goingNames",
]);

function flatten(tree, prefix = "") {
  const out = {};
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out[path] = value;
    else Object.assign(out, flatten(value, path));
  }
  return out;
}

function read(name) {
  try {
    return JSON.parse(readFileSync(new URL(name, messages), "utf8"));
  } catch {
    return undefined;
  }
}

const en = flatten(read("en.json"));
const ur = flatten(read("ur.json"));
const previous = read("ur.review.json")?.statuses ?? {};

const statuses = {};
for (const key of Object.keys(ur).sort()) {
  statuses[key] = previous[key] ?? (REVIEWED_BY_DEFAULT.has(key) ? REVIEWED : DRAFT);
}

const mode = process.argv[2] ?? "check";
if (mode === "sync") {
  const sidecar = {
    note: "Review state of every Urdu string. New keys start as 'machine draft'. A co-founder sets a key to 'reviewed' after reading it in ur.json. Run `pnpm --filter @mahol/i18n review:sync` after adding or removing keys.",
    statuses,
  };
  writeFileSync(new URL("ur.review.json", messages), `${JSON.stringify(sidecar, null, 2)}\n`);
  const drafts = Object.values(statuses).filter((s) => s === DRAFT).length;
  console.log(
    `ur.review.json: ${Object.keys(statuses).length} keys, ${drafts} still machine draft`,
  );
} else if (mode === "export") {
  const cell = (v) => String(v).replaceAll(/[\t\r\n]/g, " ");
  console.log("key\tstatus\ten\tur");
  for (const key of Object.keys(statuses))
    console.log([key, statuses[key], en[key], ur[key]].map(cell).join("\t"));
} else if (mode === "check") {
  if (JSON.stringify(Object.keys(previous)) !== JSON.stringify(Object.keys(statuses))) {
    console.error("ur.review.json is out of date. Run: pnpm --filter @mahol/i18n review:sync");
    process.exit(1);
  }
  console.log("ur.review.json is up to date");
} else {
  console.error(`unknown mode "${mode}" (sync | export | check)`);
  process.exit(2);
}
