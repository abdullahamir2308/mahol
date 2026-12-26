/**
 * Phase 2.6 R8: the daily limit on codes by e-mail under real concurrency (separate connections through the
 * Data API). The hook's side is played by the test; nothing is sent.
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { Database } from "../../src/database.types";
import {
  consumeEmailSendAllowance,
  getSignInOptions,
  requestEmailCode,
} from "../../src/email-codes";

const { apiUrl, anonKey, dbUrl, serviceRoleKey } = inject("supabase");
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const sql = postgres(dbUrl, { max: 1, onnotice: () => {} });
const service = createClient<Database>(apiUrl, serviceRoleKey, noSession);
const run = randomUUID().slice(0, 8);
const address = (n: number) => `parallel-${run}-${n}@gmail.com`;

const permitHash = "a".repeat(64);

const ask = (email: string) =>
  requestEmailCode(service, { email, ip: "198.51.100.7", locale: "en", permitHash });
const hook = (email: string, permit: string | null = permitHash) =>
  consumeEmailSendAllowance(service, {
    user: { email },
    action: "signup",
    webhookId: `wh_${randomUUID()}`,
    sender: "test",
    permitHash: permit,
  });

async function clean() {
  await sql`delete from private.email_send_allowances`;
  await sql`delete from private.email_hook_decisions`;
  await sql`delete from private.email_send_days`;
  await sql`delete from private.signup_attempts`;
}
beforeEach(async () => {
  await clean();
  await sql`update public.app_settings set public_signup = true, email_sends_per_day = 10,
    email_sends_kept_for_members = 3, signups_per_connection_per_hour = 5000`;
  await sql`update private.email_sender set name = 'test', paused_until = null, pause_reason = null`;
});
afterAll(async () => {
  await clean();
  await sql`update public.app_settings set email_sends_per_day = 90, email_sends_kept_for_members = 30,
    signups_per_connection_per_hour = 20`;
  await sql.end({ timeout: 5 });
});

describe("codes by e-mail, all at once", () => {
  it("30 new addresses, 7 places: exactly 7 may ask, and only they took a sign-up place", async () => {
    const answers = await Promise.all(Array.from({ length: 30 }, (_, n) => ask(address(n))));
    expect(answers.filter((a) => a.allowed)).toHaveLength(7);
    expect(answers.filter((a) => a.reason === "daily_limit")).toHaveLength(23);
    expect((await sql`select count(*)::int as n from private.signup_attempts`)[0]?.n).toBe(7);

    // Each is sent, some while others still ask: the sum never passes the limit.
    const allowed = answers.flatMap((a, n) => (a.allowed ? [address(n)] : []));
    const [sent, late] = await Promise.all([
      Promise.all(allowed.map((email) => hook(email))),
      Promise.all(Array.from({ length: 10 }, (_, n) => ask(address(100 + n)))),
    ]);
    expect(sent.every((d) => d.allowed)).toBe(true);
    expect(late.some((a) => a.allowed)).toBe(false);
    expect((await sql`select new_accounts from private.email_send_days`)[0]?.new_accounts).toBe(7);
  });

  it("one permission, 20 hook calls: one e-mail", async () => {
    expect((await ask(address(1))).allowed).toBe(true);
    const decisions = await Promise.all(Array.from({ length: 20 }, () => hook(address(1))));
    expect(decisions.filter((d) => d.allowed)).toHaveLength(1);
    expect(decisions.filter((d) => d.reason === "no_allowance")).toHaveLength(19);
  });

  it("strangers calling at the same moment never use the permission up", async () => {
    for (let n = 0; n < 10; n++) {
      expect((await ask(address(n))).allowed).toBe(true);
      const strangers = (count: number) =>
        Array.from({ length: count }, (_, i) =>
          hook(address(n), i % 2 ? null : "b".repeat(64)).then((d) => d.allowed),
        );
      const [before, owner, after] = await Promise.all([
        Promise.all(strangers(10)),
        hook(address(n)),
        Promise.all(strangers(10)),
      ]);
      expect([...before, ...after]).not.toContain(true);
      expect(owner.allowed).toBe(true);
      await clean();
    }
  });

  it("direct calls never wait for the limit's lock", async () => {
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended('email_send_cap', 0))`;
      expect((await hook(address(2))).reason).toBe("no_allowance");
    });
  });

  it("only the server may ask; the page's options are public", async () => {
    const anon = createClient<Database>(apiUrl, anonKey, noSession);
    await expect(
      requestEmailCode(anon, { email: address(3), ip: null, locale: "en", permitHash }),
    ).rejects.toThrow();
    expect(await getSignInOptions(anon)).toEqual({ invite_only: false, email_codes: true });
  });
});
