// Copies the `notify` namespace of the i18n catalogs into supabase/functions/notify/messages.generated.ts.
//
// The Edge Function is bundled on its own (Supabase deploys only supabase/functions), so it cannot
// import packages/i18n. The catalogs stay the single source of truth for copy; this file is the
// function's snapshot of it. A unit test fails when the snapshot is stale.
//
//   pnpm --filter @mahol/web notify:sync           rewrite the snapshot
//   pnpm --filter @mahol/web notify:sync --check   exit 1 when it is out of date
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = new URL("../../../", import.meta.url);
const catalog = (locale) => new URL(`packages/i18n/messages/${locale}.json`, root);
export const TARGET = new URL("supabase/functions/notify/messages.generated.ts", root);

export function renderSnapshot(read = (url) => readFileSync(url, "utf8")) {
  const catalogs = {};
  for (const locale of ["en", "ur"]) {
    const notify = JSON.parse(read(catalog(locale))).notify;
    if (!notify) throw new Error(`packages/i18n/messages/${locale}.json has no "notify" namespace`);
    catalogs[locale] = notify;
  }
  return [
    "// GENERATED from the `notify` namespace of packages/i18n/messages/{en,ur}.json.",
    "// Do not edit. Run `pnpm --filter @mahol/web notify:sync` after changing those keys.",
    "",
    "export type NotifyCatalog = Record<string, Record<string, string>>;",
    "",
    `export const NOTIFY_MESSAGES: Record<"en" | "ur", NotifyCatalog> = ${JSON.stringify(catalogs, null, 2)};`,
    "",
  ].join("\n");
}

export function isSnapshotCurrent() {
  try {
    return readFileSync(TARGET, "utf8").replaceAll("\r\n", "\n") === renderSnapshot();
  } catch {
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--check")) {
    if (!isSnapshotCurrent()) {
      console.error(
        "notify/messages.generated.ts is out of date. Run: pnpm --filter @mahol/web notify:sync",
      );
      process.exit(1);
    }
    console.log("notify/messages.generated.ts is up to date");
  } else {
    writeFileSync(TARGET, renderSnapshot());
    console.log(`wrote ${fileURLToPath(TARGET)}`);
  }
}
