// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import en from "../messages/en.json";

/**
 * Dead keys cost translators' time and users' bandwidth: every catalog is shipped to the browser for
 * the namespaces a page picks. This is a static, deliberately lenient check: a key counts as used when
 * some source file
 *   - writes it in full ("ui.close"), or
 *   - writes what is left after a namespace that some file passes to useTranslations/getTranslations
 *     ("admin.errors" + "forbidden"), as a plain string or as a template (`steps.${name}`).
 * It never flags a key that is reached through a code table or a template, but it does catch whole
 * namespaces that nothing reads any more (the placeholder `pages.*` strings of Phase 1).
 */

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? [path] : flatten(value, path);
  });
}

const SKIP_DIRS = new Set(["node_modules", ".next", "dist", "build", ".turbo", "coverage"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (
      /\.(tsx?|mts|mjs)$/.test(name) &&
      !/\.(test|stories|generated|d)\.(tsx?|mts|mjs)$/.test(name)
    )
      out.push(full);
  }
  return out;
}

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const roots = ["apps/web", "packages/ui/src", "packages/core/src", "supabase/functions"].map((r) =>
  join(repo, r),
);

/** `steps.${name}.label` -> /^steps\.[^.]+\.label$/ */
function templateToRegExp(template: string): RegExp {
  const parts = template.split(/\$\{[^}]*\}/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${parts.join("[^.]+")}$`);
}

function scan() {
  const namespaces = new Set<string>([""]);
  const literals = new Set<string>();
  const templates: RegExp[] = [];
  const files = roots.flatMap((r) => walk(r));
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    const call =
      /(?:useTranslations|getTranslations)\(\s*(?:"([^"]+)"|`([^`]+)`|\{[^}]*?namespace:\s*"([^"]+)"[^}]*\})?\s*\)/g;
    for (const m of src.matchAll(call)) {
      const ns = m[1] ?? m[3];
      if (ns) namespaces.add(ns);
      // `after.entry.${kind}` is a namespace with a hole in it: every key below `after.entry.` is reachable.
      if (m[2]) templates.push(new RegExp(`^${templateToRegExp(m[2]).source.slice(1, -1)}\\..+$`));
    }
    // createTranslator({ locale, messages, namespace: "share.og" }) and getTranslations({ namespace: ... }).
    for (const m of src.matchAll(/namespace:\s*"([^"]+)"/g)) namespaces.add(m[1] ?? "");
    for (const m of src.matchAll(/"([^"\\\n]*)"|'([^'\\\n]*)'/g)) literals.add(m[1] ?? m[2] ?? "");
    // Property access on a loaded catalog (`messages.offline.retry`): every dotted tail counts as a literal.
    for (const m of src.matchAll(/\b[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+/g)) {
      const parts = m[0].split(".");
      for (let i = 0; i < parts.length - 1; i++) literals.add(parts.slice(i).join("."));
    }
    for (const m of src.matchAll(/`([^`]*)`/g)) {
      const text = m[1] ?? "";
      // A template made only of placeholders and dots (`${a}.${b}`) says nothing about which key it reads.
      if (text.includes("${")) {
        if (text.replace(/\$\{[^}]*\}|\./g, "") !== "") templates.push(templateToRegExp(text));
      } else literals.add(text);
    }
  }
  return { files, namespaces: [...namespaces], literals, templates };
}

const { files, namespaces, literals, templates } = scan();

function isUsed(key: string): boolean {
  if (literals.has(key)) return true;
  if (templates.some((t) => t.test(key))) return true;
  return namespaces.some((ns) => {
    const prefix = ns ? `${ns}.` : "";
    if (!key.startsWith(prefix)) return false;
    const rest = key.slice(prefix.length);
    return literals.has(rest) || templates.some((t) => t.test(rest));
  });
}

describe("catalog usage", () => {
  it("scans the app, the UI package and the Edge Functions", () => {
    expect(files.length).toBeGreaterThan(150);
    expect(namespaces).toContain("ui");
    expect(namespaces).toContain("admin.errors");
  });

  it("every key in en.json is read by some code (no dead keys)", () => {
    const unused = flatten(en as Tree).filter((key) => !isUsed(key));
    expect(unused, "dead keys: delete them from en.json and ur.json").toEqual([]);
  });

  it("the detector itself recognises a dead key", () => {
    expect(isUsed("pages.home.title")).toBe(false);
    expect(isUsed("ui.close")).toBe(true);
  });
});
