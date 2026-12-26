# Runbook: backups and restoring the production database

docs/ops.md §10.4. Use it for data corruption or loss. For a bad deploy use `rollback.md`.

## What exists

| What | Where | How often | Kept |
|---|---|---|---|
| Our own backup (free plan) | private Cloudflare R2 bucket, `db/`, encrypted | nightly 21:23 UTC (`backup.yml`) | 7 files (nothing older than about 7 days) |
| Ids of deleted accounts | same bucket, `ledger/`, encrypted | hourly (`deletion-ledger.yml`) | 30 days |
| Supabase daily backups | the dashboard | Pro plan only | 7 days |

Up to **24 hours of changes can be lost** on the free plan, more if GitHub runs the schedule late or backups have failed (the heartbeat alerts at 26 hours, `oncall.md`).

**In a backup:** all rows of the `auth`, `public`, `private` and `storage` schemas (accounts, identities, bans, plans, chat, reports, consent, file *records*), the list of migrations, the cron jobs, and the Vault key `phone_hash_key`. **Not in it:** the schema itself (it is in `supabase/migrations`), sessions and one-time tokens (people sign in again), Auth's own audit log, and:

- **Files.** Plan cover photos are not backed up: after a restore into a new project they are gone unless the old project can still be read. ID photos for host checks are deliberately not backed up: pending checks must be sent in again.
- **Other Vault entries** (`notify_url`, `notify_secret`, `purge_url`, `purge_secret`, `health_heartbeat_url`): a release writes the first four again; the last is typed again.
- **Settings outside the database:** Auth settings and hooks, API keys, function secrets (Terraform and `release.yml`).

**The Vault key.** The ban list and every other hash depend on `phone_hash_key`. A new project makes its own, under which no banned person matches. The backup carries the old one, readable only after decryption; the restore puts it back. It is never printed, never on a command line and never stored unencrypted. Losing the age key means losing the backups and this key with them.

**Privacy:** data that someone deleted stays in backups for up to 7 days (the R2 lifecycle rule below allows 8 at most), and the ids of deleted accounts for 30 days in the ledger. The privacy text must say so.

## Set up (Abdullah, once; after the first release, because before it there is no schema to dump)

Type every value at the tool's own prompt or website, never into chat or a file in the repository.

1. **Key pair**, on your own computer: `winget install FiloSottile.age` (version 1.3 or newer), then `age-keygen -o mahol-backup.key`. It prints the public key (`age1...`). Keep the file `mahol-backup.key` in **two safe places** (a password manager and a USB stick kept elsewhere), then delete the working copy. GitHub only ever gets the public key.
2. **Cloudflare R2:** create a **private** bucket (for example `mahol-backups`; no public access, no custom domain). Settings, Object lifecycle rules: delete objects with prefix `db/` after 8 days and `ledger/` after 31 days. Manage API tokens: a token with *Object Read & Write* for **this bucket only**. Note its Access Key ID, Secret Access Key and the endpoint `https://<account id>.r2.cloudflarestorage.com`.
3. **GitHub environment `backup`** (Settings, Environments, New): Deployment branches: `main` only. **No required reviewers** (a nightly job would wait for a click). It is not `production` for that reason.
4. **Repository variables** (Settings, Secrets and variables, Actions, Variables; *repository*, not environment):

   | Name | Value |
   |---|---|
   | `BACKUP_AGE_RECIPIENT` | the public key from step 1 |
   | `BACKUP_R2_BUCKET` | the bucket's name |
   | `BACKUP_PG_HOST` | the **session pooler** host: Supabase dashboard, Connect, Session pooler (`aws-...pooler.supabase.com`) |
   | `BACKUP_PROJECT_REF` | the production project ref |

5. **Secrets of the environment `backup`**, each with `gh secret set <NAME> --env backup`: `SUPABASE_DB_PASSWORD`, `BACKUP_R2_ENDPOINT`, `BACKUP_R2_ACCESS_KEY_ID`, `BACKUP_R2_SECRET_ACCESS_KEY`, `BACKUP_HEARTBEAT_URL` (from Better Stack, `oncall.md`, "Connect the heartbeats").
6. Run both once: `gh workflow run backup.yml --ref main` and `gh workflow run deletion-ledger.yml --ref main`. Check the bucket, then set the Terraform variable `backup_heartbeat_paused = false` and apply.
7. **Download one file and decrypt it** with your key (`age -d -i mahol-backup.key <file> > test.tar.gz`), then delete both. A key that was never tried is not a backup.

### How the workflows behave

| Settings | Nightly run | Run by hand | Does `release.yml` accept it? |
|---|---|---|---|
| none of the four variables | job skipped, run named "Backup NOT set up: nothing stored", not red | fails, naming what is missing | no |
| some or all | runs | runs | only if it ended green, which means a file was stored and its size checked |

The release's question is "a successful run of `backup.yml` on `main` started in the last 24 hours" (`deploy.md`, "Backup before a release"). `backup.yml` therefore has one job, and nothing in it may be allowed to fail quietly. A scheduled workflow is switched off by GitHub after 60 days without repository activity; the heartbeat notices (switch it on again under Actions).

## Restore

Time it takes: measured below. You need Docker, your age key and a checkout of the repository.

1. **Declare the incident** (`incident.md`). Then stop the things that would damage what you still have: `gh workflow disable backup.yml` (a backup of a broken database must not push good ones out) and do not run a release. If the old database can still be read, copy the last deletions first: `gh workflow run deletion-ledger.yml`, wait for green. Then `gh workflow disable deletion-ledger.yml`.
2. **Download** from the R2 bucket (dashboard) into an empty folder outside the repository: the newest good file of `db/`, and **every** file of `ledger/` into a folder `ledger/`.
3. **Build the tools:** `docker build -t mahol-backup scripts/backup`
4. **Which migrations?** From the folder of step 2:

   ```bash
   docker run --rm --tmpfs /work -v "$PWD:/b:ro" -v "/path/to/mahol-backup.key:/key:ro" \
     mahol-backup /opt/backup/restore.sh --migrations /b/<file>.tar.gz.age /key
   ```

5. **A new project**, region Mumbai. The free plan allows two active ones: pause `mahol-staging` for the time, not the old production project if it can still be read.
6. **The same migrations:** check out the release tag that was live when the backup was made (its newest file in `supabase/migrations` is the one step 4 printed), then `supabase link --project-ref <new ref>` and `supabase db push`. Abdullah only; never the seed. The restore refuses when the two lists differ, and when the target already has an account.
7. **Load it.** Take host and user from the new project's Connect, Session pooler.

   ```bash
   read -rs PGPASSWORD && export PGPASSWORD      # the new project's database password
   export PGHOST=<pooler host> PGUSER=postgres.<new ref> PGPORT=5432 PGSSLMODE=require
   docker run --rm --tmpfs /work -e PGHOST -e PGUSER -e PGPASSWORD -e PGPORT -e PGSSLMODE \
     -v "$PWD:/b:ro" -v "/path/to/mahol-backup.key:/key:ro" \
     mahol-backup /opt/backup/restore.sh /b/<file>.tar.gz.age /key
   ```

   One transaction: it loads every table, checks each row count, restores the cron jobs and the Vault key, or changes nothing.
8. **Delete again what was deleted after the backup.** Those accounts have just come back. Same environment:

   ```bash
   docker run --rm --tmpfs /work -e PGHOST -e PGUSER -e PGPASSWORD -e PGPORT -e PGSSLMODE \
     -v "$PWD:/b:ro" -v "/path/to/mahol-backup.key:/key:ro" \
     mahol-backup /opt/backup/replay.sh /key /b/ledger
   ```

   The ledger lives outside the database, so this works when the old project is gone. A deletion in the last hour before the loss may be missing from it: check requests sent to the contact address. Safe to run twice.
9. **Repoint.** Terraform: import the new project (`infra/README.md`), set `supabase_project_ref` and the new keys and password, apply (Auth settings, hooks, Vercel and GitHub values). GitHub variables `BACKUP_PROJECT_REF`, `BACKUP_PG_HOST` and the secret `SUPABASE_DB_PASSWORD` of `backup`. Vault: `health_heartbeat_url` (`oncall.md`). Then run a release: it deploys the functions, writes their secrets and Vault entries and builds the web with the new keys.
10. **Check:** sign in with Google and by e-mail; a banned account stays out; `select jobname, active from cron.job;`; `select public.health_check();`. Everyone has to sign in again: say so.
11. **Afterwards:** `gh workflow enable backup.yml` and `deletion-ledger.yml`, run both. Tell people what is missing since the backup (new accounts, plans, messages, reports, bans, settings): redo bans and suspensions from the old project or the reports you received. Cover photos that could not be copied: `update public.plans set cover_path = null where cover_path is not null;`. Keep the old project paused for 7 days, then delete the downloaded files, write the incident note and add what you learned here.

## Restore drill

Made-up data (the seed, plus a banned phone account, a banned and deleted e-mail account and a stored file), a local stack only. Back up with a throw-away key, delete one account, run the ledger, make a fresh stack with migrations and no seed, restore, replay, then check.

Use a project id and ports of your own (copy `supabase/` to a scratch folder and edit `config.jsonc`; `[db.seed] enabled = false` for the fresh stack), and stop it with `supabase stop --project-id <yours> --no-backup`. Against a local database add `-e PGSSLMODE=disable -e PGHOST=host.docker.internal`, and for the backup `-e BACKUP_DEST=/out` with a folder mounted there.

**Measured on 2026-12-26** (local stack on a laptop; 40 accounts, 59 plans, 12 cron jobs, 119 KB encrypted):

| Step | Time |
|---|---|
| Fresh project with all migrations (local; a hosted project takes some minutes to be created) | 25 s |
| Restore (decrypt, load 75 tables, check, cron jobs, key) | 2 s |
| Replay deletions | 1 to 2 s |

Checked: the Vault key is the same, the banned phone and e-mail are still listed, the 12 cron jobs are identical, the account deleted after the backup is gone again, row counts match, a restored phone account and a restored e-mail account can sign in, and a second restore into the filled database is refused.

For production expect **30 to 60 minutes**, nearly all of it steps 5, 6 and 9 by hand (an estimate, not measured). Not tried yet: a hosted Supabase project and a real R2 bucket. Repeat the drill on a hosted throw-away project once the accounts exist, then quarterly, and correct this file from it.

## Pro plan

Supabase's daily backups take over: dashboard, Database, Backups, Restore to new project (then steps 8 to 11; check that the Vault key works by signing in as, or looking up, a banned account). Point-in-time recovery is an add-on (§11.2). Our own workflows can stay as a second copy; switch them off by removing the four variables and set `health_ledger_expected = false`.

## Testing a change

`node --test "scripts/**/*.test.mjs"` (runs in CI: the scripts against stubbed tools, and the workflows against the release's real check), `actionlint` (CI), and the drill above for anything that touches the dump or the restore.
