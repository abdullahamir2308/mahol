/**
 * Phase 2.5 G1: the consent migration (20261226110200) on a database where public sign-up is already
 * open (the existing staging project) and on one where it is closed (a new production project). pgTAP
 * only sees the finished schema, so this puts the schema back to just before that file and runs the
 * file itself, inside a transaction that is always rolled back.
 */
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { afterAll, describe, expect, inject, it } from "vitest";

const { dbUrl } = inject("supabase");
const sql = postgres(dbUrl, { max: 1, onnotice: () => {} });
const migration = readFileSync(
  new URL("../../../../supabase/migrations/20261226110200_p25_legal_consent.sql", import.meta.url),
  "utf8",
);

class Rollback extends Error {}

async function upgrade(
  publicSignup: boolean,
  check: (tx: postgres.TransactionSql) => Promise<void>,
) {
  const run = sql.begin(async (tx) => {
    await tx.unsafe(`
      drop trigger app_settings_check_signup_legal on public.app_settings;
      alter table public.app_settings drop column legal_version, drop column allow_placeholder_legal;
      drop table public.legal_acceptances, public.legal_document_sets cascade;
      do $$ declare f regprocedure; begin
        for f in select p.oid::regprocedure from pg_proc p
                  where p.proname in ('check_signup_legal', 'publish_legal_version', 'legal_acceptances_append_only',
                    'record_legal_acceptance', 'accept_legal_terms', 'get_legal_version', 'get_my_account_status',
                    'complete_onboarding') and p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
        loop execute 'drop function ' || f; end loop;
      end $$;
      create function public.complete_onboarding(text, text, public.gender, boolean, uuid, uuid[], text)
        returns void language sql as '';
      update public.app_settings set public_signup = ${publicSignup};`);
    await tx.unsafe(migration);
    await check(tx);
    throw new Rollback();
  });
  await expect(run).rejects.toBeInstanceOf(Rollback);
}

const settings = (tx: postgres.TransactionSql) =>
  tx`select public_signup, allow_placeholder_legal, legal_version from public.app_settings`;

afterAll(() => sql.end({ timeout: 5 }));

describe("consent migration on an existing project", () => {
  it("sign-up already open (staging): stays open, and the placeholder is allowed", async () => {
    await upgrade(true, async (tx) => {
      expect(await settings(tx)).toEqual([
        { public_signup: true, allow_placeholder_legal: true, legal_version: "draft-1" },
      ]);
      // Later writes to the row pass the lock as well.
      await tx`update public.app_settings set public_signup = false`;
      await tx`update public.app_settings set public_signup = true`;
    });
  });

  it("sign-up closed (production): starts locked", async () => {
    await upgrade(false, async (tx) => {
      expect(await settings(tx)).toEqual([
        { public_signup: false, allow_placeholder_legal: false, legal_version: "draft-1" },
      ]);
      await expect(
        tx.savepoint((sp) => sp`update public.app_settings set public_signup = true`),
      ).rejects.toMatchObject({ message: "legal_placeholder" });
    });
  });
});
