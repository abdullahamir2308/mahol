import { requestEmailCode, SIGNUP_HOOK_MESSAGES, type Database } from "@mahol/db";
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createNonce } from "@/app/(auth)/sign-in/google-button";
import { INTEGRATION } from "@/app/p/[id]/_lib/integration-support";
import { handleEmailCodeRequest } from "@/lib/auth-email-code";
import { authSiteUrl } from "@/lib/auth-request";
import { authErrorCode } from "@/lib/auth-errors";
import { stackSql, startAuthServer, type AuthServer } from "../send-sms/auth-server";
import { startFakeGoogle, type FakeGoogle } from "./fake-google";

/**
 * Sign-in by e-mail code and with Google, end to end against the LOCAL stack (E2E_SUPABASE=1,
 * E2E_SUPABASE_ADMIN_KEY and Docker; the CI e2e job has all three). Real: Supabase Auth, its signed Send Email
 * hook, the deployed send-email function, the database. The function's `test` sender puts each message into the
 * stack's own mailbox. Google is played by fake-google.ts.
 *
 * It also records how this Auth version answers direct calls (docs/runbooks/deploy.md, "Send Email hook").
 */
const ADMIN_KEY = process.env.E2E_SUPABASE_ADMIN_KEY;
const MAILBOX = process.env.E2E_MAILBOX_URL ?? "http://127.0.0.1:54324";
const REFUSED = { status: 403, body: { msg: SIGNUP_HOOK_MESSAGES.emailRefused } };

describe.skipIf(!INTEGRATION || !ADMIN_KEY)("sign-in without a phone, through real Auth", () => {
  const apiUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "missing";
  const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient<Database>(apiUrl, ADMIN_KEY ?? "missing", noSession);
  const run = randomUUID().slice(0, 8);
  const address = (name: string) => `${name}-${run}@gmail.com`;
  const sql = (text: string) => stackSql(apiUrl, text);

  const client = (authUrl?: string) =>
    createClient<Database>(apiUrl, key, {
      ...noSession,
      ...(authUrl
        ? {
            global: {
              fetch: (input: RequestInfo | URL, init?: RequestInit) =>
                fetch(String(input).replace(`${apiUrl}/auth/v1`, authUrl), init),
            },
          }
        : {}),
    });

  /** Our own POST /auth/email-code, without Turnstile and the request limits. */
  const viaRoute = (
    email: string,
    locale: "en" | "ur" = "en",
    { authUrl, siteUrl = authSiteUrl("") }: { authUrl?: string; siteUrl?: string } = {},
  ) =>
    handleEmailCodeRequest(
      { email, turnstileToken: "tok", locale },
      {
        verifyCaptcha: async () => ({ ok: true }),
        limits: { check: async () => ({ allowed: true }), required: true },
        permission: (args) => requestEmailCode(admin, args),
        ip: "198.51.100.20",
        siteUrl,
        sendOtp: ({ email: to, shouldCreateUser, locale: language, redirectTo }) =>
          client(authUrl).auth.signInWithOtp({
            email: to,
            options: {
              shouldCreateUser,
              data: { locale: language },
              emailRedirectTo: redirectTo,
            },
          }),
        log: () => {},
      },
    );

  async function messagesTo(email: string) {
    const response = await fetch(
      `${MAILBOX}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`,
    );
    return ((await response.json()) as { messages: { Subject: string }[] }).messages;
  }
  /** Newest first. */
  const codeFor = async (email: string) =>
    /\d{8}/.exec((await messagesTo(email))[0]?.Subject ?? "")?.[0] ?? "";
  const sent = () =>
    Number(sql("select coalesce(sum(new_accounts + members), 0) from private.email_send_days"));
  const userId = (email: string) => sql(`select id from auth.users where email = '${email}'`);
  /** Auth sends one code per address each second. */
  const pause = () => new Promise((resolve) => setTimeout(resolve, 1100));

  async function call(method: string, path: string, body?: unknown, token?: string) {
    const response = await fetch(`${apiUrl}/auth/v1${path}`, {
      method,
      headers: {
        apikey: key,
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  }

  const cleanUp = () => {
    sql(`delete from auth.users where email like '%-${run}@gmail.com'`);
    sql(`delete from private.signup_email_invites where email like '%-${run}@gmail.com'`);
    sql("delete from private.signup_attempts");
    sql("delete from private.email_send_allowances");
    sql("delete from private.email_send_days");
    sql(`update public.app_settings set public_signup = true, email_sends_per_day = 90,
           email_sends_kept_for_members = 30`);
    sql("update private.email_sender set paused_until = null, pause_reason = null");
  };
  beforeAll(async () => {
    cleanUp();
    // The function's first call after `supabase start` loads its code, which may take longer than Auth waits.
    await fetch(`${apiUrl}/functions/v1/send-email`, { method: "POST", body: "{}" });
  }, 60_000);
  beforeEach(() => void sql("update public.app_settings set public_signup = false"));
  afterAll(cleanUp);

  it("an invited person joins with the code, and signs in again with the next one", async () => {
    const email = address("invited");
    sql(`select private.add_email_invite('${email}')`);
    expect(await viaRoute(email, "ur")).toEqual({ status: 200, body: { ok: true } });
    expect((await messagesTo(email))[0]?.Subject).toContain("ماحول");
    const first = await client().auth.verifyOtp({
      email,
      token: await codeFor(email),
      type: "email",
    });
    expect(first.error).toBeNull();
    expect(first.data.user?.id).toBe(userId(email));

    await pause();
    expect((await viaRoute(email)).status).toBe(200);
    expect(await messagesTo(email)).toHaveLength(2);
    const wrong = await client().auth.verifyOtp({ email, token: "00000000", type: "email" });
    expect(authErrorCode(wrong.error, { step: "verify", method: "email" })).toBe(
      "invalid_email_code",
    );
    const again = await client().auth.verifyOtp({
      email,
      token: await codeFor(email),
      type: "email",
    });
    expect(again.data.user?.id).toBe(first.data.user?.id);
  }, 30_000);

  it("an uninvited one gets a clear answer; no e-mail, no account, no place used", async () => {
    const email = address("stranger");
    const before = sent();
    expect(await viaRoute(email)).toEqual({
      status: 403,
      body: { ok: false, error: "signup_closed" },
    });
    expect([await messagesTo(email), userId(email), sent()]).toEqual([[], "", before]);
  });

  it("at the day's limit new people wait, and people with an account still sign in", async () => {
    const [member, newcomer] = [address("member"), address("newcomer")];
    sql("update public.app_settings set public_signup = true");
    await viaRoute(member);
    const session = await client().auth.verifyOtp({
      email: member,
      token: await codeFor(member),
      type: "email",
    });
    expect(session.error).toBeNull();
    sql(
      `update public.app_settings set email_sends_per_day = ${sent() + 1}, email_sends_kept_for_members = 5000`,
    );
    try {
      expect(await viaRoute(newcomer)).toEqual({
        status: 429,
        body: { ok: false, error: "email_day_limit" },
      });
      await pause();
      expect((await viaRoute(member)).status).toBe(200);
      await pause();
      expect((await viaRoute(member)).body).toMatchObject({ error: "email_day_limit" });
    } finally {
      sql(
        "update public.app_settings set email_sends_per_day = 90, email_sends_kept_for_members = 30",
      );
    }
    expect(await messagesTo(newcomer)).toEqual([]);
  }, 30_000);

  it("no direct call to Auth sends anything or uses anything up", async () => {
    const [member, nobody] = [address("direct"), address("nobody")];
    sql("update public.app_settings set public_signup = true");
    await viaRoute(member);
    const { data } = await client().auth.verifyOtp({
      email: member,
      token: await codeFor(member),
      type: "email",
    });
    const token = data.session?.access_token;
    expect(token).toBeTruthy();
    await pause();
    const places = () => sql("select count(*) from private.signup_attempts");
    const before = [sent(), places(), (await messagesTo(member)).length];

    // The same answer, whether the address has an account or not.
    const known = await call("POST", "/otp", { email: member });
    const unknown = await call("POST", "/otp", { email: nobody });
    expect(known).toMatchObject(REFUSED);
    expect(unknown).toEqual(known);

    const password = "not-a-real-password-1";
    // What a signed-in person can ask for.
    expect(await call("PUT", "/user", { email: address("changed") }, token)).toMatchObject(REFUSED);
    expect(await call("GET", "/reauthenticate", undefined, token)).toMatchObject(REFUSED);
    // Where Auth itself tells known and unknown addresses apart; no setting changes that.
    expect(await call("POST", "/recover", { email: member })).toMatchObject(REFUSED);
    expect((await call("POST", "/recover", { email: nobody })).status).toBe(200);
    expect((await call("POST", "/otp", { email: nobody, create_user: false })).status).toBe(422);
    expect(await call("POST", "/signup", { email: nobody, password })).toMatchObject(REFUSED);
    expect((await call("POST", "/signup", { email: member, password })).status).toBe(200);
    for (const type of ["signup", "email_change"])
      for (const email of [member, nobody])
        expect((await call("POST", "/resend", { email, type })).status).toBe(200);

    expect([sent(), places(), (await messagesTo(member)).length]).toEqual(before);
    expect(await messagesTo(nobody)).toEqual([]);
    expect(await messagesTo(address("changed"))).toEqual([]);
    expect(userId(nobody)).toBe("");
  }, 30_000);

  it("a stranger who asks at the same moment never gets in the way", async () => {
    sql("update public.app_settings set public_signup = true");
    const [member, newcomer] = [address("race"), address("race-new")];
    await viaRoute(member);
    await client().auth.verifyOtp({ email: member, token: await codeFor(member), type: "email" });

    let done = false;
    const answers: number[] = [];
    const stranger = async (path: string, email: string) => {
      while (!done) {
        const body = { email, password: "not-a-real-password-1" };
        const answer = call("POST", path, body).then(({ status }) => answers.push(status));
        await Promise.all([answer, new Promise((resolve) => setTimeout(resolve, 300))]);
      }
    };
    const strangers = [
      ...Array.from({ length: 3 }, () => stranger("/otp", member)),
      ...Array.from({ length: 3 }, () => stranger("/otp", newcomer)),
      stranger("/signup", newcomer),
    ];
    try {
      for (let round = 1; round <= 5; round++) {
        await pause();
        for (const email of [member, newcomer]) {
          expect(await viaRoute(email)).toEqual({ status: 200, body: { ok: true } });
          expect(await messagesTo(email)).toHaveLength(round + (email === member ? 1 : 0));
        }
      }
      // Refused calls go on, and the last code sent is still the one that works.
      await pause();
      for (const email of [member, newcomer]) {
        const token = await codeFor(email);
        expect((await client().auth.verifyOtp({ email, token, type: "email" })).error).toBeNull();
      }
    } finally {
      done = true;
      await Promise.all(strangers);
    }
    expect(answers.length).toBeGreaterThan(30);
    expect(await messagesTo(member)).toHaveLength(6);
    expect(await messagesTo(newcomer)).toHaveLength(5);
  }, 60_000);

  it("three accounts a day for one mailbox: the fourth right code gets words, not a raw error", async () => {
    sql("update public.app_settings set public_signup = true");
    const spellings = [1, 2, 3, 4].map((n) => `mailbox-${n}`);
    // One Gmail mailbox, four spellings, all asked for before the first is confirmed.
    const emails = spellings.map((name) => `mailbox+${name}-${run}@gmail.com`);
    for (const email of emails) expect((await viaRoute(email)).status).toBe(200);
    const results = [];
    for (const email of emails) {
      const token = await codeFor(email);
      const { error } = await client().auth.verifyOtp({ email, token, type: "email" });
      results.push(error && authErrorCode(error, { step: "verify", method: "email" }));
    }
    expect(results).toEqual([null, null, null, "email_verify_failed"]);
    // From then on the page doesn't send a code at all.
    await pause();
    expect(await viaRoute(emails[3]!)).toEqual({
      status: 429,
      body: { ok: false, error: "signup_limit" },
    });

    // The reservations are forgotten after 25 hours, and the limit with them. The fourth account is still
    // there, unconfirmed: Auth would send it a code without asking the sign-up hook.
    sql("delete from private.signup_attempts");
    const before = sent();
    expect(await call("POST", "/otp", { email: emails[3] })).toMatchObject(REFUSED);
    const password = "not-a-real-password-1";
    expect(await call("POST", "/signup", { email: emails[3], password })).toMatchObject(REFUSED);
    await call("POST", "/resend", { email: emails[3], type: "signup" });
    expect(await messagesTo(emails[3]!)).toHaveLength(1);
    expect(sent()).toBe(before);
  }, 60_000);

  it("hosted Auth accepts the redirect address when its site_url is the site; else nothing is sent", async () => {
    sql("update public.app_settings set public_signup = true");
    const hosted = await startAuthServer(apiUrl, {
      GOTRUE_SITE_URL: "https://mahol.example",
      GOTRUE_URI_ALLOW_LIST: "",
    });
    try {
      const at = (siteUrl: string) => ({ authUrl: hosted.url, siteUrl });
      const email = address("hosted");
      expect((await viaRoute(email, "en", at("https://other.example"))).body).toMatchObject({
        error: "email_failed",
      });
      expect(await messagesTo(email)).toEqual([]);
      expect((await viaRoute(email, "en", at("https://mahol.example"))).status).toBe(200);
      expect(await messagesTo(email)).toHaveLength(1);
    } finally {
      hosted.stop();
    }
  }, 90_000);

  describe("with Google", () => {
    let google: FakeGoogle | undefined;
    let auth: AuthServer | undefined;
    beforeAll(async () => {
      google = await startFakeGoogle();
      auth = await startAuthServer(apiUrl, google.env, google.dockerArgs);
    }, 90_000);
    afterAll(async () => {
      auth?.stop();
      await google?.close();
    });

    async function signIn(email: string, claims: Record<string, unknown> = {}, rawNonce?: string) {
      const nonce = await createNonce();
      const token = google!.proof({ sub: `sub-${email}`, email, nonce: nonce.hashed, ...claims });
      return client(auth!.url).auth.signInWithIdToken({
        provider: "google",
        token,
        nonce: rawNonce ?? nonce.raw,
      });
    }
    const errorOf = (error: unknown) => authErrorCode(error, { step: "verify", method: "google" });

    it("an invited person joins; the same address by e-mail code is the same account", async () => {
      const email = address("google");
      sql(`select private.add_email_invite('${email}')`);
      const joined = await signIn(email, { picture: "https://example.com/photo.jpg" });
      expect(joined.error).toBeNull();
      expect((await viaRoute(email)).status).toBe(200);
      const byCode = await client().auth.verifyOtp({
        email,
        token: await codeFor(email),
        type: "email",
      });
      expect(byCode.data.user?.id).toBe(joined.data.user?.id);
      // Google's photo isn't used.
      expect(
        sql(
          `select coalesce(avatar_path, '') from public.profiles where id = '${joined.data.user?.id}'`,
        ),
      ).toBe("");
    }, 30_000);

    it("an uninvited one gets a clear answer and no account", async () => {
      const email = address("google-stranger");
      expect(errorOf((await signIn(email)).error)).toBe("signup_closed");
      expect(userId(email)).toBe("");
    });

    it("refuses a stolen proof (another one-time value), another app's, and an unverified address", async () => {
      const email = address("google-bad");
      sql(`select private.add_email_invite('${email}')`);
      const other = await createNonce();
      expect(errorOf((await signIn(email, {}, other.raw)).error)).toBe("google_failed");
      expect(errorOf((await signIn(email, { nonce: undefined })).error)).toBe("google_failed");
      const aud = "somebody-else.apps.googleusercontent.com";
      expect(errorOf((await signIn(email, { aud, azp: aud })).error)).toBe("google_failed");
      expect(errorOf((await signIn(email, { email_verified: false })).error)).toBe(
        "invalid_account",
      );
      expect(userId(email)).toBe("");
    });
  });
});
