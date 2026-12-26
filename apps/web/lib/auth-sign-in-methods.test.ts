import type { MaholClient } from "@mahol/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isInAppBrowser } from "./auth-in-app-browser";
import { googleClientId, loadAuthSettings, loadSignInMethods } from "./auth-sign-in-methods";

const ID = "123-abc.apps.googleusercontent.com";
const client = (data: unknown, error: unknown = null) =>
  ({ rpc: async () => ({ data, error }) }) as unknown as MaholClient;
const READY = { invite_only: true, email_codes: true };
const all = { phone: true, email: true, google: true };

afterEach(() => vi.unstubAllEnvs());

describe("loadSignInMethods", () => {
  const load = (settings: typeof all | null, options: unknown, clientId: string | null = null) =>
    loadSignInMethods(client(options), { settings: Promise.resolve(settings), clientId });

  it("staging today: no Google id, no hook, so the phone form only", async () => {
    expect(await load(all, { invite_only: true, email_codes: false })).toEqual({
      phone: true,
      email: false,
      googleClientId: null,
      inviteOnly: true,
    });
  });

  it("production: Google and e-mail, no phone", async () => {
    expect(await load({ ...all, phone: false }, READY, ID)).toEqual({
      phone: false,
      email: true,
      googleClientId: ID,
      inviteOnly: true,
    });
  });

  it("needs both Auth and our side for each", async () => {
    expect((await load({ ...all, email: false }, READY)).email).toBe(false);
    expect((await load({ ...all, google: false }, READY, ID)).googleClientId).toBeNull();
  });

  it("offers no phone form that Auth didn't confirm", async () => {
    const none = { phone: false, email: false, googleClientId: null };
    expect(await load(null, null)).toMatchObject(none);
    expect(await load({ phone: false, email: false, google: false }, null, ID)).toMatchObject(none);
    expect(await load(null, READY)).toMatchObject({ phone: false, email: true });
  });
});

describe("loadAuthSettings", () => {
  it("reads Auth's public list, and gives null for anything else", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "k");
    const answer = (body: unknown, status = 200) =>
      vi.fn(async () => new Response(JSON.stringify(body), { status }));
    const ok = answer({ external: { phone: false, email: true, google: true } });
    expect(await loadAuthSettings(ok)).toEqual({ phone: false, email: true, google: true });
    expect(ok).toHaveBeenCalledWith("https://x.supabase.co/auth/v1/settings", expect.anything());
    expect(await loadAuthSettings(answer({}, 500))).toBeNull();
    expect(await loadAuthSettings(answer({}))).toBeNull();
  });
});

describe("googleClientId", () => {
  it("takes the built-in value; a server's own only locally; nothing malformed", () => {
    expect(googleClientId({ APP_ENV: "production" }, ID)).toBe(ID);
    expect(googleClientId({ APP_ENV: "staging", NEXT_PUBLIC_GOOGLE_CLIENT_ID: ID }, "")).toBeNull();
    expect(googleClientId({ APP_ENV: "test", NEXT_PUBLIC_GOOGLE_CLIENT_ID: ID }, "")).toBe(ID);
    expect(googleClientId({}, "evil.example")).toBeNull();
  });
});

describe("isInAppBrowser", () => {
  const iPhone =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
  const android = "Mozilla/5.0 (Linux; Android 15; Pixel 8";
  const chrome = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36";
  it.each([
    [
      "Instagram on iPhone",
      `${iPhone} Mobile/15E148 Instagram 380.0.0.28.109 (iPhone16,2; iOS 18_5)`,
    ],
    ["Facebook on Android", `${android} Build/AP4A; wv) ${chrome} [FB_IAB/FB4A;FBAV/500.0.0;]`],
    ["TikTok", `${iPhone} Mobile/15E148 musical_ly_39.0.0 BytedanceWebview/d8a21c6`],
    ["WhatsApp", `${iPhone} Mobile/15E148 WhatsApp/25.1`],
    ["any Android web view", `${android}; wv) Version/4.0 ${chrome}`],
    ["a bare iPhone web view", `${iPhone} Mobile/15E148`],
  ])("yes: %s", (_name, ua) => expect(isInAppBrowser(ua)).toBe(true));
  it.each([
    ["Chrome on Android", `${android}) ${chrome}`],
    ["Safari", `${iPhone} Version/18.5 Mobile/15E148 Safari/604.1`],
    ["Chrome on iPhone", `${iPhone} CriOS/138.0 Mobile/15E148 Safari/604.1`],
    ["desktop Chrome", `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome}`],
    ["nothing", null],
  ])("no: %s", (_name, ua) => expect(isInAppBrowser(ua)).toBe(false));
});
