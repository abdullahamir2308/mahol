import { CHAT_REPORT_REASONS, CHAT_SYSTEM_EVENTS } from "@mahol/core";
import { REPORT_REASONS } from "@mahol/db";
import en from "@mahol/i18n/messages/en.json";
import ur from "@mahol/i18n/messages/ur.json";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

type Tree = { [key: string]: string | Tree };
const lookup = (tree: Tree, path: string): string | Tree | undefined =>
  path
    .split(".")
    .reduce<string | Tree | undefined>(
      (node, key) => (typeof node === "object" ? node[key] : undefined),
      tree,
    );

const here = dirname(fileURLToPath(import.meta.url));
const chatDir = join(here, "..");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : [];
  });
}

describe("chat copy", () => {
  it("only offers report reasons the database accepts", () => {
    for (const reason of CHAT_REPORT_REASONS) expect(REPORT_REASONS).toContain(reason);
  });

  it("has a label for every report reason, failure and system event, in both languages", () => {
    for (const tree of [en, ur] as unknown as Tree[]) {
      for (const reason of CHAT_REPORT_REASONS)
        expect(lookup(tree, `chat.report.reasons.${reason}`)).toBeTypeOf("string");
      for (const event of CHAT_SYSTEM_EVENTS)
        expect(lookup(tree, `chat.system.${event}`)).toBeTypeOf("string");
      for (const failure of [
        "rate_limited",
        "forbidden",
        "session",
        "invalid",
        "network",
        "unknown",
      ]) {
        expect(lookup(tree, `chat.failure.${failure}`)).toBeTypeOf("string");
      }
      for (const failure of ["rate_limited", "target_not_found", "network", "unknown"]) {
        expect(lookup(tree, `chat.report.errors.${failure}`)).toBeTypeOf("string");
      }
    }
  });

  it("every literal chat key used in the route exists in the catalog", () => {
    const missing: string[] = [];
    for (const file of sources(chatDir)) {
      const code = readFileSync(file, "utf8");
      // useTranslations("chat") / getTranslations("chat.states") scope + t("key") calls.
      const scopes = [
        ...code.matchAll(/(?:useTranslations|getTranslations)\(\s*"([^"]+)"\s*\)/g),
      ].map((m) => m[1]!);
      if (!scopes.some((s) => s === "chat" || s.startsWith("chat."))) continue;
      const chatScopes = scopes.filter((s) => s === "chat" || s.startsWith("chat."));
      for (const match of code.matchAll(/\bt\(\s*"([A-Za-z0-9_.]+)"/g)) {
        // A file can hold several translators (chat.states and chat.states.closed): the key must exist in one.
        const keys = chatScopes.map((scope) => `${scope}.${match[1]}`);
        if (!keys.some((key) => lookup(en as unknown as Tree, key) !== undefined)) {
          missing.push(`${file}: ${keys.join(" | ")}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
