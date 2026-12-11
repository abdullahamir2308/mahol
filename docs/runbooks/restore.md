# Runbook: restore the production database

Skeleton from docs/ops.md §10.4 and §11. Use it for data corruption or loss. For a bad deploy use `rollback.md` instead. Verify the Supabase dashboard wording below against the current UI when you first use it, and update this file.

## Know your options

| Option | Availability | Data loss | When |
|---|---|---|---|
| Daily backup, restored into a **new project** and repointed | Pro plan, daily backups (§3.6) | up to 24 h | default |
| Point-in-time recovery (PITR) | optional add-on, enable at Stage 1 (§11.2) | seconds | once enabled |
| Logical dump you took before a risky change | only if you made one | none up to the dump | planned operations |

The release workflow records the latest backup in its job summary ("Snapshot point"), so you can see what existed at release time.

## Before you start (5 minutes)

1. Declare an incident (`incident.md`). Put the site in maintenance if users could write bad data: turn off write features by flag, or disable signups.
2. Decide the target time. If you can pinpoint when the damage began, restore to just before it.
3. Stop writers: disable pg_cron jobs, pause Edge Function webhooks.
4. Record: project ref, backup id/time, who is doing it.

## Restore into a new project

1. Supabase dashboard, Database, Backups: choose the backup (or PITR time) and use Restore to new project. Name it `mahol-prod-restore-YYYYMMDD`, region `ap-south-1`.
2. Wait for it to become healthy. Note the new project ref.
3. Verify without touching production: `supabase link --project-ref <new ref>` on a throwaway checkout, then check row counts of `profiles`, `plans`, `plan_members`; check the newest `created_at`; run a read-only pgTAP subset or a manual `select` of known records.
4. Check what the restore does not carry over: Auth settings and the phone provider (Twilio), API keys, Storage objects (restore them separately), Edge Function secrets, pg_cron jobs (see `supabase/migrations`), custom SMTP. Recreate them from `infra/MANUAL.md` and the Terraform `supabase_project` module.

## Repoint the app

1. Vercel, project, Production environment variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY`. Redeploy production, because these values are inlined at build: run `release.yml` for a new patch tag (preferred), or use Redeploy on the latest production deployment in the Vercel dashboard.
2. GitHub Environment `production`: `SUPABASE_PROJECT_REF`, `NEXT_PUBLIC_SUPABASE_*` and the DB password and keys secrets, so future releases migrate the right database.
3. Terraform: `terraform import` the new project into the production state under `module.supabase.supabase_project.this` (remove the old one from state, do not destroy it yet). See `infra/README.md`.
4. Users: sessions from the old project are invalid on the new one (different JWT secret). Expect everyone to sign in again. Say so on the status page.
5. Re-enable the pg_cron jobs and webhooks you disabled; re-enable flags one at a time.

## After

1. Keep the old project paused for at least 7 days before deleting it (evidence, rollback of the restore).
2. Reconcile data written to the old project after the restore point if any can be recovered: export from the old project and re-apply by script reviewed by Abdullah.
3. Write the incident note and fix the root cause. Add what you learned here.

## Practice

Run this against **staging** once before launch and then quarterly: restore the latest staging backup into a new project, repoint a preview, record how long it took. A restore nobody has practised is a hope, not a plan.
