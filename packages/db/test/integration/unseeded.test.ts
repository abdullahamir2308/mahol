/**
 * Phase 2.6 R2 part B: a new project (production) never gets seed.sql. The way from the first invite to the
 * first published plan must work with what the migrations alone provide. Takes away everything the seed adds,
 * runs the interests migration again, and does each step as the database sees it from Auth and the app, in a
 * transaction that is always rolled back. Works the same on `supabase db reset --no-seed`.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { afterAll, expect, inject, it } from "vitest";

const { dbUrl } = inject("supabase");
const sql = postgres(dbUrl, { max: 1, onnotice: () => {} });
const file = (path: string) =>
  readFileSync(new URL(`../../../../supabase/${path}`, import.meta.url), "utf8");
const migration = file("migrations/20261226170200_p26_interests.sql");
class Rollback extends Error {}

afterAll(() => sql.end({ timeout: 5 }));

async function rolledBack(work: (tx: postgres.TransactionSql) => Promise<void>) {
  const run = sql.begin(async (tx) => {
    await work(tx);
    throw new Rollback();
  });
  await expect(run).rejects.toBeInstanceOf(Rollback);
}

/** What seed.sql writes, taken away: settings back to their defaults, people, interests, chat filter words. */
async function removeSeed(tx: postgres.TransactionSql) {
  await tx.unsafe(`
    delete from auth.users;
    delete from public.interests;
    delete from public.moderation_terms;
    delete from private.signup_attempts;
    delete from private.signup_email_invites;
    do $$ declare c text; begin
      for c in select column_name from information_schema.columns
                where table_schema = 'public' and table_name = 'app_settings'
                  and column_default is not null and column_name not in ('id', 'legal_version')
      loop execute format('update public.app_settings set %I = default', c); end loop;
    end $$;`);
}

/** The error of a statement, without losing the transaction. */
async function refusal(
  tx: postgres.TransactionSql,
  run: (s: postgres.TransactionSql) => Promise<unknown>,
) {
  try {
    await tx.savepoint((s) => run(s));
    return "ok";
  } catch (error) {
    return (error as Error).message;
  }
}

it("from the first invite to the first published plan, without the seed", async () => {
  await rolledBack(async (tx) => {
    await removeSeed(tx);
    await tx.unsafe(migration);
    const email = "first.admin@example.pk";
    const id = randomUUID();
    const reserve = async () => {
      const [row] = await tx<{ reason: string }[]>`
        select public.reserve_email_signup(${email}, '203.0.113.9') ->> 'reason' as reason`;
      return row!.reason;
    };

    // Invited in the SQL editor, then signed up with a code by e-mail.
    expect(await reserve()).toBe("signup_closed");
    const [invite] = await tx`select private.add_email_invite(${email}) as result`;
    expect(invite!.result).toBe("added");
    expect(await reserve()).toBe("ok");
    const event = {
      metadata: { ip_address: "203.0.113.9" },
      user: { email, phone: "", identities: [], app_metadata: { provider: "email" } },
    };
    const [hook] = await tx`select private.hook_before_user_created(${tx.json(event)}) as answer`;
    expect(hook!.answer).toEqual({});
    await tx`insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at)
             values ('00000000-0000-0000-0000-000000000000', ${id}, 'authenticated', 'authenticated', ${email},
               '{}', '{"provider":"email","providers":["email"]}', now(), now())`;
    await tx`update auth.users set email_confirmed_at = now() where id = ${id}`;

    const asUser = async () => {
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: id, role: "authenticated" })}, true)`;
      await tx`set local role authenticated`;
    };

    // The sign-up form, with what the app can show: live cities, live categories and their interests.
    await asUser();
    const cities = await tx<{ id: string }[]>`select id from public.cities where is_live`;
    const interests = await tx<{ id: string }[]>`
      select i.id from public.interests i join public.categories c on c.id = i.category_id where c.is_live`;
    expect(cities.length).toBeGreaterThan(0);
    expect(interests).toHaveLength(13);
    const [legal] = await tx`select version from public.get_legal_version()`;
    await tx`select public.complete_onboarding('Sana', 'K', 'female', true, ${cities[0]!.id},
               ${interests.slice(0, 3).map((i) => i.id)}::uuid[], 'en', ${legal!.version as string})`;

    // First admin, by hand.
    await tx`reset role`;
    const [made] = await tx`select private.make_first_admin(${email}) as result`;
    expect(made!.result).toBe("done: this account is now an admin");

    // A plan: a draft at once, live only when the ID was checked or the setting is off.
    await asUser();
    const [plan] = await tx<{ id: string }[]>`
      insert into public.plans (host_id, category_id, city_id, title, starts_at, capacity, audience)
      select ${id}, (select id from public.categories where is_live and slug = 'sports'), ${cities[0]!.id},
             'First plan', now() + interval '2 days', 5, 'family' returning id`;
    const publish = (db: postgres.TransactionSql) =>
      db`update public.plans set status = 'published' where id = ${plan!.id}`;
    expect(await refusal(tx, publish)).toBe("host_check_required");
    await tx`update public.app_settings set hosts_need_checked_id = false`;
    expect(await refusal(tx, publish)).toBe("ok");
    const [live] = await tx`select status from public.plans where id = ${plan!.id}`;
    expect(live!.status).toBe("published");
    await tx`reset role`;
  });
});

it("the interests migration and the seed list the same, and neither minds the other", async () => {
  await rolledBack(async (tx) => {
    const list = () =>
      tx`select i.slug, i.name_en, i.name_ur, i.sort, c.slug as category
           from public.interests i join public.categories c on c.id = i.category_id order by i.slug`;
    const statement = /insert into public\.interests [\s\S]*?on conflict \(slug\) do nothing;/;
    await tx`delete from public.interests`;
    await tx.unsafe(migration);
    const fromMigration = await list();
    await tx`delete from public.interests`;
    const seed = statement.exec(file("seed.sql"))![0];
    await tx.unsafe(seed);
    expect(await list()).toEqual(fromMigration);
    expect(fromMigration).toHaveLength(13);

    // A project that has them keeps its own rows.
    await tx`update public.interests set name_en = 'Cricket (street)' where slug = 'cricket'`;
    const ids = await tx`select id, name_en from public.interests order by id`;
    await tx.unsafe(migration);
    await tx.unsafe(seed);
    expect(await tx`select id, name_en from public.interests order by id`).toEqual(ids);
  });
});
