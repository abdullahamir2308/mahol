import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import * as prettier from "prettier";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import prettierConfig from "./prettier/index.mjs";
import { vitestPreset } from "./vitest/index.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");

async function lint(configName, code, filePath) {
  const eslint = new ESLint({
    cwd: here,
    overrideConfigFile: join(here, "eslint", `${configName}.mjs`),
    overrideConfig: {
      settings: { react: { version: "19" } },
      rules: { "@next/next/no-html-link-for-pages": "off" }, // needs a pages/ dir, irrelevant here
    },
  });
  const [result] = await eslint.lintText(code, { filePath: join(here, filePath) });
  return (result?.messages ?? []).map((message) => message.ruleId);
}

describe("eslint base preset", () => {
  it("accepts clean TypeScript", async () => {
    const code =
      'import type { Foo } from "./foo";\nexport const identity = (value: Foo): Foo => value;\n';
    expect(await lint("base", code, "src/clean.ts")).toEqual([]);
  });

  it("flags any, var, loose equality, unused vars and console.log", async () => {
    const code = "var a: any = 1;\nconst unused = 2;\nif (a == 1) console.log(a);\n";
    const rules = await lint("base", code, "src/bad.ts");
    expect(rules).toEqual(
      expect.arrayContaining([
        "no-var",
        "@typescript-eslint/no-explicit-any",
        "@typescript-eslint/no-unused-vars",
        "eqeqeq",
        "no-console",
      ]),
    );
  });

  it("requires type-only imports to use `import type`", async () => {
    const code = 'import { Foo } from "./foo";\nexport const x: Foo | undefined = undefined;\n';
    expect(await lint("base", code, "src/types.ts")).toContain(
      "@typescript-eslint/consistent-type-imports",
    );
  });

  it("allows console output in scripts and ci tooling", async () => {
    expect(await lint("base", 'console.log("ok");\n', "ci/tool.mjs")).toEqual([]);
  });

  it("never lints build output or generated types", async () => {
    const eslint = new ESLint({ cwd: here, overrideConfigFile: join(here, "eslint", "base.mjs") });
    for (const path of [".next/chunk.js", "dist/index.js", "packages/db/src/database.types.ts"]) {
      expect(await eslint.isPathIgnored(join(here, path)), path).toBe(true);
    }
    expect(await eslint.isPathIgnored(join(here, "src/real.ts"))).toBe(false);
  });
});

describe("eslint next preset", { timeout: 60_000 }, () => {
  it("flags a raw <img> and hook misuse in components", async () => {
    const code =
      'import { useState } from "react";\n' +
      "export function Card({ ok }: { ok: boolean }) {\n" +
      "  if (ok) useState(0);\n" +
      '  return <img src="/a.png" alt="" />;\n' +
      "}\n";
    const rules = await lint("next", code, "src/card.tsx");
    expect(rules).toEqual(
      expect.arrayContaining(["@next/next/no-img-element", "react-hooks/rules-of-hooks"]),
    );
  });

  it("still applies the shared project rules", async () => {
    expect(await lint("next", "var a = 1;\nexport default a;\n", "src/x.ts")).toContain("no-var");
  });
});

describe("prettier preset", () => {
  it("formats with double quotes, semicolons, trailing commas and 100 columns", async () => {
    const input = "const a = {b: 'c', d: [1,2,3]}\n";
    const output = await prettier.format(input, { ...prettierConfig, parser: "typescript" });
    expect(output).toBe('const a = { b: "c", d: [1, 2, 3] };\n');
  });

  it("is what the root .prettierrc resolves to", async () => {
    const resolved = await prettier.resolveConfig(join(repoRoot, "package.json"));
    expect(resolved).toMatchObject({ printWidth: 100, trailingComma: "all", endOfLine: "lf" });
  });
});

describe("tsconfig presets", () => {
  function load(path) {
    const file = ts.readConfigFile(path, ts.sys.readFile);
    expect(file.error).toBeUndefined();
    return ts.parseJsonConfigFileContent(file.config, ts.sys, dirname(path)).options;
  }

  it.each(["base", "library", "nextjs"])("%s is strict with unchecked index access", (name) => {
    const options = load(join(here, "tsconfig", `${name}.json`));
    expect(options.strict).toBe(true);
    expect(options.noUncheckedIndexedAccess).toBe(true);
    expect(options.isolatedModules).toBe(true);
  });

  it("keeps the root tsconfig.base.json (used by every package) on the shared base", () => {
    const options = load(join(repoRoot, "tsconfig.base.json"));
    expect(options.strict).toBe(true);
    expect(options.moduleResolution).toBe(ts.ModuleResolutionKind.Bundler);
  });
});

describe("vitest preset", () => {
  it("defaults to node and tolerates packages without tests", () => {
    const { test } = vitestPreset();
    expect(test.environment).toBe("node");
    expect(test.passWithNoTests).toBe(true);
    expect(test.exclude).toContain("**/e2e/**");
  });

  it("lets React packages choose jsdom", () => {
    expect(vitestPreset({ environment: "jsdom" }).test.environment).toBe("jsdom");
  });
});
