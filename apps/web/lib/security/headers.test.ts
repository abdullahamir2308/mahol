import { describe, expect, it } from "vitest";
import {
  buildCsp,
  createNonce,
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

  it("allows self, the nonce, Supabase (https + wss), Turnstile, Sentry and PostHog", () => {
    const csp = buildCsp({ nonce: "abc123==", env });
    expect(directive(csp, "script-src")).toBe(
      "script-src 'self' 'nonce-abc123==' 'strict-dynamic' https://challenges.cloudflare.com",
    );
    expect(directive(csp, "connect-src")).toBe(
      "connect-src 'self' https://abc.supabase.co wss://abc.supabase.co https://o1.ingest.de.sentry.io https://eu.i.posthog.com https://eu-assets.i.posthog.com https://challenges.cloudflare.com",
    );
    expect(directive(csp, "img-src")).toBe("img-src 'self' data: blob: https://abc.supabase.co");
    expect(directive(csp, "frame-src")).toBe("frame-src https://challenges.cloudflare.com");
    expect(directive(csp, "report-uri")).toBe(
      "report-uri https://o1.ingest.de.sentry.io/api/42/security/?sentry_key=k3y",
    );
    for (const d of [
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ]) {
      expect(csp).toContain(d);
    }
    expect(csp).not.toContain("unsafe-eval");
  });

  it("leaves out services that aren't configured; dev adds eval only", () => {
    const local = buildCsp({
      nonce: "n",
      dev: true,
      env: { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" },
    });
    expect(directive(local, "connect-src")).toBe(
      "connect-src 'self' http://127.0.0.1:54321 ws://127.0.0.1:54321 https://challenges.cloudflare.com",
    );
    expect(directive(local, "script-src")).toContain("'unsafe-eval'");
    expect(local).not.toContain("report-uri");
    expect(local).not.toContain("posthog");
  });
});

describe("helpers", () => {
  it("nonces are 128-bit base64 and unique", () => {
    const a = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(createNonce()).not.toBe(a);
  });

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
      "Content-Security-Policy": "frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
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
