import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ONBOARDED_COOKIE, PATHNAME_HEADER } from "./lib/auth-paths";

const USER = "00000000-0000-4000-8000-000000000001";

const state: {
  userId: string | null;
  profile: Record<string, unknown> | null;
  profileError: { message: string } | null;
  profileQueries: number;
} = { userId: null, profile: null, profileError: null, profileQueries: 0 };

vi.mock("./lib/supabase/proxy", () => ({
  updateSession: async () => ({
    userId: state.userId,
    applyTo: <T>(response: T) => response,
    supabase: {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              state.profileQueries++;
              return { data: state.profile, error: state.profileError };
            },
          }),
        }),
      }),
    },
  }),
}));

const { proxy } = await import("./proxy");

const onboarded = {
  first_name: "Ali",
  last_initial: "R",
  gender: "male",
  is_18_confirmed: true,
  city_id: "c",
};

function request(path: string, cookies: Record<string, string> = {}) {
  const req = new NextRequest(new URL(path, "http://localhost:3000"));
  for (const [name, value] of Object.entries(cookies)) req.cookies.set(name, value);
  return req;
}

function location(response: Response): string | null {
  const value = response.headers.get("location");
  if (!value) return null;
  const url = new URL(value);
  return `${url.pathname}${url.search}`;
}

describe("proxy", () => {
  beforeEach(() => {
    state.userId = null;
    state.profile = null;
    state.profileError = null;
    state.profileQueries = 0;
  });

  it.each(["/", "/p/123", "/sign-in?next=%2Fplans", "/auth/continue", "/api/health"])(
    "lets logged-out users open public route %s",
    async (path) => {
      const response = await proxy(request(path));
      expect(location(response)).toBeNull();
      // The current path is forwarded to Server Components for `next` values.
      expect(response.headers.get("x-middleware-request-" + PATHNAME_HEADER)).toBe(path);
    },
  );

  it("sends logged-out users on protected routes to sign-in with the return URL", async () => {
    const response = await proxy(request("/plans?tab=going"));
    expect(response.status).toBe(307);
    expect(location(response)).toBe(`/sign-in?next=${encodeURIComponent("/plans?tab=going")}`);
  });

  it("protects onboarding too", async () => {
    const response = await proxy(request("/onboarding?next=%2Fp%2F9"));
    expect(location(response)).toBe(`/sign-in?next=${encodeURIComponent("/p/9")}`);
  });

  it("lets signed-in users finish onboarding", async () => {
    state.userId = USER;
    const response = await proxy(request("/onboarding"));
    expect(location(response)).toBeNull();
    expect(state.profileQueries).toBe(0);
  });

  it("sends signed-in users without a finished profile to onboarding", async () => {
    state.userId = USER;
    state.profile = { ...onboarded, gender: null };
    const response = await proxy(request("/discover"));
    expect(location(response)).toBe("/onboarding");
    const deep = await proxy(request("/plans"));
    expect(location(deep)).toBe("/onboarding?next=%2Fplans");
  });

  it("lets onboarded users through and remembers it in a cookie", async () => {
    state.userId = USER;
    state.profile = onboarded;
    const response = await proxy(request("/plans"));
    expect(location(response)).toBeNull();
    expect(response.cookies.get(ONBOARDED_COOKIE)?.value).toBe(USER);
    expect(response.cookies.get(ONBOARDED_COOKIE)?.httpOnly).toBe(true);
  });

  it("skips the profile query when the onboarded cookie matches the user", async () => {
    state.userId = USER;
    const response = await proxy(request("/plans", { [ONBOARDED_COOKIE]: USER }));
    expect(location(response)).toBeNull();
    expect(state.profileQueries).toBe(0);
  });

  it("ignores an onboarded cookie that belongs to someone else", async () => {
    state.userId = USER;
    state.profile = { ...onboarded, city_id: null };
    const response = await proxy(request("/plans", { [ONBOARDED_COOKIE]: "someone-else" }));
    expect(location(response)).toBe("/onboarding?next=%2Fplans");
  });

  it("sets x-request-id on passes and redirects, and forwards it to the app", async () => {
    const pass = await proxy(request("/"));
    const id = pass.headers.get("x-request-id");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(pass.headers.get("x-middleware-request-x-request-id")).toBe(id);
    const redirect = await proxy(request("/plans"));
    expect(redirect.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("sends a report-only CSP with a fresh nonce, and forwards it so Next.js nonces its scripts", async () => {
    const pass = await proxy(request("/"));
    const csp = pass.headers.get("content-security-policy-report-only") ?? "";
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/]{22}==' 'strict-dynamic'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(pass.headers.get("x-middleware-request-content-security-policy-report-only")).toBe(csp);
    const again = await proxy(request("/"));
    expect(again.headers.get("content-security-policy-report-only")).not.toBe(csp);
    const redirect = await proxy(request("/plans"));
    expect(redirect.headers.get("content-security-policy-report-only")).toContain("default-src");
  });

  it("keeps a well-formed incoming request id and replaces a forged one", async () => {
    const keep = new NextRequest("http://localhost:3000/", {
      headers: { "x-request-id": "vercel-abc12345" },
    });
    expect((await proxy(keep)).headers.get("x-request-id")).toBe("vercel-abc12345");
    const forged = new NextRequest("http://localhost:3000/", {
      headers: { "x-request-id": "bad id level=error" },
    });
    // A fresh UUID replaces it. (Not `not.toContain("bad")`: a random UUID can contain "bad".)
    expect((await proxy(forged)).headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("does not lock people out when the profile can't be read", async () => {
    state.userId = USER;
    state.profileError = { message: "timeout" };
    const response = await proxy(request("/plans"));
    expect(location(response)).toBeNull();
    expect(response.cookies.get(ONBOARDED_COOKIE)).toBeUndefined();
  });
});
