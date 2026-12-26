/**
 * Phase 2.5 G1: the one-time send allowance under real concurrency, and the ban list through the
 * real Auth server (sign-up hook and auth.admin.deleteUser, which runs as supabase_auth_admin).
 * Uses the reserved test numbers …0092 and …0093 (config.jsonc test_otp): no SMS is ever sent.
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import type { Database } from "../../src/database.types";
import {
  adminLiftPhoneBlock,
  consumeOtpSendAllowance,
  createOtpSendAllowance,
  isPhoneBlockedForSignup,
} from "../../src/phone-gate";

const { apiUrl, anonKey, dbUrl, serviceRoleKey } = inject("supabase");
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const sql = postgres(dbUrl, { max: 1, onnotice: () => {} });
const service = createClient<Database>(apiUrl, serviceRoleKey, noSession);
const anon = () => createClient<Database>(apiUrl, anonKey, noSession);
const BANNED = "923000000092";
const SUSPENDED = "923000000093";
const ADMIN = "923000000003";
const CODE = "123456";

async function reset() {
  await sql`delete from auth.users where phone in (${BANNED}, ${SUSPENDED})`;
  await sql`delete from private.phone_blocks
             where phone_hash in (private.phone_hash(${BANNED}), private.phone_hash(${SUSPENDED}))`;
}

async function signIn(phone: string) {
  const client = anon();
  let sent = await client.auth.signInWithOtp({ phone });
  // Auth sends one code per number every 5 seconds, and another test file may just have used this one.
  for (let i = 0; i < 6 && sent.error?.code === "over_sms_send_rate_limit"; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    sent = await client.auth.signInWithOtp({ phone });
  }
  if (sent.error) return { client, error: sent.error, userId: null };
  const verified = await client.auth.verifyOtp({ phone, token: CODE, type: "sms" });
  return { client, error: verified.error, userId: verified.data.user?.id ?? null };
}

beforeAll(reset);
afterAll(async () => {
  await reset();
  await sql.end({ timeout: 5 });
});

describe("one-time send allowance", () => {
  it("lets exactly one of many simultaneous sends through", async () => {
    for (let round = 0; round < 5; round++) {
      expect((await createOtpSendAllowance(service, BANNED)).allowed).toBe(true);
      const decisions = await Promise.all(
        Array.from({ length: 20 }, () =>
          consumeOtpSendAllowance(service, {
            user: { phone: BANNED },
            webhookId: `wh_${randomUUID()}`,
          }),
        ),
      );
      expect(decisions.filter((d) => d.allowed)).toHaveLength(1);
      expect(decisions.filter((d) => d.reason === "no_allowance")).toHaveLength(19);
    }
  });

  it("lets only one of many simultaneous deliveries of one webhook id send", async () => {
    await createOtpSendAllowance(service, BANNED);
    const webhookId = `wh_${randomUUID()}`;
    const decisions = await Promise.all(
      Array.from({ length: 10 }, () =>
        consumeOtpSendAllowance(service, { user: { phone: BANNED }, webhookId }),
      ),
    );
    expect(decisions.every((d) => d.reason === "ok")).toBe(true);
    expect(decisions.filter((d) => d.allowed)).toHaveLength(1);
    expect(decisions.filter((d) => !d.replayed)).toHaveLength(1);
  });

  it("is closed to the public key", async () => {
    await expect(createOtpSendAllowance(anon(), BANNED)).rejects.toMatchObject({
      sqlState: "42501",
    });
    await expect(
      consumeOtpSendAllowance(anon(), { user: { phone: BANNED }, webhookId: "wh_anon" }),
    ).rejects.toMatchObject({ sqlState: "42501" });
  });
});

describe("hourly limit", () => {
  const phones = (count: number, block: number) =>
    Array.from({ length: count }, (_, i) => `9230000${block}${String(i).padStart(4, "0")}`);
  const allow = (numbers: string[]) =>
    Promise.all(numbers.map((phone) => createOtpSendAllowance(service, phone)));
  const send = (phone: string) =>
    consumeOtpSendAllowance(service, { user: { phone }, webhookId: `wh_${randomUUID()}` });
  const setCap = (cap: number) => sql`update public.app_settings set sms_sends_per_hour = ${cap}`;
  let before: number;

  beforeAll(async () => {
    const [row] = await sql<{ cap: number }[]>`
      select sms_sends_per_hour as cap from public.app_settings`;
    before = row!.cap;
  });
  beforeEach(() => sql`delete from private.sms_hook_decisions`);
  afterAll(async () => {
    await setCap(before);
    await sql`delete from private.sms_hook_decisions`;
    await sql`delete from private.otp_send_allowances`;
  });

  it("lets exactly the limit through when more allowed sends arrive at once", async () => {
    const cap = 12;
    await setCap(cap);
    for (let round = 0; round < 3; round++) {
      await sql`delete from private.sms_hook_decisions`;
      const numbers = phones(20, 1);
      await allow(numbers);
      // With direct calls in between, which must neither count nor take a place.
      const [announced, direct] = await Promise.all([
        Promise.all(numbers.map(send)),
        Promise.all(phones(20, 2).map(send)),
      ]);
      expect(announced.filter((d) => d.allowed)).toHaveLength(cap);
      expect(announced.filter((d) => d.reason === "send_cap_reached")).toHaveLength(20 - cap);
      expect(direct.every((d) => d.reason === "no_allowance")).toBe(true);
      const [row] = await sql<{ n: number }[]>`
        select count(*)::int as n from private.sms_hook_decisions where allowed`;
      expect(row?.n).toBe(cap);
    }
  });

  it("while its lock is held, direct calls don't wait, and an allowed send fails instead of going out", async () => {
    await setCap(5);
    const [phone, stranger] = phones(2, 3) as [string, string];
    await allow([phone]);
    await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended('sms_send_cap', 0))`;
      expect((await send(stranger)).reason).toBe("no_allowance");
      await expect(send(phone)).rejects.toMatchObject({ sqlState: "55P03" });
    });
    const sent = await sql`select 1 from private.sms_hook_decisions where allowed`;
    expect(sent).toHaveLength(0);
    // Nothing was recorded, so the allowance is still there; using it now is counted.
    expect((await send(phone)).allowed).toBe(true);
  });
});

describe("phone ban list through Supabase Auth", () => {
  it("refuses a banned person after account deletion until an admin lifts the block", async () => {
    const first = await signIn(BANNED);
    expect(first.error).toBeNull();
    await sql`update public.profiles set status = 'banned' where id = ${first.userId}`;
    // The account is still there: they can sign in, to read why.
    expect(await isPhoneBlockedForSignup(service, `+${BANNED}`)).toBe(false);
    expect((await service.auth.admin.deleteUser(first.userId as string)).error).toBeNull();

    const refused = await signIn(BANNED);
    // Not "phone_blocked": anyone can make this call (the message is that of the Send SMS hook).
    expect(refused.error).toMatchObject({ status: 403, message: "sms_refused: no_allowance" });
    expect(await isPhoneBlockedForSignup(service, `+${BANNED}`)).toBe(true);
    expect((await anon().rpc("check_phone_signup_block", { p_phone: BANNED })).error?.code).toBe(
      "42501",
    );
    expect(await sql`select 1 from auth.users where phone = ${BANNED}`).toHaveLength(0);

    const admin = await signIn(ADMIN);
    expect(admin.error).toBeNull();
    expect(await adminLiftPhoneBlock(admin.client, `+${BANNED}`, "integration test")).toBe(true);
    const again = await signIn(BANNED);
    expect(again.error).toBeNull();
    expect(again.userId).not.toBe(first.userId);
  });

  it("blocks a suspended person for 90 days after account deletion", async () => {
    const user = await signIn(SUSPENDED);
    expect(user.error).toBeNull();
    await sql`update public.profiles set status = 'suspended' where id = ${user.userId}`;
    expect((await service.auth.admin.deleteUser(user.userId as string)).error).toBeNull();
    expect((await signIn(SUSPENDED)).error?.message).toBe("sms_refused: no_allowance");
    expect(await isPhoneBlockedForSignup(service, `+${SUSPENDED}`)).toBe(true);
    const [block] = await sql<{ days: number }[]>`
      select round(extract(epoch from expires_at - now()) / 86400)::int as days
        from private.phone_blocks where phone_hash = private.phone_hash(${SUSPENDED})`;
    expect(block?.days).toBe(90);
  });
});
