import { describe, expect, it } from "vitest";
import {
  buildCsp,
  CSP_ENFORCED,
  CSP_REPORT_ONLY,
  cspHeaders,
  cspMode,
  ENFORCED_SECURITY_HEADERS,
  PERMISSIONS_POLICY,
  PERMISSIONS_POLICY_VERIFY,
  sentryReportUri,
  siteUrlProblem,
} from "./headers";

const directive = (csp: string, name: string) =>
  csp.split("; ").find((d) => d.startsWith(`${name} `)) ?? "";

describe("buildCsp", () => {
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
    NEXT_PUBLIC_SENTRY_DSN: "https://k3y@o1.ingest.de.sentry.io/42",
    NEXT_PUBLIC_POSTHOG_KEY: "phc_x",
    NEXT_PUBLIC_POSTHOG_HOST: "https://eu.i.posthog.com",
  };

  it("allows self, Supabase (https + wss), Turnstile, Sentry and PostHog; static, no nonce", () => {
    const csp = buildCsp({ env });
    // No nonce and no strict-dynamic: the policy must be the same for statically cached pages.
    expect(directive(csp, "script-src")).toBe(
      "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://accounts.google.com/gsi/client https://eu-assets.i.posthog.com",
    );
    expect(csp).not.toMatch(/nonce|strict-dynamic/);
    expect(buildCsp({ env })).toBe(csp);
    expect(directive(csp, "connect-src")).toBe(
      "connect-src 'self' https://abc.supabase.co wss://abc.supabase.co https://o1.ingest.de.sentry.io https://eu.i.posthog.com https://eu-assets.i.posthog.com https://challenges.cloudflare.com https://accounts.google.com/gsi/",
    );
    expect(directive(csp, "img-src")).toBe("img-src 'self' data: blob: https://abc.supabase.co");
    expect(directive(csp, "frame-src")).toBe(
      "frame-src https://challenges.cloudflare.com https://accounts.google.com/gsi/",
    );
    expect(directive(csp, "style-src")).toBe(
      "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
    );
    expect(directive(csp, "report-uri")).toBe(
      "report-uri https://o1.ingest.de.sentry.io/api/42/security/?sentry_key=k3y",
    );
    for (const d of [
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ]) {
      expect(csp).toContain(d);
    }
    expect(csp).not.toContain("unsafe-eval");
  });

  it("leaves out services that aren't configured; dev adds eval only", () => {
    const local = buildCsp({
      dev: true,
      env: { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" },
    });
    expect(directive(local, "connect-src")).toBe(
      "connect-src 'self' http://127.0.0.1:54321 ws://127.0.0.1:54321 https://challenges.cloudflare.com https://accounts.google.com/gsi/",
    );
    expect(directive(local, "script-src")).toContain("'unsafe-eval'");
    expect(local).not.toContain("report-uri");
    expect(local).not.toContain("posthog");
  });
});

describe("helpers", () => {
  it("derives Sentry's report endpoint only from a well-formed DSN", () => {
    expect(sentryReportUri("https://key@o1.ingest.sentry.io/7")).toBe(
      "https://o1.ingest.sentry.io/api/7/security/?sentry_key=key",
    );
    expect(sentryReportUri("")).toBeNull();
    expect(sentryReportUri("not a url")).toBeNull();
    expect(sentryReportUri("https://o1.ingest.sentry.io/7")).toBeNull();
  });

  it("enforces no framing, nosniff, the referrer policy and powerful features off", () => {
    const byKey = Object.fromEntries(ENFORCED_SECURITY_HEADERS.map((h) => [h.key, h.value]));
    expect(byKey).toMatchObject({
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
    // The policy is sent by cspHeaders, once, with frame-ancestors inside it (no second CSP header).
    expect(byKey).not.toHaveProperty("Content-Security-Policy");
    expect(byKey).not.toHaveProperty("Content-Security-Policy-Report-Only");
    expect(PERMISSIONS_POLICY).toContain("camera=()");
    expect(PERMISSIONS_POLICY).toContain("geolocation=()");
    expect(PERMISSIONS_POLICY).toContain("microphone=()");
    expect(PERMISSIONS_POLICY_VERIFY).toContain("camera=(self)");
    expect(PERMISSIONS_POLICY_VERIFY).toContain("microphone=()");
  });
});

describe("siteUrlProblem (L6)", () => {
  it("requires an https NEXT_PUBLIC_SITE_URL on staging and production builds", () => {
    expect(siteUrlProblem({ VERCEL_ENV: "production" })).toMatch(/not set/);
    expect(siteUrlProblem({ NEXT_PUBLIC_APP_ENV: "staging" })).toMatch(/not set/);
    expect(
      siteUrlProblem({ APP_ENV: "production", NEXT_PUBLIC_SITE_URL: "http://x.test" }),
    ).toMatch(/https/);
    expect(
      siteUrlProblem({ VERCEL_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://mahol.app" }),
    ).toBeNull();
  });

  it("is not needed locally, in CI or on previews", () => {
    expect(siteUrlProblem({})).toBeNull();
    expect(siteUrlProblem({ NEXT_PUBLIC_APP_ENV: "test" })).toBeNull();
    expect(siteUrlProblem({ VERCEL_ENV: "preview" })).toBeNull();
  });
});

describe("cspHeaders and the build-time rollback switch", () => {
  const env = { NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co" };

  it("enforces by default: one Content-Security-Policy header that includes frame-ancestors", () => {
    const headers = cspHeaders({ env });
    expect(headers).toEqual([{ key: CSP_ENFORCED, value: buildCsp({ env }) }]);
    expect(headers[0]!.value).toContain("frame-ancestors 'none'");
    expect(headers.map((h) => h.key)).not.toContain(CSP_REPORT_ONLY);
  });

  it("CSP_MODE=report-only falls back to report-only, with framing still blocked", () => {
    const headers = cspHeaders({ env: { ...env, CSP_MODE: "report-only" } });
    expect(headers).toEqual([
      { key: CSP_REPORT_ONLY, value: buildCsp({ env }) },
      { key: CSP_ENFORCED, value: "frame-ancestors 'none'" },
    ]);
    // The standalone header is the very directive the full policy carries.
    expect(buildCsp({ env })).toContain(headers[1]!.value);
  });

  it("only the exact value report-only turns enforcement off; a typo never weakens the policy", () => {
    expect(cspMode({})).toBe("enforce");
    expect(cspMode({ CSP_MODE: "" })).toBe("enforce");
    expect(cspMode({ CSP_MODE: "enforce" })).toBe("enforce");
    expect(cspMode({ CSP_MODE: "report_only" })).toBe("enforce");
    expect(cspMode({ CSP_MODE: "off" })).toBe("enforce");
    expect(cspMode({ CSP_MODE: " Report-Only " })).toBe("report-only");
  });

  it("is the same static string every time, with no nonce", () => {
    const [first] = cspHeaders({ env });
    expect(cspHeaders({ env })[0]).toEqual(first);
    expect(first!.value).not.toMatch(/nonce|strict-dynamic/);
  });
});
