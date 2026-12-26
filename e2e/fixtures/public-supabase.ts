/**
 * The Supabase address and public key that a deployed site uses, read from its own sign-in page as any visitor
 * could. So the workflows don't need the key as a variable: GitHub prints variables in its public logs, and with
 * staging's key anybody could call staging's API (docs/runbooks/deploy.md, "Staging demo data").
 *
 * Also loaded by plain Node scripts (e2e/scripts): types only, nothing that has to be compiled.
 */
import type { Page } from "@playwright/test";

const TIMEOUT_MS = 20_000;

/** Tells GitHub to replace `value` in everything this job prints from now on. A no-op elsewhere. */
export function maskInLog(value: string): void {
  if (process.env.GITHUB_ACTIONS && value) process.stdout.write(`\n::add-mask::${value}\n`);
}

export async function publicSupabase(
  page: Page,
  signInUrl = "/sign-in",
): Promise<{ url: string; key: string }> {
  const response = await page.goto(signInUrl);
  const csp = response?.headers()["content-security-policy"] ?? "";
  const url = /connect-src 'self' (https?:\/\/\S+)/.exec(csp)?.[1]?.replace(/;$/, "");
  if (!url) throw new Error(`no Supabase address on the sign-in page (HTTP ${response?.status()})`);
  // The Supabase client is loaded a moment after the page.
  for (const end = Date.now() + TIMEOUT_MS; Date.now() < end; await page.waitForTimeout(250)) {
    const key = await page.evaluate(async () => {
      const scripts = performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => name.startsWith(location.origin) && /\.js(\?|$)/.test(name));
      for (const script of scripts) {
        const text = await (await fetch(script)).text();
        const publishable = /sb_publishable_[\w-]+/.exec(text)?.[0];
        if (publishable) return publishable;
        for (const [token, body] of text.matchAll(/eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g)) {
          const claims = atob(body!.replaceAll("-", "+").replaceAll("_", "/"));
          if (/"role"\s*:\s*"anon"/.test(claims)) return token;
        }
      }
      return undefined;
    });
    if (key) {
      maskInLog(key);
      return { url, key };
    }
  }
  throw new Error("no public Supabase key in the scripts of the sign-in page");
}
