/**
 * Phase 2.6 R2 part B: 20261226170000 on a project that already holds invites, limits and blocks (staging).
 * Takes away what that file adds, prepares rows as 20261226160* left them, and runs the file itself, in a
 * transaction that is always rolled back.
 */
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { afterAll, expect, inject, it } from "vitest";

const { dbUrl } = inject("supabase");
const sql = postgres(dbUrl, { max: 1, onnotice: () => {} });
const migration = readFileSync(
  new URL(
    "../../../../supabase/migrations/20261226170000_p26_mailboxes_and_limits.sql",
    import.meta.url,
  ),
  "utf8",
);
class Rollback extends Error {}

afterAll(() => sql.end({ timeout: 5 }));

it("keeps blocks working, joins invites of one mailbox and repairs a limit that is too high", async () => {
  let after: { invites: string[]; blocked: boolean[]; limits: unknown } | undefined;
  const run = sql.begin(async (tx) => {
    await tx.unsafe(`
      drop trigger auth_users_mailbox_limit on auth.users;
      drop function public.admin_list_email_invites(text, integer, timestamptz, uuid);
      drop function private.auth_users_mailbox_limit(), private.mailbox_full(bytea, bytea), private.clean_email(text);
      drop function private.mailbox_domains(text), private.email_forms(text), private.email_hashes(text),
        private.email_blocked(text), private.signups_per_mailbox_per_day();
      alter table public.app_settings drop constraint app_settings_email_signups_below_total;
      alter table private.signup_attempts drop column mailbox_hash, drop column confirmed_at;
      delete from private.signup_email_invites;
      insert into private.signup_email_invites (email, email_key, created_at) values
        ('first@me.com', 'first@me.com', now() - interval '2 days'),
        ('first+x@icloud.com', 'first@icloud.com', now() - interval '1 day'),
        ('second@pm.me', 'second@pm.me', now() - interval '1 day'),
        ('third@gmail.com', 'third@gmail.com', now()),
        (U&'\\202Apasted@x.pk\\202C', U&'\\202Apasted@x.pk\\202C', now()),
        ('mailto:second@pm.me', 'mailto:second@pm.me', now());
      update public.app_settings set signups_per_hour = 30, email_signups_per_hour = 40;
      select private.block_identity('email', private.keyed_hash('email:was.banned@protonmail.com'), 'banned', null, null);`);
    await tx.unsafe(migration);
    const invites = await tx<{ line: string }[]>`
      select email || ' ' || email_key as line from private.signup_email_invites order by email collate "C"`;
    const blocked = await tx<{ b: boolean }[]>`
      select private.email_blocked(x) as b
        from unnest(array['was.banned@protonmail.com', 'was.banned+1@proton.me', 'wasbanned@proton.me']) with ordinality u(x, n) order by n`;
    const [limits] =
      await tx`select signups_per_hour as total, email_signups_per_hour as email from public.app_settings`;
    after = { invites: invites.map((r) => r.line), blocked: blocked.map((r) => r.b), limits };
    throw new Rollback();
  });
  await expect(run).rejects.toBeInstanceOf(Rollback);
  expect(after).toEqual({
    invites: [
      "first@me.com first@icloud.com",
      "pasted@x.pk pasted@x.pk",
      "second@pm.me second@proton.me",
      "third@gmail.com third@gmail.com",
    ],
    blocked: [true, true, false],
    limits: { total: 30, email: 29 },
  });
});
