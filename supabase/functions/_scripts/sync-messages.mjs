// Copies the `notify` and `codeEmail` namespaces of the i18n catalogs into the Edge Functions that use them:
// supabase/functions/notify/messages.generated.ts and supabase/functions/send-email/messages.generated.ts.
//
// An Edge Function is bundled on its own (Supabase deploys only supabase/functions), so it cannot
// import packages/i18n. The catalogs stay the single source of truth for copy; these files are the
// functions' snapshots of it. A unit test fails when a snapshot is stale.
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

export const CODE_EMAIL_TARGET = new URL("supabase/functions/send-email/messages.generated.ts", root);

/** The words of the e-mail with the sign-in code, plus our name in each language. */
export function renderCodeEmailSnapshot(read = (url) => readFileSync(url, "utf8")) {
  const catalogs = {};
  for (const locale of ["en", "ur"]) {
    const { codeEmail, brand } = JSON.parse(read(catalog(locale)));
    if (!codeEmail || !brand?.name)
      throw new Error(`packages/i18n/messages/${locale}.json has no "codeEmail" or "brand.name"`);
    catalogs[locale] = { brand: brand.name, codeEmail };
  }
  return [
    "// GENERATED from the `codeEmail` namespace of packages/i18n/messages/{en,ur}.json.",
    "// Do not edit. Run `pnpm --filter @mahol/web notify:sync` after changing those keys.",
    "",
    "export interface CodeEmailCatalog {",
    "  brand: string;",
    `  codeEmail: Record<${Object.keys(catalogs.en.codeEmail)
      .map((key) => JSON.stringify(key))
      .join(" | ")}, string>;`,
    "}",
    "",
    `export const CODE_EMAIL_MESSAGES: Record<"en" | "ur", CodeEmailCatalog> = ${JSON.stringify(catalogs, null, 2)};`,
    "",
  ].join("\n");
}

const SNAPSHOTS = [
  [TARGET, renderSnapshot],
  [CODE_EMAIL_TARGET, renderCodeEmailSnapshot],
];

export function isSnapshotCurrent() {
  try {
    return SNAPSHOTS.every(
      ([target, render]) => readFileSync(target, "utf8").replaceAll("\r\n", "\n") === render(),
    );
  } catch {
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes("--check")) {
    if (!isSnapshotCurrent()) {
      console.error(
        "A messages.generated.ts is out of date. Run: pnpm --filter @mahol/web notify:sync",
      );
      process.exit(1);
    }
    console.log("messages.generated.ts files are up to date");
  } else {
    for (const [target, render] of SNAPSHOTS) {
      writeFileSync(target, render());
      console.log(`wrote ${fileURLToPath(target)}`);
    }
  }
}
