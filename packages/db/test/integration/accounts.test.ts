/**
 * Phase 2.6 R2: accounts without a phone, under real concurrency and through the real Auth server. Mail
 * goes to the local mail catcher only; the confirmation token is read from the database instead.
 * Google can't be asked from a test, so its hook event and its identity rows are written as Supabase Auth
 * writes them; deleting goes through Auth.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from "vitest";
import { reserveEmailSignup, SIGNUP_HOOK_MESSAGES } from "../../src/accounts";
import { requestEmailCode } from "../../src/email-codes";
import type { Database } from "../../src/database.types";

const { apiUrl, anonKey, dbUrl, serviceRoleKey } = inject("supabase");
const noSession = { auth: { persistSession: false, autoRefreshToken: false } };
const sql = postgres(dbUrl, { max: 2, onnotice: () => {} });
const service = createClient<Database>(apiUrl, serviceRoleKey, noSession);
const anon = () => createClient<Database>(apiUrl, anonKey, noSession);

// Unique per run, so nothing left by another run can get in the way.
const run = randomUUID().slice(0, 8);
const DOMAIN = `r2-${run}.example.pk`;
type Settings = {
  public_signup: boolean;
  signups_per_hour: number;
  signups_per_connection_per_hour: number;
  email_signups_per_hour: number;
};
type Db = postgres.Sql | postgres.TransactionSql;
let before: Settings;

const googleEvent = (sub: string, email: string, ip = "203.0.113.9") => ({
  metadata: { ip_address: ip },
  user: {
    email: email.toLowerCase(),
    phone: "",
    identities: [],
    app_metadata: { provider: "google", providers: ["google"] },
    user_metadata: { sub, email, email_verified: true },
  },
});
const emailEvent = (email: string) => ({
  metadata: { ip_address: "203.0.113.9" },
  user: { email, phone: "", identities: [], app_metadata: { provider: "email" } },
});
async function hook(db: postgres.Sql, event: object): Promise<string> {
  const [row] = await db<{ answer: { error?: { message: string } } }[]>`
    select private.hook_before_user_created(${db.json(event as postgres.JSONValue)}) as answer`;
  return row?.answer.error?.message ?? "ok";
}
async function googleAccount(sub: string, email: string): Promise<string> {
  const id = randomUUID();
  await sql.begin(async (tx) => {
    await tx`insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data,
               raw_app_meta_data, created_at, updated_at, confirmation_token, recovery_token,
               email_change_token_new, email_change)
             values ('00000000-0000-0000-0000-000000000000', ${id}, 'authenticated', 'authenticated',
               ${email.toLowerCase()}, now(), '{}', '{"provider":"google","providers":["google"]}', now(), now(),
               '', '', '', '')`;
    await linkGoogle(tx, id, sub, email);
  });
  return id;
}
const linkGoogle = (db: Db, userId: string, sub: string, email: string) =>
  db`insert into auth.identities (user_id, provider, provider_id, identity_data, created_at, updated_at)
     values (${userId}, 'google', ${sub}, ${db.json({ sub, email, email_verified: true })}, now(), now())`;

beforeAll(async () => {
  const [row] = await sql<Settings[]>`
    select public_signup, signups_per_hour, signups_per_connection_per_hour, email_signups_per_hour from public.app_settings`;
  before = row!;
});
beforeEach(async () => {
  await sql`delete from private.signup_attempts`;
  await sql`update public.app_settings set public_signup = true, signups_per_hour = 100,
              signups_per_connection_per_hour = 100, email_signups_per_hour = 99`;
});
afterAll(async () => {
  await sql`delete from auth.users where email like ${"%" + run + "%"}`;
  await sql`delete from private.phone_blocks where kind <> 'phone'`;
  await sql`delete from private.signup_attempts`;
  await sql`update public.app_settings set ${sql(before)}`;
  await sql.end({ timeout: 5 });
});

/** Our server asks for a code: the permit goes to Auth in the redirect address. */
async function askForCode(client: ReturnType<typeof anon>, email: string) {
  const permit = randomBytes(32).toString("base64url");
  const permitHash = createHash("sha256").update(permit).digest("hex");
  const answer = await requestEmailCode(service, {
    email,
    ip: "203.0.113.9",
    locale: "en",
    permitHash,
  });
  if (!answer.allowed) return { answer, error: null };
  const { error } = await client.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `http://127.0.0.1:3000/?permit=${permit}` },
  });
  return { answer, error };
}

describe("limits on new accounts", () => {
  it("50 sign-ups at the same moment never pass the limit in total", async () => {
    const pool = postgres(dbUrl, { max: 50, onnotice: () => {} });
    try {
      await Promise.all(Array.from({ length: 50 }, () => pool`select pg_sleep(0.05)`));
      await sql`update public.app_settings set signups_per_hour = 12, email_signups_per_hour = 11`;
      for (let round = 0; round < 3; round++) {
        await sql`delete from private.signup_attempts`;
        const answers = await Promise.all(
          Array.from({ length: 50 }, (_, i) =>
            hook(
              pool,
              googleEvent(`${run}-${round}-${i}`, `p${i}.${round}@${DOMAIN}`, `198.51.100.${i}`),
            ),
          ),
        );
        expect(answers.filter((a) => a === "ok")).toHaveLength(12);
        expect(answers.filter((a) => a === SIGNUP_HOOK_MESSAGES.limit)).toHaveLength(38);
        const [row] = await sql`select count(*)::int as n from private.signup_attempts`;
        expect(row?.n).toBe(12);
      }
    } finally {
      await pool.end({ timeout: 5 });
    }
  });

  it("50 e-mail reservations at once stop at the e-mail limit and leave places for Google", async () => {
    await sql`update public.app_settings set signups_per_hour = 20, email_signups_per_hour = 8`;
    const reserved = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        reserveEmailSignup(service, `m${i}@${DOMAIN}`, `198.51.100.${i}`),
      ),
    );
    expect(reserved.filter((r) => r.allowed)).toHaveLength(8);
    expect(reserved.filter((r) => r.reason === "email_limit")).toHaveLength(42);
    expect(await hook(sql, googleEvent(`${run}-after`, `after@${DOMAIN}`))).toBe("ok");
  });

  it("40 spellings of one mailbox at once: three accounts, and the owner is never kept out", async () => {
    const pool = postgres(dbUrl, { max: 40, onnotice: () => {} });
    const owner = `mailbox${run}@gmail.com`;
    try {
      const spellings = Array.from({ length: 40 }, (_, i) => `mail.box${run}+${i}@gmail.com`);
      const reserve = (emails: string[]) =>
        Promise.all(emails.map((m, i) => reserveEmailSignup(service, m, `198.51.100.${i}`)));
      // A stranger asks for codes, at the same moment as the owner.
      const first = await reserve([...spellings, owner]);
      expect(first.map((r) => r.reason)).toEqual(Array(41).fill("ok"));

      // Someone who can read the mailbox types all the codes at the same moment.
      const accounts = spellings.map((email) => ({ id: randomUUID(), email }));
      for (const { id, email } of accounts)
        await sql`insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
                  values ('00000000-0000-0000-0000-000000000000', ${id}, 'authenticated', 'authenticated', ${email},
                    '{}', '{"provider":"email","providers":["email"]}', now(), now())`;
      const confirmed = await Promise.all(
        accounts.map(({ id }) =>
          pool`update auth.users set email_confirmed_at = now() where id = ${id}`.then(
            () => "ok",
            (error: Error) => error.message,
          ),
        ),
      );
      expect(confirmed.filter((c) => c === "ok")).toHaveLength(3);
      expect(confirmed.filter((c) => c === "mailbox_limit")).toHaveLength(37);
      const [row] = await sql`
        select count(*)::int as n from auth.users where email like ${`mail.box${run}+%`} and email_confirmed_at is not null`;
      expect(row?.n).toBe(3);

      // From then on no code is sent for a new spelling; the three sign in as before.
      const again = await reserve(spellings);
      expect(again.filter((r) => r.reason === "existing_account")).toHaveLength(3);
      expect(again.filter((r) => r.reason === "email_limit")).toHaveLength(37);
      expect((await reserveEmailSignup(service, `free@${DOMAIN}`, "198.51.100.1")).reason).toBe(
        "ok",
      );
    } finally {
      await pool.end({ timeout: 5 });
    }
  });

  it("through Auth: with ten codes of a stranger open, the owner joins; a fourth account is refused", async () => {
    const at = (part: string) => `real${run}${part}@icloud.com`;
    const join = async (email: string) => {
      const client = anon();
      const { answer, error } = await askForCode(client, email);
      if (!answer.allowed) return answer.reason;
      expect(error).toBeNull();
      const [user] = await sql<{ token: string }[]>`
        select confirmation_token as token from auth.users where email = ${email}`;
      const verified = await client.auth.verifyOtp({ token_hash: user!.token, type: "email" });
      return verified.error ? verified.error.message : "ok";
    };
    for (let i = 0; i < 10; i++) await reserveEmailSignup(service, at(`+s${i}`), "198.51.100.7");
    expect([
      await join(at("")),
      await join(at("+a")),
      await join(at("+b")),
      await join(at("+c")),
    ]).toEqual(["ok", "ok", "ok", "email_limit"]);
  });

  it("one connection keeps to its own limit, Google and e-mail together", async () => {
    await sql`update public.app_settings set signups_per_connection_per_hour = 7`;
    const pool = postgres(dbUrl, { max: 10, onnotice: () => {} });
    try {
      const [google, email, elsewhere] = await Promise.all([
        Promise.all(
          Array.from({ length: 10 }, (_, i) =>
            hook(pool, googleEvent(`${run}-c${i}`, `c${i}@${DOMAIN}`)),
          ),
        ),
        Promise.all(
          Array.from({ length: 10 }, (_, i) =>
            reserveEmailSignup(service, `d${i}@${DOMAIN}`, "203.0.113.9"),
          ),
        ),
        reserveEmailSignup(service, `other@${DOMAIN}`, "198.51.100.200"),
      ]);
      const allowed =
        google.filter((a) => a === "ok").length + email.filter((r) => r.allowed).length;
      expect(allowed).toBe(7);
      expect(elsewhere.reason).toBe("ok");
    } finally {
      await pool.end({ timeout: 5 });
    }
  });

  it("a permit isn't used up by who asks first: the Send Email hook ends it (email-codes.ts)", async () => {
    const pool = postgres(dbUrl, { max: 20, onnotice: () => {} });
    try {
      const email = `once@${DOMAIN}`;
      expect((await reserveEmailSignup(service, email, "203.0.113.9")).reason).toBe("ok");
      const answers = await Promise.all(
        Array.from({ length: 20 }, () => hook(pool, emailEvent(email))),
      );
      expect(answers.every((a) => a === "ok")).toBe(true);
    } finally {
      await pool.end({ timeout: 5 });
    }
  });
});

describe("through Supabase Auth", () => {
  it("refuses direct e-mail sign-ups, creates nothing and uses up nothing", async () => {
    const email = `direct@${DOMAIN}`;
    const byCode = await anon().auth.signInWithOtp({ email });
    expect(byCode.error).toMatchObject({
      status: 403,
      message: SIGNUP_HOOK_MESSAGES.emailRefused,
    });
    const byPassword = await anon().auth.signUp({ email, password: "correct horse battery" });
    expect(byPassword.error?.message).toBe(SIGNUP_HOOK_MESSAGES.emailRefused);
    expect(await sql`select 1 from auth.users where email = ${email}`).toHaveLength(0);
    expect(await sql`select 1 from private.signup_attempts`).toHaveLength(0);
    expect(
      (await anon().rpc("reserve_email_signup", { p_email: email, p_connection: "" })).error?.code,
    ).toBe("42501");
  });

  it("a stranger's sign-up during someone's permit creates nothing, and the owner joins", async () => {
    const email = `owner@${DOMAIN}`;
    const password = "correct horse battery";
    const permitHash = "a".repeat(64);
    expect(
      (await requestEmailCode(service, { email, ip: "203.0.113.9", locale: "en", permitHash }))
        .allowed,
    ).toBe(true);
    // The stranger calls Auth directly, while the code is announced.
    const stranger = await anon().auth.signUp({ email, password });
    expect(stranger.error?.message).toBe(SIGNUP_HOOK_MESSAGES.emailRefused);
    expect(await sql`select 1 from auth.users where email = ${email}`).toHaveLength(0);

    const owner = anon();
    expect(await askForCode(owner, email)).toMatchObject({ answer: { reason: "ok" }, error: null });
    const [created] = await sql<{ id: string; token: string }[]>`
      select id, confirmation_token as token from auth.users where email = ${email}`;
    // Not confirmed yet: a password from a stranger is worth nothing now or later.
    await anon().auth.signUp({ email, password });
    expect((await anon().auth.signInWithPassword({ email, password })).error).not.toBeNull();
    const verified = await owner.auth.verifyOtp({ token_hash: created!.token, type: "email" });
    expect(verified.error).toBeNull();
    expect(verified.data.user?.id).toBe(created!.id);
    expect((await anon().auth.signInWithPassword({ email, password })).error?.code).toBe(
      "invalid_credentials",
    );
    expect(
      (await owner.auth.updateUser({ password: "another long password" })).error,
    ).not.toBeNull();
    expect(
      await requestEmailCode(service, { email, ip: "203.0.113.9", locale: "en", permitHash }),
    ).toEqual({ allowed: true, new_account: false, reason: "existing_account" });
  });

  it("an unconfirmed account doesn't keep the owner's Google account out", async () => {
    const email = `squatted@${DOMAIN}`;
    // Somebody asked for a code on our page and never typed it.
    expect((await askForCode(anon(), email)).error).toBeNull();
    const [user] = await sql<{ id: string }[]>`select id from auth.users where email = ${email}`;
    // As Auth does it: link Google, drop the unconfirmed sign-in, confirm.
    await linkGoogle(sql, user!.id, `${run}-owner`, email);
    await sql`delete from auth.identities where user_id = ${user!.id} and provider = 'email'`;
    await sql`update auth.users set email_confirmed_at = now() where id = ${user!.id}`;
    const saved = await sql`
      update public.profiles set gender = 'female', is_18_confirmed = true where id = ${user!.id} returning id`;
    expect(saved).toHaveLength(1);
  });

  it("a banned person who deletes the account can't come back by any way", async () => {
    const sub = `${run}-banned`;
    const local = `ba.nned.${run}`;
    const id = await googleAccount(sub, `${local}@gmail.com`);
    await sql`update public.profiles set status = 'banned' where id = ${id}`;
    expect((await service.auth.admin.deleteUser(id)).error).toBeNull();

    // The same number, the same address, a dotted or "+" version of it, and e-mail instead of Google.
    for (const [s, email] of [
      [sub, `someone.else.${run}@gmail.com`],
      [`${run}-new`, `${local}@gmail.com`],
      [`${run}-new`, `banned${run}+again@googlemail.com`],
    ] as const) {
      expect(await hook(sql, googleEvent(s, email))).toBe(SIGNUP_HOOK_MESSAGES.limit);
    }
    for (const email of [`${local}@gmail.com`, `banned${run}+x@gmail.com`]) {
      expect((await reserveEmailSignup(service, email, "203.0.113.9")).reason).toBe("blocked");
      expect((await anon().auth.signInWithOtp({ email })).error?.message).toBe(
        SIGNUP_HOOK_MESSAGES.emailRefused,
      );
    }
    const [row] = await sql`select count(*)::int as n from private.signup_attempts`;
    expect(row?.n).toBe(0);
  });

  it("a suspended person who deletes the account stays out for 90 days", async () => {
    const sub = `${run}-suspended`;
    const id = await googleAccount(sub, `suspended.${run}@gmail.com`);
    await sql`update public.profiles set status = 'suspended' where id = ${id}`;
    expect((await service.auth.admin.deleteUser(id)).error).toBeNull();
    const rows = await sql`
      select kind, round(extract(epoch from expires_at - now()) / 86400)::int as days from private.phone_blocks
       where phone_hash in (private.identity_hash('google', ${sub}),
                            private.identity_hash('email', ${`suspended${run}@gmail.com`})) order by kind`;
    expect([...rows]).toEqual([
      { kind: "email", days: 90 },
      { kind: "google", days: 90 },
    ]);
  });
});

describe("two bans on one mailbox at the same moment", () => {
  it("two moderators banning each other's choice both finish, and every account is banned", async () => {
    const pool = postgres(dbUrl, { max: 2, onnotice: () => {} });
    const staff = [randomUUID(), randomUUID()];
    try {
      for (const [i, id] of staff.entries()) {
        await sql`insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_user_meta_data,
                    raw_app_meta_data, created_at, updated_at)
                  values ('00000000-0000-0000-0000-000000000000', ${id}, 'authenticated', 'authenticated',
                    ${`mod${i}@${DOMAIN}`}, now(), '{}', '{"provider":"email","providers":["email"]}', now(), now())`;
        await sql`update public.profiles set role = 'moderator', gender = 'male', is_18_confirmed = true where id = ${id}`;
      }
      const ban = (moderator: string, user: string, linked: string) =>
        pool.begin(async (tx) => {
          await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: moderator, role: "authenticated" })}, true)`;
          await tx`set local role authenticated`;
          await tx`select public.admin_ban_with_linked(${user}, array[${linked}]::uuid[])`;
        });
      for (let round = 0; round < 10; round++) {
        const local = `cro.ss.${round}.${run}`;
        const a = await googleAccount(`${run}-xa${round}`, `${local}@gmail.com`);
        const b = await googleAccount(
          `${run}-xb${round}`,
          `${local.replaceAll(".", "")}@gmail.com`,
        );
        await Promise.all([ban(staff[0]!, a, b), ban(staff[1]!, b, a)]);
        const rows =
          await sql`select 1 from public.profiles where id in (${a}, ${b}) and status = 'banned'`;
        expect(rows).toHaveLength(2);
      }
    } finally {
      await pool.end({ timeout: 5 });
    }
  });

  it("unbanning one while the other is banned keeps the address blocked", async () => {
    for (let round = 0; round < 10; round++) {
      const local = `sh.ared.${round}.${run}`;
      const a = await googleAccount(`${run}-sa${round}`, `${local}@gmail.com`);
      const b = await googleAccount(`${run}-sb${round}`, `${local.replaceAll(".", "")}@gmail.com`);
      await sql`update public.profiles set status = 'banned' where id = ${a}`;
      await Promise.all([
        sql`update public.profiles set status = 'active' where id = ${a}`,
        sql`update public.profiles set status = 'banned' where id = ${b}`,
      ]);
      const rows = await sql<{ email: boolean; first: boolean; second: boolean }[]>`
        select private.phone_hash_blocked(private.identity_hash('email', ${`${local}@gmail.com`})) as email,
               private.phone_hash_blocked(private.identity_hash('google', ${`${run}-sa${round}`})) as first,
               private.phone_hash_blocked(private.identity_hash('google', ${`${run}-sb${round}`})) as second`;
      expect(rows[0]).toEqual({ email: true, first: false, second: true });
    }
  });
});

describe("a ban and a new identity at the same moment", () => {
  it.each(["ban first", "link first"])("%s: the Google account is listed", async (order) => {
    const sub = `${run}-${order.replace(" ", "-")}`;
    const email = `race.${order.split(" ")[0]}@${DOMAIN}`;
    const id = await googleAccount(`${sub}-old`, email);
    const [a, b] = [postgres(dbUrl, { max: 1 }), postgres(dbUrl, { max: 1 })];
    try {
      const ban = (tx: Db) => tx`update public.profiles set status = 'banned' where id = ${id}`;
      const link = (tx: Db) => linkGoogle(tx, id, sub, email);
      const [first, second] = order === "ban first" ? [ban, link] : [link, ban];
      let waiting: Promise<unknown> = Promise.resolve();
      await a.begin(async (tx) => {
        await first(tx);
        let done = false;
        waiting = second(b).then(() => (done = true));
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(done).toBe(false); // It waits for the first one.
      });
      await waiting;
      const listed = await sql`
        select 1 from private.phone_blocks where phone_hash = private.identity_hash('google', ${sub})`;
      expect(listed).toHaveLength(1);
    } finally {
      await a.end({ timeout: 5 });
      await b.end({ timeout: 5 });
    }
  });
});
