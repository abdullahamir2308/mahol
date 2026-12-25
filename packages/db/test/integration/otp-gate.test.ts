/**
 * Phase 2.5 G1: the one-time send allowance under real concurrency, and the ban list through the
 * real Auth server (sign-up hook and auth.admin.deleteUser, which runs as supabase_auth_admin).
 * Uses the reserved test numbers …0092 and …0093 (config.jsonc test_otp): no SMS is ever sent.
 */
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { Database } from "../../src/database.types";
import {
  adminLiftPhoneBlock,
  consumeOtpSendAllowance,
  createOtpSendAllowance,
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
  const sent = await client.auth.signInWithOtp({ phone });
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

describe("phone ban list through Supabase Auth", () => {
  it("refuses a banned person after account deletion until an admin lifts the block", async () => {
    const first = await signIn(BANNED);
    expect(first.error).toBeNull();
    await sql`update public.profiles set status = 'banned' where id = ${first.userId}`;
    expect((await service.auth.admin.deleteUser(first.userId as string)).error).toBeNull();

    const refused = await signIn(BANNED);
    expect(refused.error?.message).toContain("phone_blocked");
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
    expect((await signIn(SUSPENDED)).error?.message).toContain("phone_blocked");
    const [block] = await sql<{ days: number }[]>`
      select round(extract(epoch from expires_at - now()) / 86400)::int as days
        from private.phone_blocks where phone_hash = private.phone_hash(${SUSPENDED})`;
    expect(block?.days).toBe(90);
  });
});
