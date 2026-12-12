import { afterEach, describe, expect, it, vi } from "vitest";
import { supabaseCookieOptions, supabasePublicEnv } from "./env";

describe("supabasePublicEnv", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("prefers the publishable key", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_x");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    expect(supabasePublicEnv()).toEqual({ url: "http://127.0.0.1:54321", key: "sb_publishable_x" });
  });

  it("falls back to the anon key", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    expect(supabasePublicEnv().key).toBe("anon");
  });

  it("throws when the URL is missing", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "k");
    expect(() => supabasePublicEnv()).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });
});

describe("supabaseCookieOptions", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is Secure in production and not in development", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(supabaseCookieOptions()).toEqual({ secure: true });
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("APP_ENV", "");
    vi.stubEnv("NEXT_PUBLIC_APP_ENV", "");
    expect(supabaseCookieOptions()).toEqual({ secure: false });
    vi.stubEnv("APP_ENV", "production");
    expect(supabaseCookieOptions()).toEqual({ secure: true });
  });
});
