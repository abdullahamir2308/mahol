import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";
import en from "../messages/en.json";
import ur from "../messages/ur.json";
import { loadMessages } from "./messages";

type Tree = { [key: string]: string | Tree };

function flatten(tree: Tree, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out[path] = value;
    else Object.assign(out, flatten(value, path));
  }
  return out;
}

/** Names of ICU arguments used by a message, e.g. "{count, plural, ...}" -> count. */
function argNames(message: string): string[] {
  const names = new Set<string>();
  const walk = (nodes: ReturnType<IntlMessageFormat["getAst"]>): void => {
    for (const node of nodes) {
      // type 0 literal, 1 argument, 2 number, 3 date, 4 time, 5 select, 6 plural, 7 pound, 8 tag
      if (node.type === 0 || node.type === 7) continue;
      if ("value" in node && typeof node.value === "string") names.add(node.value);
      if ("options" in node) for (const opt of Object.values(node.options)) walk(opt.value);
      if ("children" in node) walk(node.children);
    }
  };
  walk(new IntlMessageFormat(message, "en").getAst());
  return [...names].sort();
}

const enFlat = flatten(en as Tree);
const urFlat = flatten(ur as Tree);

describe("catalogs", () => {
  it("ur has exactly the same keys as en", () => {
    expect(Object.keys(urFlat).sort()).toEqual(Object.keys(enFlat).sort());
  });

  it("has no empty or whitespace-padded strings", () => {
    for (const [name, flat] of [
      ["en", enFlat],
      ["ur", urFlat],
    ] as const) {
      for (const [key, value] of Object.entries(flat)) {
        expect(value.trim(), `${name}:${key}`).not.toBe("");
        expect(value, `${name}:${key} has leading/trailing space`).toBe(value.trim());
      }
    }
  });

  it("every message is valid ICU and uses the same arguments in both languages", () => {
    for (const key of Object.keys(enFlat)) {
      const e = enFlat[key] as string;
      const u = urFlat[key] as string;
      expect(() => new IntlMessageFormat(e, "en"), `en:${key}`).not.toThrow();
      expect(() => new IntlMessageFormat(u, "ur"), `ur:${key}`).not.toThrow();
      expect(argNames(u), `ICU args differ for ${key}`).toEqual(argNames(e));
    }
  });

  it("keeps the brand name in a single key", () => {
    expect(en.brand.name).toBe("Mahol");
    expect(ur.brand.name).toBe("ماحول");
    // Every other string must interpolate {brand} instead of repeating the name.
    const literal = Object.entries(enFlat).filter(
      ([key, v]) => v.includes("Mahol") && key !== "brand.name",
    );
    const literalUr = Object.entries(urFlat).filter(
      ([key, v]) => v.includes("ماحول") && key !== "brand.name",
    );
    expect(literal).toEqual([]);
    expect(literalUr).toEqual([]);
  });

  it("Urdu strings are written in Arabic script (except native language names)", () => {
    const arabic = /[؀-ۿ]/;
    // locale.en is the native name "English"; goingNames is only "{summary}: {names}" (punctuation + arguments).
    const exempt = new Set(["locale.en", "ui.avatarStack.goingNames"]);
    for (const [key, value] of Object.entries(urFlat)) {
      if (exempt.has(key)) continue;
      expect(arabic.test(value), `ur:${key} has no Arabic-script text`).toBe(true);
    }
  });

  it("uses a lowercase tagline as in the logo", () => {
    expect(en.brand.tagline).toBe("find your people, find your plan");
  });

  it("loadMessages returns the matching catalog", async () => {
    expect(await loadMessages("en")).toEqual(en);
    expect(await loadMessages("ur")).toEqual(ur);
  });
});
