# Runbook: backups and restoring the production database

docs/ops.md §10.4. Use it for data corruption or loss. For a bad deploy use `rollback.md`.

## What exists

| What | Where | How often | Kept |
|---|---|---|---|
| Our own backup (free plan) | private Cloudflare R2 bucket, `db/`, encrypted | nightly 21:23 UTC (`backup.yml`) | about 7 days; the newest 3 files are never deleted by the script |
| Ids of deleted accounts | same bucket, `ledger/`, encrypted | hourly (`deletion-ledger.yml`) | 38 days |
| Supabase daily backups | the dashboard | Pro plan only | 7 days |

Up to **24 hours of changes can be lost** on the free plan, more if GitHub runs the schedule late or backups have failed (the heartbeat alerts at 26 hours, `oncall.md`).

`state/accounts` in the same bucket holds the number of accounts of the last backup. A backup **fails, stores nothing and deletes nothing** when there are no confirmed accounts (e-mail or phone) although there were some, or fewer than half of the 10 or more of last time. The public log only says that it stopped at a safety check; the reason is in the Better Stack incident. If so many people really deleted their accounts, delete `state/accounts` in the bucket and run it again.

**In a backup:** all rows of the `auth`, `public`, `private` and `storage` schemas (accounts, identities, bans, plans, chat, reports, consent, file *records*), the list of migrations, the cron jobs, and the Vault key `phone_hash_key`. **Not in it:** the schema itself (it is in `supabase/migrations`), sessions and one-time tokens (people sign in again), Auth's own audit log, the list of deleted account ids (the ledger has it), the health job's memory of the cron jobs, and:

- **Files.** Plan cover photos are not backed up: after a restore into a new project they are gone unless the old project can still be read. ID photos for host checks are deliberately not backed up: pending checks must be sent in again.
- **Other Vault entries** (`notify_url`, `notify_secret`, `purge_url`, `purge_secret`, `health_heartbeat_url`): a release writes the first four again; the last is typed again.
- **Settings outside the database:** Auth settings and hooks, API keys, function secrets (Terraform and `release.yml`).

**The Vault key.** The ban list and every other hash depend on `phone_hash_key`. A new project makes its own, under which no banned person matches. The backup carries the old one, readable only after decryption; the restore puts it back. It is never printed, never on a command line and never stored unencrypted. Losing the age key means losing the backups and this key with them.

**Privacy, how long deleted data can stay:**

| Where | Normally | At the latest |
|---|---|---|
| Backups (all of a person's data as it was) | 7 days | **35 days**, only when backups have been failing: the script keeps the newest 3 files, and the R2 lifecycle rule removes any file after 35 days |
| Ids of deleted accounts in the ledger | 38 days, longer than any backup lives | 38 days (lifecycle rule; up to a day more for R2 to apply it) |
| Ids in the database (`private.deleted_accounts`) | 38 days | longer only while the ledger can't copy them out, which raises an alert |

The privacy text must say this. It must also say that an account whose sign-up was never finished is deleted by itself 30 days after it was created (later if the person signed in or asked for a code in between).

## Set up (Abdullah, once; after the first release, because before it there is no schema to dump)

Type every value at the tool's own prompt or website, never into chat or a file in the repository.

1. **Key pair**, on your own computer: `winget install FiloSottile.age` (version 1.3 or newer), then `age-keygen -o mahol-backup.key`. It prints the public key (`age1...`). Keep the file `mahol-backup.key` in **two safe places** (a password manager and a USB stick kept elsewhere), then delete the working copy. GitHub only ever gets the public key.
2. **Cloudflare R2:** create a **private** bucket (for example `mahol-backups`; no public access, no custom domain). Settings, Object lifecycle rules: delete objects with prefix `db/` after **35** days and `ledger/` after **38**. No rule for `state/`. Manage API tokens: a token with *Object Read & Write* for **this bucket only**. Note its Access Key ID, Secret Access Key and the endpoint `https://<account id>.r2.cloudflarestorage.com`.
3. **Protect `main`** (GitHub, Settings, Branches or Rules): require a pull request, require the check `CI passed`, no force pushes, no deletion (`deploy.md`, "GitHub protection"). The next step lets only `main` use the database password, so what gets into `main` decides who can.
4. **GitHub environment `backup`:** `terraform apply` of production creates it, limited to the branch `main`, without required reviewers (a nightly job would wait for a click), and puts `SUPABASE_DB_PASSWORD` into it. By hand instead: Settings, Environments, New, `backup`; Deployment branches: *Selected branches*, `main` only; then add that secret too. Both workflows and the release check refuse to go on without this rule.
5. **Repository variables** (Settings, Secrets and variables, Actions, Variables; *repository*, not environment):

   | Name | Value |
   |---|---|
   | `BACKUP_AGE_RECIPIENT` | the public key from step 1 |
   | `BACKUP_R2_BUCKET` | the bucket's name |
   | `BACKUP_PG_HOST` | the **session pooler** host: Supabase dashboard, Connect, Session pooler (`aws-...pooler.supabase.com`) |
   | `BACKUP_PROJECT_REF` | the production project ref (the release refuses a backup of another one) |

6. **Secrets of the environment `backup`**, each with `gh secret set <NAME> --env backup`: `BACKUP_R2_ENDPOINT`, `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY`, `BACKUP_HEARTBEAT_URL`, `LEDGER_HEARTBEAT_URL` (from Better Stack, `oncall.md`, "Connect the heartbeats").
7. Run both once: `gh workflow run backup.yml --ref main` and `gh workflow run deletion-ledger.yml --ref main`. Check the bucket, then set the Terraform variable `backup_heartbeat_paused = false` and apply.
8. **Download one file and decrypt it** with your key (`age -d -i mahol-backup.key -o test.tar.gz <file>`), then delete both. A key that was never tried is not a backup.

The connection is checked against Supabase's own root certificates (`sslmode=verify-full`, `scripts/backup/supabase-ca.crt`). Not tried against a hosted pooler yet: if the first run fails with `certificate verify failed`, download the certificate from the dashboard (Database, SSL configuration), add it to that file and open a PR.

### How the workflows behave

| Settings | Nightly run | Run by hand | Does `release.yml` accept it? |
|---|---|---|---|
| none of the four variables | job skipped, run named "Backup NOT set up: nothing stored", not red | fails, naming what is missing | no |
| some or all | runs | runs | only if it ended green, which means a file was stored and its size checked |

The release's question is "a successful run of `backup.yml` on `main` started in the last 24 hours" (`deploy.md`, "Backup before a release"). `backup.yml` therefore has one job, and nothing in it may be allowed to fail quietly. A scheduled workflow is switched off by GitHub after 60 days without repository activity; the heartbeat notices (switch it on again under Actions).

## Restore

Time it takes: measured below. You need Docker Desktop (running), your age key and a checkout of the repository. **All commands are for Git Bash** (on Windows: Start, "Git Bash"), from the repository's folder, not PowerShell or cmd.

1. **Declare the incident** (`incident.md`). Then stop the things that would damage what you still have: `gh workflow disable backup.yml` and do not run a release. If the old database can still be read, copy the last deletions first: `gh workflow run deletion-ledger.yml`, wait for green. Then `gh workflow disable deletion-ledger.yml`.
2. **Download** from the R2 bucket (dashboard) into an empty folder **outside** the repository: the newest good file of `db/`, and **every** file of `ledger/` into a folder `ledger/` inside it (an empty folder if there is none).
3. **A new project**, region Mumbai. The free plan allows two active ones: pause `mahol-staging` for the time, not the old production project if it can still be read. **Switch sign-ups off at once:** in the new project, Authentication, Sign In / Providers, "Allow new users to sign up" off, Save. Otherwise anyone with its public key could create an account, and the restore refuses a project that has accounts. The apply in step 7 sets it as production had it, together with the hook that checks new accounts.
4. **Which migrations?** Run the script of step 6; it shows the backup's newest migration and waits.
5. **The same migrations:** find the release tag that was live when the backup was made (its newest file in `supabase/migrations` is the one shown). In a second Git Bash window, put that tag in a folder of its own, so that the folder the script runs from stays as it is:

   ```bash
   git worktree add ../mahol-restore <tag>
   cd ../mahol-restore
   supabase link --project-ref <new ref>
   supabase db push
   ```

   Abdullah only; never the seed. Afterwards, back in the first folder: `git worktree remove --force ../mahol-restore`.
6. **Load it and delete again what was deleted:**

   ```bash
   bash scripts/backup/restore-windows.sh
   ```

   It asks for the folder, the key file and, after you typed `yes` for step 5, the new project's session pooler host, port, user and password (hidden). It refuses a target with other migrations or with accounts. One transaction loads every table, checks each row count, restores the cron jobs (a paused one stays paused) and the Vault key, marks notifications that were still waiting as `skipped`, so nothing old is sent again, and pauses the deletion of unfinished accounts for 30 days: a backup holds no sessions, so people who were using the app could look long gone. The pause ends by itself; the job keeps running and does nothing, so no alert is raised. To see it: `select unfinished_accounts_paused_until from public.app_settings;`. To end it early: `update public.app_settings set unfinished_accounts_paused_until = null;`. Then it deletes again every account in the ledger, without sending members the cancellation notices a second time. The invites and other traces of those accounts go with them (a trigger on `auth.users`). An invite that an admin removed after the backup is back: remove it again under Invites; unused ones still go after 90 days. A deletion in the last hour before the loss may be missing from the ledger: check requests sent to the contact address. If only that last part failed: `bash scripts/backup/restore-windows.sh --replay-only`.
7. **Repoint.** Terraform still has the old project in its state, and an import is **ignored** for an address that is in the state: changing the ref alone would change nothing about the project. So first make it forget the old one. That deletes nothing at Supabase.

   In the workspace `mahol-production` set `supabase_project_ref`, the new project's keys (`supabase_publishable_key`, `supabase_anon_key`, `supabase_secret_key`) and `supabase_database_password`. Then:

   ```bash
   cd infra/envs/production
   terraform init
   terraform state rm module.supabase.supabase_project.this module.supabase.supabase_settings.this
   terraform plan
   ```

   **The plan must say `1 to import`, and the line `module.supabase.supabase_project.this` must show the new ref (`id`). Otherwise stop: don't apply.** It must not destroy or replace the Supabase or the Vercel project. The settings are listed as "will be created": that is their normal first write. Then apply (Auth settings, hooks, Vercel and GitHub values, the `backup` password). To go back before the apply: put the old ref, keys and password back into the workspace, then only `terraform plan`; it must say `1 to import` with the old ref. No second `state rm`: the project is already out of the state, so the command would only fail. HCP Terraform keeps every earlier state (workspace, States).

   Tried on 2026-12-27 with Terraform's built-in `terraform_data` and the same import block: changing only the ref gave no import and kept the old id; after `state rm` the plan said `1 to import` with the new one. Not tried: the apply, and the real state.

   Repository variables `BACKUP_PROJECT_REF` and `BACKUP_PG_HOST`. Vault: `health_heartbeat_url` (`oncall.md`). Do **not** release yet.
8. **Files are not in a backup.** In the SQL editor of the new project, **before** copying any file and before the release, remove the records of files that don't exist there:

   <!-- sql:files-gone -->

   ```sql
   begin;
   set local session_replication_role = replica; -- nobody is notified about this
   delete from storage.objects;
   -- Host checks: the ID photos are gone. Waiting ones have to be sent in again.
   delete from public.host_verifications where status = 'pending' and files_purged_at is null;
   -- The rows above were removed with triggers off, so what pointed at them did not go by itself.
   delete from private.verification_view_grants g
    where not exists (select 1 from public.host_verifications v where v.id = g.verification_id);
   update public.host_verifications
      set cnic_front_path = null, cnic_back_path = null, selfie_path = null, files_purged_at = now()
    where files_purged_at is null;
   commit;
   ```

   Then, if the old project can be read, copy the files of the bucket `plan-covers` into the new one under the same paths (dashboard, or `supabase storage cp`). Only then clear the covers that have no file; copied covers stay, and so do curated ones (`cover_preset`, part of the web app):

   <!-- sql:covers -->

   ```sql
   begin;
   set local session_replication_role = replica;
   update public.plans p set cover_path = null
    where p.cover_path is not null
      and not exists (select 1 from storage.objects o
                       where o.bucket_id = 'plan-covers' and o.name like p.cover_path || '-%');
   commit;
   ```

9. **Release** (`deploy.md`): it deploys the functions, writes their secrets and Vault entries and builds the web with the new keys. A release on the free plan wants a backup: run `gh workflow enable backup.yml`, then `gh workflow run backup.yml --ref main` against the new project first.
10. **Check:** sign in with Google and by e-mail; a banned account stays out; `select jobname, active from cron.job;`; `select public.health_check();`. Everyone has to sign in again: say so. A reminder that went out after the backup was made may go out once more.
11. **Afterwards:** `gh workflow enable deletion-ledger.yml` and run it. Tell people what is missing since the backup (new accounts, plans, messages, reports, bans, settings): redo bans and suspensions from the old project or the reports you received. Keep the old project paused for 7 days, then delete the downloaded files, write the incident note and add what you learned here.

## Restore drill

Made-up data (the seed, plus a banned phone account, a banned and deleted e-mail account, two uploaded covers and a curated one, a waiting host check, a waiting notification and **a paused cron job**), a local stack only. Back up with a throw-away key, delete one account, run the ledger, make a fresh stack with migrations and no seed, then follow steps 2, 6 and 8 above **as written** (the script's prompts answered, the SQL blocks taken from this file), and check.

Use a project id and ports of your own (copy `supabase/` to a scratch folder and edit `config.jsonc`; `[db.seed] enabled = false` for the fresh stack), and stop it with `supabase stop --project-id <yours> --no-backup`. A local database has no TLS: run the restore script with `PGSSLMODE=disable`, host `host.docker.internal`, user `postgres`. For the backup itself add `-e PGSSLMODE=disable -e BACKUP_DEST=/out` with a folder mounted there.

**Measured on 2026-12-27**, in Git Bash on a Windows 11 laptop (43 accounts, 58 plans, 12 cron jobs):

| Step | Time |
|---|---|
| Fresh project with all migrations (local; a hosted project takes some minutes to be created) | 30 s |
| The restore script: build check, load 74 tables, check, cron jobs, key, delete again | 4 s |
| Step 8 SQL | 1 s |

Checked: same Vault key; banned phone and e-mail still listed; the 12 cron jobs identical, the paused one still paused; the account deleted after the backup gone again; row counts; the grants of all 229 functions identical; a city request with a village number ("123/EB"), a city an admin added and the moderators' changes to the chat filter words came back as they were, and the deleted account's request did not; a phone sign-in and an e-mail code sign-in completed, each opening the right account; the waiting notification skipped; covers cleared only where the file is gone; a second restore, a missing file, a wrong key and a backup of an emptied database all refused with their own message.

For production expect **30 to 60 minutes**, nearly all of it steps 3, 5, 7 and 9 by hand (an estimate, not measured). Not tried yet: a hosted Supabase project (steps 3 and 5, TLS to its pooler) and a real R2 bucket. Repeat the drill on a hosted throw-away project once the accounts exist, then quarterly, and correct this file from it.

## Pro plan

Supabase's daily backups take over: dashboard, Database, Backups, Restore to new project (then steps 8 to 11; check that the Vault key works by signing in as, or looking up, a banned account). Point-in-time recovery is an add-on (§11.2). Our own workflows can stay as a second copy; switch them off by removing the four variables and set `health_ledger_expected = false`.

## Testing a change

`node --test "scripts/**/*.test.mjs"` (runs in CI: the scripts against stubbed tools, and the workflows against the release's real check), `actionlint` (CI), and the drill above for anything that touches the dump or the restore.
