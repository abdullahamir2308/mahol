import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { gateHint, gateHintIsFor } from "./lib/auth-profile-gate";
import { GATE_COOKIE, ONBOARDED_COOKIE, PATHNAME_HEADER } from "./lib/auth-paths";

const USER = "00000000-0000-4000-8000-000000000001";

const state: {
  userId: string | null;
  profile: Record<string, unknown> | null;
  profileError: { message: string } | null;
  profileQueries: number;
  /** What get_my_account_status answers; null = the call fails (database unreachable). */
  gate: { status: string; legal_version: string; legal_accepted: boolean } | null;
  gateReads: number;
} = {
  userId: null,
  profile: null,
  profileError: null,
  profileQueries: 0,
  gate: { status: "active", legal_version: "v1", legal_accepted: true },
  gateReads: 0,
};

vi.mock("./lib/supabase/proxy", () => ({
  updateSession: async () => ({
    userId: state.userId,
    applyTo: <T>(response: T) => response,
    supabase: {
      rpc: async (name: string) => {
        if (name !== "get_my_account_status") throw new Error(`unexpected rpc ${name}`);
        state.gateReads++;
        return state.gate
          ? { data: state.gate, error: null }
          : { data: null, error: { message: "timeout", code: "57014" } };
      },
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

beforeEach(() => {
  vi.stubEnv("SUPABASE_SECRET_KEY", "test-only-server-key");
  state.userId = null;
  state.profile = null;
  state.profileError = null;
  state.profileQueries = 0;
  state.gate = { status: "active", legal_version: "v1", legal_accepted: true };
  state.gateReads = 0;
});

describe("proxy", () => {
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

  it("leaves the CSP to next.config.ts (static, no per-request nonce)", async () => {
    for (const response of [await proxy(request("/")), await proxy(request("/plans"))]) {
      expect(response.headers.get("content-security-policy-report-only")).toBeNull();
      expect(
        response.headers.get("x-middleware-request-content-security-policy-report-only"),
      ).toBeNull();
    }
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

describe("proxy: account gate (Phase 2.5, G4)", () => {
  const onboardedCookies = { [ONBOARDED_COOKIE]: USER };
  beforeEach(() => {
    state.userId = USER;
    state.profile = onboarded;
  });

  it("sends people who have not accepted the current terms to /consent, keeping the page they wanted", async () => {
    state.gate = { status: "active", legal_version: "v2", legal_accepted: false };
    const response = await proxy(request("/p/123?ref=x", onboardedCookies));
    expect(response.status).toBe(307);
    expect(location(response)).toBe(`/consent?next=${encodeURIComponent("/p/123?ref=x")}`);
    // Not accepted: no hint is written, so the next request asks again.
    expect(response.cookies.get(GATE_COOKIE)).toBeUndefined();
  });

  it("gates /p/<id> only when somebody is signed in (a logged-out visitor can still read it)", async () => {
    state.userId = null;
    const loggedOut = await proxy(request("/p/123"));
    expect(location(loggedOut)).toBeNull();
    expect(state.gateReads).toBe(0);
  });

  it("lets accepted people through and remembers the answer for two minutes only", async () => {
    const response = await proxy(request("/plans", onboardedCookies));
    expect(location(response)).toBeNull();
    expect(state.gateReads).toBe(1);
    const hint = response.cookies.get(GATE_COOKIE);
    expect(gateHintIsFor(hint?.value, USER)).toBe(true);
    expect(hint?.httpOnly).toBe(true);
    expect(hint?.maxAge).toBe(120);
  });

  it("asks the database nothing while a hint for this user is fresh", async () => {
    state.gate = { status: "banned", legal_version: "v1", legal_accepted: true };
    const response = await proxy(
      request("/plans", { ...onboardedCookies, [GATE_COOKIE]: gateHint(USER, "v1")! }),
    );
    expect(location(response)).toBeNull();
    expect(state.gateReads).toBe(0);
  });

  it("ignores a hint that belongs to someone else", async () => {
    state.gate = { status: "active", legal_version: "v2", legal_accepted: false };
    const response = await proxy(
      request("/plans", { ...onboardedCookies, [GATE_COOKIE]: gateHint("someone-else", "v1")! }),
    );
    expect(state.gateReads).toBe(1);
    expect(location(response)).toBe(`/consent?next=${encodeURIComponent("/plans")}`);
  });

  it.each(["suspended", "banned"])(
    "sends %s people to the account-status screen",
    async (status) => {
      state.gate = { status, legal_version: "v1", legal_accepted: true };
      const response = await proxy(request("/plans", onboardedCookies));
      expect(location(response)).toBe(`/account-status?next=${encodeURIComponent("/plans")}`);
      expect(response.cookies.get(GATE_COOKIE)).toBeUndefined();
    },
  );

  it("sends a paused person with an unaccepted version to account-status, not consent", async () => {
    state.gate = { status: "suspended", legal_version: "v2", legal_accepted: false };
    const response = await proxy(request("/plans", onboardedCookies));
    expect(location(response)).toBe(`/account-status?next=${encodeURIComponent("/plans")}`);
  });

  it("sends a deleted account to the deleted page", async () => {
    state.gate = { status: "deleted", legal_version: "v1", legal_accepted: true };
    const response = await proxy(request("/plans", onboardedCookies));
    expect(location(response)).toBe("/auth/account-deleted");
  });

  it("fails closed on a status it does not know", async () => {
    state.gate = { status: "something-new", legal_version: "v1", legal_accepted: true };
    const response = await proxy(request("/plans", onboardedCookies));
    expect(location(response)).toBe(`/account-status?next=${encodeURIComponent("/plans")}`);
  });

  it.each(["/consent", "/account-status", "/settings/safety/export"])(
    "never gates %s, so sign out, download and delete work without accepting",
    async (path) => {
      state.gate = { status: "banned", legal_version: "v2", legal_accepted: false };
      const response = await proxy(request(path, onboardedCookies));
      expect(location(response)).toBeNull();
      expect(state.gateReads).toBe(0);
    },
  );

  it("lets the legal pages and public routes open without accepting, signed in or not", async () => {
    state.gate = { status: "active", legal_version: "v2", legal_accepted: false };
    for (const path of ["/terms", "/privacy", "/guidelines", "/", "/auth/continue"]) {
      const response = await proxy(request(path, onboardedCookies));
      expect(location(response), path).toBeNull();
    }
    expect(state.gateReads).toBe(0);
  });

  it("onboarding carries its own checkbox, so it is not sent to /consent (no loop)", async () => {
    state.profile = { ...onboarded, gender: null };
    state.gate = { status: "active", legal_version: "v1", legal_accepted: false };
    const onboarding = await proxy(request("/onboarding?next=%2Fp%2F9"));
    expect(location(onboarding)).toBeNull();
    // ... and a page behind it goes to onboarding first, not to /consent.
    const page = await proxy(request("/p/9"));
    expect(location(page)).toBe(`/onboarding?next=${encodeURIComponent("/p/9")}`);
  });

  it("an onboarded person with an unaccepted version goes to /consent, then onwards (no loop)", async () => {
    state.gate = { status: "active", legal_version: "v2", legal_accepted: false };
    expect(location(await proxy(request("/plans")))).toBe(
      `/consent?next=${encodeURIComponent("/plans")}`,
    );
    // After accepting, the hint and the database agree: the same request passes.
    state.gate = { status: "active", legal_version: "v2", legal_accepted: true };
    expect(location(await proxy(request("/plans")))).toBeNull();
  });

  it("does not lock people out when the gate can't be read (the layouts check again and fail closed)", async () => {
    state.gate = null;
    const response = await proxy(request("/plans", onboardedCookies));
    expect(location(response)).toBeNull();
    expect(response.cookies.get(GATE_COOKIE)).toBeUndefined();
  });
});
