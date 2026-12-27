# Supabase

This directory holds the local configuration for your Supabase project, along with the migrations, functions, and seed data you add over time. Commit it to version control, but leave out local CLI state such as `.temp/` and any file with secrets, like `functions/.env`.

Run `supabase --help` to see what the CLI can do, or read the [local development guide](https://supabase.com/docs/guides/local-development).

[Supabase](https://supabase.com) is an open source Postgres development platform.

## Mahol rules

- `migrations/`: forward-only, expand/contract (`docs/ops.md` §10.3). Destructive statements
  (drops, renames, column type changes, truncate) need a `-- contract: <reason>` header; the
  `@mahol/db` lint enforces it. Never edit a migration that has been pushed to `main`.
- `seed.sql`: demo data for **local and staging only**.
- Test OTP numbers (`config.jsonc` `test_otp`, code `123456`, no SMS sent): +923000000001..05 are
  seeded, onboarded demo users. **+923000000091..93 are reserved for fresh-signup e2e**: they have
  no seed rows (and must never get any); a test signs up through the real UI, then deletes the
  account (`e2e/fixtures/auth.ts`). Seeded demo users occupy +923000000001..40.
- **Unfinished accounts** are deleted daily (`mahol-unfinished-accounts`, 01:37 UTC) 30 days after they
  were created. `private.account_is_unfinished` holds the whole rule. A new table that holds something a
  person did must be added there if having a row should keep the account. If onboarding ever saves in
  steps, or the gender stops being locked, the rule must change with it. Accounts marked `seed` and the
  numbers +923000000000..99 are never deleted. Known limit: a direct API call can keep an unfinished
  account (`accept_legal_terms`, saving one interest or a gender, or `seed: true` in one's own user
  metadata). Harmless: only the clean-up misses it.
- `tests/`: pgTAP. `000_helpers` creates a `tests` schema of SECURITY DEFINER helpers (with
  EXECUTE for anon/authenticated so tests can impersonate users) and `999_teardown` drops it, so
  it exists only during a run.

> **Never run `supabase test db --linked` (or `--remote`, or with `--db-url` pointing at
> staging/production).** The helper file commits a privileged `tests` schema and the suites insert
> fixture users into `auth.users`. Run pgTAP only against the local stack or CI's ephemeral one:
> `pnpm db:test`.
