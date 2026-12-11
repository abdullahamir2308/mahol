import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import ur from "../../../packages/i18n/messages/ur.json";
import en from "../../../packages/i18n/messages/en.json";
import { localeCookie, parseLocaleForm } from "../i18n/locale-form";
import { isActive } from "../app/(shell)/_components/shell-nav";

const appDir = fileURLToPath(new URL("../app/", import.meta.url));

describe("isActive (bottom nav current route)", () => {
  it("matches the exact route and nested routes only", () => {
    expect(isActive("/plans", "/plans")).toBe(true);
    expect(isActive("/plans/123", "/plans")).toBe(true);
    expect(isActive("/plans/123/requests", "/plans")).toBe(true);
    expect(isActive("/planspace", "/plans")).toBe(false); // prefix of a different route
    expect(isActive("/discover", "/plans")).toBe(false);
    expect(isActive("/", "/discover")).toBe(false);
  });
});

describe("shell routes", () => {
  const nav = ["discover", "plans", "create", "notifications", "profile"];

  it("every bottom-nav destination has a page inside the (shell) group", () => {
    for (const route of nav)
      expect(existsSync(join(appDir, "(shell)", route, "page.tsx")), route).toBe(true);
  });

  it("the shell layout links exactly those five routes, with '+' as the primary action", () => {
    const layout = readFileSync(join(appDir, "(shell)", "layout.tsx"), "utf8");
    for (const route of nav) expect(layout).toContain(`href: "/${route}"`);
    expect(layout).toMatch(/key: "create"[^}]*primary: true/);
    expect(layout.match(/href: "\//g)).toHaveLength(5);
  });

  it("every nav label exists in both catalogs", () => {
    for (const key of [
      "discover",
      "plans",
      "create",
      "notifications",
      "profile",
      "label",
    ] as const) {
      expect(en.shell.nav[key]).toBeTruthy();
      expect(ur.shell.nav[key]).toBeTruthy();
    }
    for (const route of nav) {
      expect(en.pages[route as keyof typeof en.pages].title).toBeTruthy();
      expect(ur.pages[route as keyof typeof ur.pages].title).toBeTruthy();
    }
  });

  it("no page imports a UI string literal: copy comes from catalogs (no quoted English sentences in JSX text)", () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const name of readdirSync(d)) {
        const p = join(d, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith(".tsx")) files.push(p);
      }
    };
    walk(appDir);
    for (const file of files) {
      const src = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      // JSX text nodes: >Some words<  (ignore single tokens, expressions and attribute values)
      const text = [...src.matchAll(/>\s*([A-Za-z][A-Za-z' ,.!?-]{8,})\s*</g)].map((m) => m[1]);
      expect(text, `${file} has hard-coded text`).toEqual([]);
    }
  });

  it("the root layout sets lang and dir on <html> from the locale", () => {
    const layout = readFileSync(join(appDir, "layout.tsx"), "utf8");
    expect(layout).toMatch(/<html lang=\{locale\} dir=\{dir\}/);
    expect(layout).toContain("dirOf(");
  });
});

describe("language switcher form", () => {
  const form = (value?: string) => {
    const fd = new FormData();
    if (value !== undefined) fd.set("locale", value);
    return fd;
  };

  it("accepts only supported locales", () => {
    expect(parseLocaleForm(form("ur"))).toBe("ur");
    expect(parseLocaleForm(form("en"))).toBe("en");
    expect(parseLocaleForm(form("fr"))).toBeNull();
    expect(parseLocaleForm(form("../../etc/passwd"))).toBeNull();
    expect(parseLocaleForm(form(""))).toBeNull();
    expect(parseLocaleForm(form())).toBeNull();
  });

  it("sets a one-year, site-wide, same-site cookie", () => {
    expect(localeCookie("ur")).toEqual({
      name: "NEXT_LOCALE",
      value: "ur",
      path: "/",
      maxAge: 31536000,
      sameSite: "lax",
    });
  });
});
