# Runbook: deploy

Covers docs/ops.md §7.3 (staging), §7.4 (production), §10.6 (checklist). Rollback: `rollback.md`. Pipeline reference: `ci-cd.md`.

## How code reaches each environment

| Step | Trigger | Who/what | Result |
|---|---|---|---|
| PR | push a branch, open PR to `main` | author | `ci.yml` runs; Vercel preview (staging DB) |
| Merge | squash-merge when CI is green | author/Abdullah | `main` moves |
| Staging | `ci.yml` succeeds on the merge commit | `deploy-staging.yml` (automatic) | migrations, Auth config and first-run demo data on staging, Vercel `staging` deploy, smoke tests |
| Production | Abdullah runs `release.yml` | manual | tag, migrations, staged deploy, smoke, promote, 15 min watch, GitHub Release |

Nothing deploys to production from a Claude session or from any other workflow. Previews and staging are the only automatic targets.

## Deploy to staging (automatic)

`deploy-staging.yml` runs after CI is green on a push to `main`. Steps that need a credential that is not configured are skipped with a notice in the run summary, so a half-configured staging never fails the run:

| Step | Needs (GitHub Environment `staging`) | Skipped when |
|---|---|---|
| Migrations (`supabase db push`) | var `SUPABASE_PROJECT_REF`, secrets `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, and `supabase/config.jsonc` in the repo | any is missing |
| Edge Functions | the above plus `supabase/functions/*` | no functions |
| Send SMS hook (function secrets, then Auth) | the above plus secret `SEND_SMS_HOOK_SECRET` | secret missing |
| Staging Auth config (`scripts/supabase/hosted-auth-config.mjs --env staging`) | the migration step, plus var `STAGING_URL` | migrations skipped or `STAGING_URL` missing |
| Demo data (`supabase/seed.sql`, first run only) | the migration step, and the project check (`--check-project`: name contains "staging") | migrations skipped; check failed or skipped; already seeded (notice) |
| Web (Vercel) + smoke tests | secret `VERCEL_TOKEN`, vars `VERCEL_PROJECT_ID`, `VERCEL_ORG_ID` | any is missing |

Auth config and demo data run before any Vercel step, so they work while `VERCEL_TOKEN` is missing.

Run it by hand: Actions, Deploy staging, Run workflow (branch `main`). On failure the workflow reverts staging web to the previous deployment (when it can) and opens an issue.

## Release to production (manual)

Only the owner can run `release.yml`. It is `workflow_dispatch` only. The first time, follow `infra/MANUAL.md`, "Production, step by step".

1. Check `docs/STATE.md`, that staging is green on the commit you want to ship, and that the on-call person (Abdullah) is available for 30 minutes (§10.6).
2. Pick the version, for example `v0.1.0` (semver, a leading `v`).
3. Run it:

   ```bash
   gh workflow run release.yml --ref main -f mode=release -f tag=v0.1.0 -f confirm=v0.1.0
   ```

   or Actions, Release, Run workflow from `main`: `mode` release, `tag` and `confirm` both `v0.1.0`.
4. Job `gate` fails fast unless: the actor is `abdullahamir2308`, the run is from `main`, the tag looks like `v1.2.3`, and `confirm` equals `tag`. This is the software approval (see "GitHub protection" below).
5. Job `verify` checks that the commit is on `main`, that `ci.yml` and `deploy-staging.yml` succeeded for it, lists pending migrations, and enforces the contract rule (a `-- contract:` migration needs the previous release live 24 hours, §10.3). Read its summary.
6. Job `staging-fingerprints` prepares the comparison with staging ("Settings for a release").
7. Job `deploy` (environment `production`) first only looks: settings, project and backup, Auth ("What stops a release early"). Then it creates the tag, applies migrations, deploys Edge Functions, gives `notify`, `purge-verifications` and `send-email` their secrets and checks that each refuses a stranger, builds web with production variables, deploys it without domains, runs the smoke tests against that URL, promotes it, and watches `/api/health` for 15 minutes. If anything fails after promotion it rolls web back, checks that the Send Email hook is still on, and opens a P1 issue. The database is fix-forward.
8. On success it publishes the GitHub Release with generated notes. Note the previous tag as the rollback target.

### Settings for a release

Production needs every setting; unlike staging it stops instead of skipping. `scripts/supabase/check-release-settings.mjs` is the first step and lists by name, never with a value, what is missing, forbidden or the same as on staging.

Most settings are typed once, as variables of the HCP workspace `mahol-production`; Terraform copies them to GitHub, Vercel and Auth. "By hand" means `gh secret set <NAME> --env production`, which asks for the value. Never in chat.

| Name | Where the release reads it | Entered as |
|---|---|---|
| `SUPABASE_ACCESS_TOKEN`, `VERCEL_TOKEN` | GitHub secret | by hand |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | GitHub secret; needed when the Vercel project protects its deployments (the default) | by hand, from Vercel: Project, Settings, Deployment Protection, Protection Bypass for Automation |
| `SUPABASE_PROJECT_REF`, `VERCEL_PROJECT_ID`, `VERCEL_ORG_ID`, `PRODUCTION_URL`, optional `PRODUCTION_DOMAIN` | GitHub variable | `supabase_project_ref`, (made by Terraform), `vercel_team`, `base_url`, `domain` |
| `SUPABASE_PLAN` | GitHub variable, `free` or `pro` | `supabase_plan`, default `free` |
| `SUPABASE_DB_PASSWORD`, `SUPABASE_SECRET_KEY` | GitHub secret | `supabase_database_password`, `supabase_secret_key` |
| `RATE_LIMIT_PEPPER`, `PURGE_SECRET`, `NOTIFY_SECRET` | GitHub secret | `rate_limit_pepper`, `purge_secret`, `notify_secret`: each a new `openssl rand -hex 32` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (secrets), `VAPID_SUBJECT` (variable) | GitHub | `vapid_public_key`, `vapid_private_key`, `vapid_subject`: a new pair from `pnpm --filter @mahol/web vapid:generate` |
| `SEND_EMAIL_HOOK` (`on`), `EMAIL_PROVIDER`, `EMAIL_FROM` | GitHub variable | (always `on`), `email_provider` (default `resend`), `email_from` |
| `SEND_EMAIL_HOOK_SECRET`, `RESEND_API_KEY` | GitHub secret; the first also in Auth | `send_email_hook_secret`, `resend_api_key` |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SITE_URL`, `APP_ENV`, `NEXT_PUBLIC_APP_ENV` | Vercel | `supabase_publishable_key`, `supabase_anon_key`; the rest is derived |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Vercel, and Auth | `google_client_id` |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `LOG_HASH_SALT` | Vercel | `turnstile_site_key`, `turnstile_secret_key`, `log_hash_salt` |
| Optional: `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`, PostHog and Sentry keys | GitHub, Vercel | `sentry_*`, `posthog_*` |
| **Never in production** | | `SMOKE_BYPASS_SECRET`, `FLAG_OVERRIDES`, `ENABLE_DEBUG_ROUTES`, test OTP numbers, the seed |
| Off in production | | `SEND_SMS_HOOK` and its settings ("Phone codes in production") |

**Compared with staging.** GitHub shows a job the secrets of one environment only, so job `staging-fingerprints` turns staging's into fingerprints and the next job compares. Fingerprints and salt can both be read in the logs of this public repository, so **anyone can try guesses against them**. A guess can only hit something a person chose, so only long random keys and public values are compared. The database password is never compared; nor is a pepper, purge or notify secret that doesn't look random (a notice names it). Generate a new password for production. The access tokens and `VERCEL_ORG_ID` belong to the account and may be the same. In Vercel, the Turnstile site key must not be staging's or one of Cloudflare's public test keys. Staging's Google client is only a warning: Google allows one client for several addresses, but then a sign-in proof made on staging is good for production too. The Turnstile secret and the log salt can't be read back, so only their names are checked.

### What stops a release early

All of this is read-only and runs before the tag, so nothing has changed when it stops.

| Step | Stops when |
|---|---|
| Check the settings of this release | a setting is missing, forbidden or staging's |
| Check the production project and its backup | the project is paused or unhealthy; it holds the demo data; `SUPABASE_PLAN` isn't the real plan; on `free` there is no good backup |
| Check that nobody can sign up past our rules | sign-ups are open without the Before User Created hook; Google or e-mail sign-in is off; the Send Email hook is off or points elsewhere; phone sign-in is on without `SEND_SMS_HOOK=on`; Auth has test numbers; something is confirmed without a code |
| Check that this release has the send-email function | `supabase/functions/send-email` isn't in the commit |

**A paused project.** Supabase pauses a free project after about a week with little activity. Dashboard, open `mahol-prod`, Restore project, wait until it is healthy (minutes), run the release again.

### Backup before a release

- **Free plan** (`SUPABASE_PLAN=free`): Supabase makes no backups. A release needs a run of our own `backup.yml` on `main` that started in the last 24 hours and succeeded. If it is older: `gh workflow run backup.yml --ref main`, wait for green, run the release again. `backup.yml` must fail, never skip, when it stored nothing, because its green run is the proof. The release also refuses when the repository variable `BACKUP_PROJECT_REF` is not this project, or when the environment `backup` is not limited to `main` (`restore.md`, "Set up").
- **Pro plan:** Supabase's latest finished backup goes into the run summary. None is a warning, for example on the day of the upgrade.
- **The very first release** has nothing to back up: there is no account and no earlier release tag, and the summary says so. If it fails, see below; with a new tag it would count as a second release and need a backup.
- After an upgrade set `supabase_plan = "pro"` and apply. A release stops while the setting and the real plan differ.

### When the first release fails

The tag fixes the commit: once `v0.1.0` exists, running it again builds **the same commit**, also after a fix was merged. The tag is made after the read-only checks and before the migrations.

| What failed | Do this |
|---|---|
| a check before the step "Create the tag" (there is no tag) | fix it, run again with `v0.1.0`. A code fix is included, because the tag will be made at the tip of `main` |
| later, but the code is right (a setting, a service that was down) | fix it, run again with `v0.1.0` |
| later, and the code needs a fix | merge the fix, wait for CI and the staging deploy, **delete the tag**, run again with `v0.1.0`: `git push origin :refs/tags/v0.1.0` |

Not `v0.1.1`: the old tag would make it a second release, which needs a backup, and without our migrations there is nothing that `backup.yml` could store. Delete the tag **only** while no release has ever succeeded (`gh release list` is empty) and production has no account (dashboard, Authentication, Users). Sign-ups are still off, so that is the normal case. If some migrations did run, that is fine: the next run applies the rest. But a migration that already ran is not run again, so repair it with a new one, never by editing it.

### After the first release

1. In the SQL editor: `update public.app_settings set sms_sends_per_hour = 0;`. A second lock: no SMS goes out even if phone sign-in is switched on by mistake. Releases warn while it isn't 0. When nothing is on it says that sign-in isn't available right now. When Auth doesn't answer, its last answer counts; without one the phone form is hidden, and Google and e-mail stay if our side has them.
2. Switch the Before User Created hook on, and only then allow sign-ups (`infra/MANUAL.md`, "Production, step by step").

### Sign-in protection: Turnstile and the OTP limiter (W2.5)

`POST /auth/otp` refuses to send codes (503) on any `APP_ENV` other than `development`/`test` unless it has a real Cloudflare Turnstile key pair AND the limiter's service-role key. Cloudflare's test keys count as unset there.

**Two keys, easy to swap.** The **site key** is public and short (about 24 characters). The **secret key** has 35. On staging the secret was stored as the site key until 2026-12-27: nobody could get a code, and the smoke tests didn't notice because they skip the check. The app now ignores a site key longer than 32 characters, and a smoke test opens `/sign-in` without the skip, under the address people use (`STAGING_URL`, `PRODUCTION_URL`), because the widget doesn't know a deployment's own address. If the check fails for people, look for `auth.email.captcha_missing` or `auth.otp.captcha_missing` in the web logs; `browser` is Cloudflare's code: `400020` or `110100` wrong site key, `110200` the address is missing under the widget's Hostnames, `300…`/`600…` the visitor's browser failed the check, `no_answer` nothing came in time, `load_failed` Cloudflare's script was blocked. `captcha_failed` with `invalid-input-secret` means a wrong secret key. A secret that was ever stored as the site key must be rotated.

| Variable | Where it lives | Staging | Production |
|---|---|---|---|
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Vercel project env (build time) | `mahol-staging`, production target | `mahol`, production target |
| `TURNSTILE_SECRET_KEY` | Vercel project env (runtime) | same | same |
| `SUPABASE_SECRET_KEY` | GitHub Environment secret, passed at deploy with `vercel deploy --env` | secret in `staging` (a warning when missing; OTP then answers 503) | secret in `production`, or the Vercel project env; `release.yml` fails without either |
| `RATE_LIMIT_PEPPER` | GitHub Environment secret, passed the same way | optional | required |
| `APP_ENV` | set by the workflow at deploy (`--env`) | `staging` | `production` |
| `SMOKE_BYPASS_SECRET` | GitHub Environment secret (32+ characters), passed at deploy with `vercel deploy --env` and to the smoke tests | secret in `staging`; without it the sign-in smoke tests skip (notice) | never set, never passed; the app ignores it unless `APP_ENV=staging` |

`RATE_LIMIT_PEPPER` is the HMAC key for limiter keys. Without it, a pepper is derived from `SUPABASE_SECRET_KEY`, so rotating that key resets the counters (harmless). The workflows map the secrets to runtime-only names, so `next build` never sees the service-role key. `release.yml` checks the names with `vercel env ls` before building. Add the values with each CLI's own prompt (`gh secret set SUPABASE_SECRET_KEY --env staging`, `vercel env add TURNSTILE_SECRET_KEY production`), never in chat. Use a Turnstile widget whose hostnames list only that environment's domain. Limits and fail modes: `docs/DECISIONS.md` (2026-12-20).

NEXT_PUBLIC values are inlined at build time and differ per environment, so production is built with production variables from the same commit. It does not promote the staging build (this deviates from the wording of §7.4 step 5 and is intentional).

## GitHub protection: free, not switched on

The repository is public, and for public repositories required reviewers on an environment and branch protection on `main` are free (checked 2026-12-26: GitHub's docs say so, and the branch protection API answers "Branch not protected" instead of the 403 it gave while the repository was private). Nothing is switched on. Until Abdullah does:

- `main` is protected only by discipline: always a PR, merge only when `CI passed` is green. CODEOWNERS asks for a review but doesn't block a merge.
- `release.yml` has only its software gate. `environment: production` is on its jobs, so required reviewers add a real approval without a change here.
- If the repository becomes private again, both need GitHub Pro.

To switch them on:

1. **Approval for production.** Terraform: workspace `mahol-production`, `manage_github_environment_protection = true` and `github_reviewer_user_ids = [<id>]` (`gh api users/abdullahamir2308 --jq .id`), review, apply. Or by hand: Settings, Environments, `production`: Required reviewers, add Abdullah (leave "Prevent self-review" off, there is only one person); Deployment branches: `main` only.
2. **`main`.** By hand, because the staging root isn't applied: Settings, Branches, rule for `main`: require a pull request (0 approvals while there is one maintainer), require the check `CI passed`, linear history, no force pushes, no deletion.

Keep the software gate afterwards: it is cheap and stops accidental runs.

## Infrastructure changes

Terraform lives in `infra/` (`infra/README.md`). CI validates and plans with dummy variables on every PR that touches `infra/`. Only production is applied, by Abdullah, from HCP Terraform or their own shell (`infra/MANUAL.md`). The staging root describes what exists and is only planned. No workflow and no session applies infrastructure.

## Auth hooks (each hosted project)

`supabase/config.jsonc` wires two Auth hooks for local and CI only (`supabase config push` is not used: it would push local values such as the Postgres Send SMS hook). Hosted projects:

- **Staging: automatic.** After migrations, `deploy-staging.yml` runs `scripts/supabase/hosted-auth-config.mjs --env staging`. Through the Management API (GET, then PATCH only what differs, then GET to verify) it sets: `site_url` = `STAGING_URL`; adds `STAGING_URL/**` and `http://localhost:3000/**` to the redirect allow list (keeps entries added by hand); enables the phone provider; sets the test OTP numbers from `supabase/config.jsonc` (`auth.sms.test_otp`, code 123456; the admin's from `STAGING_STAFF_OTP`, "Staging demo data") valid for 90 days, renewed when fewer than 30 days remain; keeps phone confirmations on (`sms_autoconfirm` false); enables Before User Created → `pg-functions://postgres/private/hook_before_user_created`; points the Send SMS hook at the `send-sms` function ("Send SMS hook" below); sets Auth's hourly SMS limit to go with that hook ("Hourly message limit" below); raises Auth's per-IP limits to `rate_limit_otp` (sign-ups/sign-ins) 1000 and `rate_limit_verify` 300 per 5 minutes (higher values are kept), because every OTP send now comes from our server's IPs and the app limiter (Turnstile + `otp_phone`/`otp_phone_day`/`otp_ip`) is the real control (W2.8 M4). It prints a redacted diff (secrets and test OTP codes hidden), never the token, and retries HTTP 429/5xx and network errors twice with backoff.
  - No SMS provider on staging yet, so the script sets the same **inert placeholder Twilio** IDs as local. Only the 8 test numbers can sign in on staging; a real number gets no SMS. Once a real provider is configured in the dashboard, the script leaves it alone.
  - The script refuses any `--env` other than `staging`, and uses an **allow-list**: the project's name (from the Management API) must contain "staging" (`mahol-staging` does); a missing or other name exits 2 before anything is read or changed. `--check-project` runs only that check; CI runs it before the seed. Test OTPs must never reach production.
  - Check without changing anything (needs a token in the environment, never pasted in chat): `SUPABASE_PROJECT_REF=<ref> STAGING_URL=<url> node scripts/supabase/hosted-auth-config.mjs --env staging --dry-run`.
  - If test OTP sign-in stops working on staging after a long pause in deploys, the 90-day window lapsed: run Deploy staging.
- **Production: Terraform** (`infra/envs/production`): Google and e-mail on, phone off, the Send Email hook on, no test OTPs, Auth's own limits. `release.yml` only checks these settings and refuses a release when one is wrong.

1. **Before User Created** → Postgres function `private.hook_before_user_created`. Decides who may create an account, also while sign-up is invite-only. Off (`before_user_created_hook = false`) until the first release has run the migrations that create the function; order in `infra/MANUAL.md`.
2. **Send Email** → the `send-email` Edge Function ("Send Email hook" below). On from the first apply.
3. **Send SMS** → only with phone codes ("Phone codes in production" below), set by `release.yml`. Never point it at the Postgres function `private.hook_send_sms`: that one is for local and CI and can't deliver anything. Then also:
   - set the provider's own country limit to Pakistan only as soon as an account exists (Twilio: Messaging, Geo permissions). When a country is enabled in `allowed_phone_countries`, add it there in the same change;
   - set the hourly SMS limit to 30. `release.yml` raises and lowers that one with the hook ("Hourly message limit" below); don't raise it by hand.

Terraform parity: `infra/modules/supabase_project` sets the same Before User Created keys (variable `before_user_created_hook`, default `true`), the per-IP limits (1000 and 300, as on staging), and allows `test_otp` only on a project whose name contains "staging". It does not set the test OTP expiry, so if HCP Terraform is applied to staging, re-run Deploy staging afterwards.

Enabling a country is a data change by an admin: `update public.allowed_phone_countries set enabled = true where iso_code = 'AE';` (insert the row first if it is missing, with its `national_pattern` and `national_max_digits`). Add `auth.countries.<name_key>` strings to both catalogs first; until then the sign-in page shows the ISO code and a generic hint.

## Send Email hook

Supabase's own address for codes can be called by anyone with the public key. So Auth doesn't send e-mail itself: it asks the Edge Function `send-email`, which sends only what our own page asked for. **Without the hook Supabase sends by itself, past our limits**, so the hook and sign-in by e-mail are always on or off together, and nothing in a release or rollback switches it off.

| Setting | Staging | Production |
|---|---|---|
| `SEND_EMAIL_HOOK` (GitHub variable) | not set: Auth's e-mail settings stay as they are, with a notice. `on`: the deploy sets them up, and fails when the function or the secret is missing. `off`: hook and e-mail sign-in off together | must be `on` |
| `SEND_EMAIL_HOOK_SECRET` (GitHub secret) | needed with `on` | required; Terraform gives the same value to Auth |
| `EMAIL_PROVIDER` (GitHub variable) | `disabled` when not set: nothing can be delivered | exactly `resend` or `brevo` |
| `EMAIL_FROM` (variable), `RESEND_API_KEY` (secret) | needed with `resend` | required, `RESEND_API_KEY` also with `brevo` |
| `BREVO_API_KEY` (secret, by hand: `gh secret set BREVO_API_KEY --env <environment>`) | needed with `EMAIL_PROVIDER=brevo`, the fallback sender; not passed otherwise | the same; a key of its own, not staging's |
| Codes in Auth (`mailer_otp_exp`, `mailer_otp_length`) | 600 seconds and 8 digits, set with `on`. Phone codes have their own settings and keep 6 | set by Terraform; a release refuses more than 600 seconds or another length |
| Return address (`emailRedirectTo`) | the site's own address with any path and query: Auth always accepts the scheme, host and port of `site_url`, so the allow-list needs no entry | the same; the allow-list stays empty |
| `GOOGLE_CLIENT_ID` (GitHub variable) | optional: switches Google sign-in on and goes into the build as `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | not used; Terraform sets it in Auth and Vercel |

The function gets `SEND_EMAIL_HOOK_SECRET`, `EMAIL_PROVIDER`, `EMAIL_FROM` and `RESEND_API_KEY`, and with `EMAIL_PROVIDER=brevo` also `BREVO_API_KEY`.

**How a code gets out.** `POST /auth/email-code` checks Turnstile and the request limits, then calls `request_email_code`: in one transaction it checks the day's limit, reserves the new account (`reserve_email_signup`) and writes a permission that lasts one minute and works once. The permission belongs to this one request: a random value, the permit, goes to Auth in the redirect address (`https://<site>/?permit=…`), and the database keeps only its hash. Auth hands the address to the function, and the function uses the permission up. A call without the right permit uses nothing up, so nobody can spoil somebody else's code by asking at the same moment. Only the 8-digit code for sign-in is ever sent. Address changes, resets, invites and links are refused.

**The redirect address must be allowed.** Auth drops an address it doesn't allow, and then no code goes out: the page says so and `send-email` logs `email.refused` with `hasPermit: false`. It is allowed when `NEXT_PUBLIC_SITE_URL` and Auth's `site_url` have the same scheme, host and port, or when `uri_allow_list` has `https://<site>/**`. Both already come from one value (staging: `STAGING_URL`, production: Terraform's `base_url`), so nothing has to be set. A preview address that asks this Auth for codes needs an entry in `uri_allow_list`. The permit isn't in our logs, the function's or the e-mail. **Supabase's own Auth log does show it** (field `referer`), and nothing can switch that off. Only people with access to the project can read that log, the permit works once and for a minute at most, and all it can do is let one code go to the address it was asked for.

**The sign-in page finds out by itself** what is on: the phone form when Auth has phone sign-in; Google when the build has a client id and Auth has Google on; the e-mail form when Auth has e-mail on and `get_sign_in_options()` says yes, which it does once the function has run with a real sender (the deploy's signed check is enough) and the day's limit isn't 0.

**Senders** (`supabase/functions/send-email/provider.ts`): `resend`; `brevo`, which needs the secret `BREVO_API_KEY`; `disabled`; `test`, the local mailbox, refused outside a local stack. Keep click and open tracking off at the sender: the message has no link and shouldn't get one.

**Limits** are in `app_settings`; days and months are UTC, as at Resend. There is no admin page for them yet:

```sql
select email_sends_per_day, email_sends_kept_for_members, email_sends_per_month from public.app_settings;
select * from private.email_send_days order by day desc limit 7;   -- used
select * from private.email_sender;                                -- sender, and a pause if there is one
update public.app_settings set email_sends_per_day = 250;          -- after a change of plan or sender
update private.email_sender set paused_until = null, pause_reason = null;  -- end a pause early
```

90 codes a day, the last 30 only for people who have an account; 2,900 a month.

**Staging shares the sender's limit.** Resend counts per account (100 a day, 3,000 a month), not per key, so staging's codes come off production's. With `SEND_EMAIL_HOOK=on` each staging deploy therefore sets staging to **10 a day**, 3 of them kept for members, if it still has the defaults 90 and 30. Any other value stays; to test with about 90, choose 89. A second Resend account for staging would end the sharing. When the sender says its own limit is reached, codes stop until the next UTC day, and the page says so. Google isn't affected.

**Used today** (R4's alert is planned for 60, so that there is time to act before the 90):

```sql
select coalesce(sum(new_accounts + members), 0) as used_today
  from private.email_send_days where day = (now() at time zone 'utc')::date;
```

**What a direct call to Auth gets** (measured locally, Auth v2.199.0). Nothing is sent and nothing is used up in any case. The answers can show whether an address has an account, never that it is banned; no setting of Auth changes that:

| Call | Address with an account | Unknown address |
|---|---|---|
| `/otp` | 403 `email_refused: no_allowance` | the same (about 40 ms slower) |
| `/otp` with `create_user: false` | 403 | 422 `otp_disabled` |
| `/recover` | 403 | 200 `{}` |
| `/signup` | 200, an invented user | 403 |
| `/resend` | 200 | 200 |
| `/user` (new address), `/reauthenticate`, signed in | 403 | |

A refused call also changes nothing in Auth: the last code that was sent keeps working.

**Guessing a code.** Auth doesn't count wrong tries per code, only calls per IP address (`rate_limit_verify`, which we set to 300 per 5 minutes because phone networks share addresses). So one connection can try once a second, and the length and life of a code are the only protection. Codes by e-mail have **eight digits** and live **10 minutes**: `mailer_otp_length` = 8 and `mailer_otp_exp` = 600 in every hosted project. With another length the function sends nothing (`wrong_code_length` in its log).

What an attacker with 100 connections can reach, trying all the time:

| | 6 digits | 8 digits |
|---|---|---|
| one code (60,000 tries) | 6% | 0.06% |
| one known address, 10 codes a day (our limit) | about 46% a day | about 0.6% a day |
| any address, all 90 codes of the day | almost certain | about 5% a day |

More connections raise this in proportion. If the web or Auth logs show many failed `/verify` calls, lower `rate_limit_verify`, or set `email_sends_per_day` to 0 for a while: Google keeps working. Phone codes stay at six digits, because that is what SMS providers send.

**The smoke test** (`e2e/specs/smoke.spec.ts`) asks Auth directly for a code to an address that can't exist, on staging and production, without an account. On staging a test account also asks for a new address, which reaches the hook: that is the proof that Auth and the function share the secret. Staging has no e-mail test accounts, because nobody could read their codes: the workflows forbid the `test` sender there. The phone test numbers stay.

**Google.** One OAuth client of type "Web application" for the environment; "Authorised JavaScript origins" is the site's address, and no redirect address is needed. The browser gives Google the hash of a one-time value and Supabase the value itself, so a stolen proof can't be used again. The later Android app needs its own client (type Android, with the signing key's SHA-1) in the same Google project; it passes the web client's id to Google's native window and sends the proof to Supabase with the same one-time value. If its proofs carry another client id, add that one to Google's client ids in Supabase, after the web one.

**What `send-email` must answer** (the same as `send-sms`). `scripts/supabase/check-functions-ready.mjs send-email` checks the first two, and that Auth's hook is on and points at it:

| Call | Answer |
|---|---|
| unsigned or wrongly signed | HTTP 401, body exactly `{"error":"unauthorized"}` |
| rightly signed (Standard Webhooks, `SEND_EMAIL_HOOK_SECRET`), but nobody asked for that code | HTTP 200, `{"error":{"http_code":403,"message":"email_refused: no_allowance"}}`; nothing is sent and nothing counts towards the daily cap |
| no secret set | HTTP 500 `{"error":"not_configured"}` |

The signed call has Supabase's own shape (`user.email`, `email_data`) and each time a new address at `mahol.invalid`, which can't exist. It proves that the function has the secret from GitHub. **It doesn't prove Auth's copy:** what the API shows of that one can't be compared, so a release only warns. The proof is a direct call to Auth that comes back with the function's refusal: the smoke test does that on staging (below).

The check runs before the web is built and, without the signed call, at the end of a rollback. A failed release checks only that Auth's hook is on, because the function may not be deployed yet.

**Who sets the hook.** Staging: `hosted-auth-config.mjs` on each deploy. Production: Terraform, before the first release. The function doesn't exist then, which is safe: Auth can't send anything, and sign-ups are off.

**Turn it on for staging:** `echo "v1,whsec_$(openssl rand -base64 32)" | gh secret set SEND_EMAIL_HOOK_SECRET --env staging`, `gh variable set SEND_EMAIL_HOOK --env staging --body on`, then Deploy staging.

**Rotate production's secret:** new value in the workspace variable `send_email_hook_secret`, apply, then a release at once. Codes by e-mail fail between the two; Google keeps working.

**Auth's own limit** (`rate_limit_email_sent`) is 1,000,000 an hour behind the hook. Auth counts calls that the hook refuses too, so a low limit would let anyone block real codes. The limit that counts is ours, in the database.

## Phone codes in production

Off: production sends no codes by phone. The code, staging's 8 test numbers and the tests stay. To bring them back:

1. A provider adapter exists ("Message provider" below), and its account is limited to Pakistan with a spending limit.
2. **Auth's own SMS provider:** dashboard, Authentication, Providers, Phone: enter the provider and its keys, but leave **Enable Phone provider off**. Auth wants one even though our hook sends the codes, and it is what sends whenever the hook is off (see below). Best is a real Twilio account, limited to Pakistan and with a spending limit; choose "Twilio", because "Twilio Verify" was never tried with the hook. Without a Twilio account use the inert `PLACEHOLDER_TWILIO` values from `scripts/supabase/hosted-auth-config.mjs`: then nothing is sent while the hook is off.
3. `gh secret set SEND_SMS_HOOK_SECRET --env production` and `gh variable set SMS_PROVIDER --env production --body <adapter>`. **Not yet** `SMS_HOOK_PROBE_PHONE`: with phone sign-in still off its check can't pass, and the release refuses it.
4. Workspace variable `send_sms_hook = true`, apply. Then a release: it switches the Send SMS hook on while nobody can sign in by phone yet, and warns that Auth's hourly limit stays low.
5. Check in the dashboard that Authentication, Hooks, Send SMS is on. SQL editor: `update public.app_settings set sms_sends_per_hour = 30;`.
6. Only now `phone_sign_in = true`, apply. In the other order anyone could make Auth send messages past our limits until the release. Terraform refuses `phone_sign_in` without `send_sms_hook`, but it can't see whether the release has run.
7. Sign in with a phone of the team, store its number with `gh secret set SMS_HOOK_PROBE_PHONE --env production`, and run a release: it proves the hook and raises Auth's hourly limit ("Hourly message limit").

**Know this before you do it:** a failed release and every rollback switch the Send SMS hook off (below), and then Auth sends through its own SMS provider. With placeholder values nobody gets a code by phone until the next good release. Google and e-mail are not affected.

To switch them off again: `phone_sign_in = false`, apply; then `send_sms_hook = false`, apply, delete `SMS_HOOK_PROBE_PHONE`, limit back to 0.

## Send SMS hook

In production this section applies only with phone codes switched on.

Supabase's own `/auth/v1/otp` can be called by anyone with the public key, past Turnstile and our limits. So Auth doesn't send codes itself: it asks the Edge Function `send-sms`, which delivers only what our `POST /auth/otp` announced.

1. `/auth/otp`, after Turnstile, country and limits, writes a one-time allowance for the number (2 minutes, `create_otp_send_allowance`). If that fails, it answers 503 and asks for no code.
2. Auth calls `send-sms`, signed with Standard Webhooks (`SEND_SMS_HOOK_SECRET`).
3. The function checks the signature and the timestamp (5 minutes), then `consume_otp_send_allowance` checks the country, refuses any phone change, uses up the allowance, and checks our hourly limit ("Hourly message limit" below). Only then does the provider adapter send.

Everything else is refused: a bad signature, no allowance, a repeated webhook, a missing setting, a database error. Logs (Dashboard, Edge Functions, `send-sms`) carry the outcome and the country only: `sms.sent`, `sms.refused`, `sms.failed`, `sms.timeout` (the provider took too long; the message may still arrive, with a code that no longer works), `sms.replayed`, `sms.unauthorized`, `sms.misconfigured`, `sms.cap_near` (80% of our hourly limit is reached).

| Setting | Where | Staging | Production |
|---|---|---|---|
| `SEND_SMS_HOOK_SECRET` | GitHub Environment secret; the workflow copies it to the function and to Auth | required, else the hook step is skipped with a notice | required when `SEND_SMS_HOOK` is `on`, else not read |
| `SMS_PROVIDER` | GitHub Environment variable; copied to the function | `disabled` when unset | a real adapter when `SEND_SMS_HOOK` is `on` (`disabled`, `test` and unset stop the release), else not read |
| `SEND_SMS_HOOK` | GitHub Environment variable | `off` switches the hook off and keeps it off | exactly `on` makes a release switch the hook on. Anything else: the release leaves the hook as it is, with a notice |

Make a secret with `echo "v1,whsec_$(openssl rand -base64 32)" | gh secret set SEND_SMS_HOOK_SECRET --env <environment>`. To rotate it, set a new one and run the deploy. For the seconds between the function and Auth getting the new value, codes to real numbers are refused; test numbers are not affected.

**Order on staging:** migrations, function, function secrets, a check that the function answers, Auth pointed at it, a check that a direct call is refused, web.

**Order in production** (`release.yml`, only with `SEND_SMS_HOOK=on`). The hook refuses every sign-in that has no allowance, so it is never on while a web that may not write allowances is live:

1. Before the tag: the settings are checked, and the release stops if production Auth has any test OTP number. Without `on` that check doesn't run, so look in the dashboard (Authentication, Providers, Phone).
2. Migrations, function, build, smoke tests, promote. The hook hasn't been touched, so a failure up to here changes nothing for sign-in.
3. Function secrets, a signed call that the function must refuse, Auth pointed at the function, the signed call again, a minute's wait, a direct call to Auth for our own number that must be refused, Auth's hourly SMS limit raised (all in `scripts/supabase/release-send-sms-hook.mjs`), then a check of Auth's settings and the function again.
4. If any of step 3 or the 15-minute watch fails: Auth's limit down, hook off, web back, in that order. Mode `rollback` also starts with the first two, always.

After either rollback the hook stays off until a release with `SEND_SMS_HOOK=on`, and direct calls are not refused by us meanwhile. **Keep Auth's own SMS provider configured in production**: with the hook off, it is what delivers the codes, before the hook step as well as after a rollback. Without it nobody can sign in at those moments.

**The 8 test numbers keep signing in on staging at every step**, because Auth answers a test number before it looks at the hook. Measured with the hook unreachable, and repeated by a test (below). So it doesn't matter that the previous web build, which writes no allowances, is live until the new one is, or comes back when the smoke tests fail. Other numbers get nothing in either case: there is no provider.

### Check that direct calls are refused

Each staging deploy runs `scripts/supabase/check-send-sms-gate.mjs` and puts its report in the run summary under "Direct OTP calls". By hand (needs `SUPABASE_ACCESS_TOKEN` in the environment, never pasted in chat):

```bash
SUPABASE_PROJECT_REF=<ref> node scripts/supabase/check-send-sms-gate.mjs --env staging
```

It first reads Auth's settings: the hook must be on, with this project's function as its address. Then it calls Auth directly for +923000000000, which is nobody's number, and expects `HTTP 403 "sms_refused: no_allowance"`; any 2xx fails at once. Then test number 04 signs in and asks for a phone change, expecting `"sms_refused: phone_change_not_supported"`. Exit code 0 is a pass, 1 a failure, 3 not proven (Auth's own rate limit answered first, HTTP 429). The deploy fails on both 1 and 3.

With `--env production` it never calls Auth, because with the hook off that would text a real person. It reads the same settings, then sends the function itself a signed event for a number without an allowance and expects the refusal. The event names two different numbers, which the function never delivers, so nothing can be sent even by accident.

### Hourly message limit

There are two limits. While the hook is on, only the first is meant to stop anything:

| Limit | Counts | Value |
|---|---|---|
| Ours: `app_settings.sms_sends_per_hour` | codes we allow to be sent, in the last 60 minutes, for the whole project | 30 (0 to 500; 0 stops all codes) |
| Auth's: `rate_limit_sms_sent` (Dashboard, Authentication, Rate Limits) | every call to `/auth/v1/otp`, also those the hook refuses | 1,000,000 behind a proven hook, else 30 |

Auth's limit used to be the only one, but anyone can use it up with refused direct calls, and then nobody gets a code for up to an hour. So we count real sends ourselves, and Auth's is out of the way while the hook is on. Why 1,000,000: Auth lets one address make 12,000 calls an hour (`rate_limit_otp`, 1000 per 5 minutes), so using it up takes more than 80 addresses at full speed. It is still a finite number, because every refused call runs the function. The Management API accepts 1 to 2147483647.

**A high limit without the hook would let anyone make Auth send up to a million messages an hour at our cost.** So the scripts keep this order and read every change back:

- **On:** hook on; the function refuses a signed call; the running Auth uses the hook; then the limit up. Auth's settings are not proof of the third point: on staging Auth used its own provider for about 5 seconds after the change. Staging therefore calls Auth directly until our refusal comes back. Production is only called for a number of our own, after a minute's wait, because without the hook the call would text whoever has it.
- **Production needs our own number for that:** `gh secret set SMS_HOOK_PROBE_PHONE --env production` (typed at the prompt, never in chat), in the form `+923XXXXXXXXX`, of a phone in the team's hands that already has a production account. No account is created. If the hook doesn't work after all, that phone gets one real code and the release rolls back. Without the secret, or when Auth's own rate limit answers, the hook still goes on, the limit stays 30, and the run shows a warning: direct calls can then block sign-ins until a release with the number.
- **Off:** the limit down to 30, then the hook off. If the limit can't be lowered, the hook stays on and the step fails.
- **Anything that fails or can't be checked** ends with 30: no hook secret, a function that doesn't answer, a setting that didn't take, a direct call that isn't refused, or one that Auth's own rate limit answers (then run the deploy again in an hour). If lowering fails too, the log says `ACTION NEEDED`: set 30 in the dashboard at once. The next good deploy raises it again.

With the hook off, 30 is the limit for all real sign-ins together, and direct calls count towards it again.

**Before public sign-up, look at two numbers together:** one address may ask for 30 codes an hour (`otp_ip`), and 30 is also our limit for everyone. So one person who passes Turnstile can use it all up. Set `sms_sends_per_hour` well above 30, at what the provider's spending limit allows, or lower `otp_ip`.

**Change our limit** (admins; 0 to 500, more needs a migration): in the SQL editor `update public.app_settings set sms_sends_per_hour = 60;`, or with an admin session `client.from("app_settings").update({ sms_sends_per_hour: 60 }).eq("id", true)`. It works at once. Only the second leaves an audit row.

**When it is reached:** `send-sms` logs `sms.refused` with `send_cap_reached` as an error, and the person sees "Too many tries. Please wait a few minutes, then try again." The allowance is used up, so they must ask for a new code. Places free up as sends turn an hour old. `sms.cap_near` appears for each send from 80% on. First find out why:

```sql
select date_trunc('minute', created_at) as minute, reason, count(*)
from private.sms_hook_decisions
where created_at > now() - interval '1 hour'
group by 1, 2 order by 1;
```

Real growth: raise the limit. An attack: leave it, and look at the Turnstile and limiter lines of `/auth/otp` in the web logs. `send_cap_missing` means that the setting is gone or out of range; nothing is sent until it is fixed.

### Turn the hook off by hand (staging)

- **At once, limit first:** Dashboard, Authentication, Rate Limits, SMS messages per hour: 30, save, reload the page and check that it says 30. **Only then** Authentication, Hooks, Send SMS, disable. The next deploy switches it on again. The limit can also be lowered from a terminal (needs `SUPABASE_ACCESS_TOKEN` in the environment): `SUPABASE_PROJECT_REF=<ref> node scripts/supabase/hosted-auth-config.mjs --env staging --low-sms-limit`.
- **To keep it off:** `gh variable set SEND_SMS_HOOK --env staging --body off`, then run Deploy staging, which does both in that order. Delete the variable and deploy to undo it.
- **Somebody switched it off without lowering the limit:** lower it now, as above.

With the hook off, direct calls are no longer refused by us. Never leave it off on staging once Auth there has a working SMS provider.

**Production:** the same order. Dashboard, Authentication, Rate Limits, SMS messages per hour: 30, save, reload and check. Only then Authentication, Hooks, Send SMS, disable, and delete the variable `SEND_SMS_HOOK` in the environment `production`, or the next release switches it on again. Check first that Auth's own SMS provider is configured.

### Message provider

`supabase/functions/send-sms/provider.ts` holds the adapters: `disabled` (always answers "can't send") and `test` (keeps messages in memory; refused anywhere but the local stack). To add a real one:

1. Write `supabase/functions/send-sms/<name>.ts` with a function that returns an `SmsProvider`: `send({ to, code, locale }, { signal })`. It gets the code and the language, not text, because WhatsApp sign-in messages are templates the provider approved beforehand; map `en` and `ur` to template names inside the adapter.
2. Pass `signal` to `fetch`: the function gives an adapter 2.5 s of Auth's 5 s. Don't retry. Return `{ ok: false, reason: "rejected" }` when the provider says no and `"unavailable"` when it fails. Never log or throw the number, the code or the provider's reply.
   - **Timeouts:** after 2.5 s the user is told the code couldn't be sent and Auth discards it, but the provider may already have taken the message, so it can still arrive with a dead code (and cost money). The log then says `sms.timeout`, not `sms.failed`. Watch how often it appears before opening sign-up; if it is more than rare, choose a faster endpoint or provider. If the provider lets a message expire, set that to a few minutes.
3. Add its name to `selectProvider`, reading its credentials there; return a `problem` when one is missing.
4. Add tests to `apps/web/tests/send-sms/` with a fake `fetch`: both languages, a refusal, a timeout, and nothing secret in the logs.
5. In both workflows' "Configure send-sms" steps, add the credentials to the environment file the same way as `SEND_SMS_HOOK_SECRET`. Set them with `gh secret set`, never in chat.
6. Limit the provider account to Pakistan and set a spending limit. Then `gh variable set SMS_PROVIDER --env staging --body <name>`, deploy, and sign in with your own phone. Production: the same variable plus `SEND_SMS_HOOK_SECRET` in the environment `production`, then `SEND_SMS_HOOK` set to `on`, then a release.

### How Supabase Auth behaves (measured on v2.199.0, the local stack's version)

`apps/web/tests/send-sms/hook.integration.test.ts` runs a real Auth server against the real handler and database in CI, so an upgrade that changes most of this fails there first.

| Question | Answer |
|---|---|
| Do test numbers reach the hook? | No. They also skip the hourly SMS limit |
| What does a refused caller see? | The status and message we return: HTTP 403, `error_code` `unknown`, `msg` `sms_refused: <reason>`. If the hook answers 4xx or 5xx itself, Auth answers 500; if it can't be reached or takes over 5 s, 422 `hook_timeout…`. Our app shows all of these as "couldn't send the code" |
| Does a refused direct call leave an unconfirmed user? | No. The new user is rolled back. For an existing user nothing changes, and a code sent earlier still works |
| Does it use up Auth's project-wide hourly SMS limit? | **Yes.** Auth counts the call before it asks the hook, which is why that limit is raised while the hook is on |
| Must an SMS provider stay configured in Auth? | Not on this version. We keep the inert placeholder on staging, because the hosted settings API wasn't tested without one |

**What remains.** Someone who passes Turnstile and stays under the per-number and per-address limits from many addresses can still use up our own limit with real sends. Then nobody but the test numbers gets a code until places free up. `sms.cap_near` is the early warning. See `docs/DECISIONS.md`, 2026-12-26, "Count real sends ourselves".

## Staging demo data

`supabase/seed.sql` (local and staging only, never production) adds 40 demo users (the test OTP numbers 01 to 05 among them) and 60 plans, and **opens sign-up** on staging (`app_settings.public_signup = true`). It is not idempotent (plain inserts with fixed ids), and `supabase db push --include-seed` would re-run it whenever the file changes and fail on duplicate keys, so CI does not use it. Instead `deploy-staging.yml`:

1. checks the project is the staging project (`hosted-auth-config.mjs --env staging --check-project`, same allow-list); if that check fails or is skipped, the seed does not run;
2. asks, read-only, whether seed user `00000000-0000-4000-8000-000000000001` exists (`supabase db query --remote --read-only`);
3. if it does, skips with a notice (every later deploy);
4. if not, runs `begin; <seed.sql>; commit;` once with `supabase db query --remote --file`. One transaction, so a failure leaves nothing behind and the next deploy tries again.

**Staging holds demo data only, never real personal data.** The test OTP code (123456) and the test numbers are public (they are in this repository), and the staging anon key ships in the staging web bundle, so anyone who can reach it can sign in on staging as an ordinary test number (01, 02, 04, 05) or a fresh-signup number (91 to 93). This is accepted for staging (docs/00-overview.md §3.6) because nothing real is there. **The admin (`+923000000003`) is different:** without the secret below, a stranger could run staging. Consequences: never copy production data to staging, never invite real users to staging, and treat everything on staging as public. Production never gets test numbers (the script and Terraform refuse it).

**The admin's own code** (Abdullah, once). Until this is done every staging deploy warns and the admin keeps the public code.

1. `gh secret set STAGING_STAFF_OTP --env staging` and, at its prompt, 6 digits that nobody would guess (not 123456). Keep them in the password manager.
2. `gh workflow run deploy-staging.yml --ref main`, wait for green. The warning is gone.
3. Changing the code signs nobody out. SQL editor of **staging**: `delete from auth.sessions where user_id = '00000000-0000-4000-8000-000000000003';` ends every admin session that was opened before. An open page can still work for up to an hour.
4. Look at what the admin did: `/admin`, Audit log, and `select id, role from public.profiles where role <> 'user';` (expected: ...03 admin, ...06 ambassador).

The smoke tests, Lighthouse and k6 use ordinary members or nobody, so they work with or without it. Local and CI keep 123456. Six digits can still be guessed by somebody with much time (300 tries per 5 minutes and address), so change the code now and then in the same way. If staff get more test numbers in `seed.sql`, add them to `STAFF_TEST_PHONES` in `hosted-auth-config.mjs` (a unit test compares).

**Never delete the secret `STAGING_STAFF_OTP`.** The next staging deploy would give the admin the public code 123456 again, with only a warning, and stay green. To change the code, set a new value.

**Staging's public key in old logs.** Until 2026-12-27 `lighthouse.yml` and `load-smoke.yml` printed it. They now read it from the site and mask it; no workflow may take it from a variable, because GitHub prints those. Two optional steps, Abdullah's decision:

- **Delete the old runs:** `gh run list --workflow lighthouse.yml --limit 200` and the same for `load-smoke.yml`, then `gh run delete <id>` for each run from before the change. Nothing else was in them: the Lighthouse reports, which hold the bypass secret and a test session, were never uploaded (the upload step skips the hidden folder `.lighthouseci`), and they are now cleaned before that step.
- **New publishable key:** Supabase, `mahol-staging`, Settings, API Keys: create a second publishable key; put it in place of the old one in Vercel (project `mahol-staging`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`; if `NEXT_PUBLIC_SUPABASE_ANON_KEY` holds the old one, there too) and in the GitHub variable of the same name; run Deploy staging; when it is green delete the old key. If the printed key is the older "anon" key (it starts with `eyJ`), it can only be switched off together with the old service-role key (same page, legacy keys): first check that nothing uses either.

Changes to `seed.sql` therefore do not reach staging automatically. Demo plan dates are relative to the seed run, so they age. To re-seed staging (Abdullah, or a session with his OK; never production): in the dashboard SQL editor delete the seed users, `delete from auth.users where raw_user_meta_data ->> 'seed' = 'true';` (profiles, interests links, plans and memberships cascade), then run Deploy staging. Leave the interests: they come from a migration (`20261226170200`), and the seed skips the ones that exist.

## Terms: publishing a new version

The legal text is compiled into the web app (`packages/i18n/legal`, `LEGAL_TEXT_VERSION`). The version people accept is in the database. The app records an acceptance only when the two match, so keep this order:

1. Change the text and `LEGAL_TEXT_VERSION` in one pull request, and **deploy the web with the new text first**.
2. **Then publish**: `select private.publish_legal_version('<the same version>', p_is_placeholder => false);`. A version that starts with `draft` is refused here (`legal_draft_version`), so give the reviewed text a version of its own in step 1, for example `2027-01`.

Between the two steps (and if they are done the wrong way round) nobody can accept: `/consent` and onboarding say the choice could not be saved, and the web logs `legal.text_version_mismatch`. Do step 2 right after step 1.

## Opening public sign-up

Sign-up is invite-only by default, and two switches control it. **Flip both** to open it, and both to close it again:

1. **Database (the real gate):** as an admin, set `update public.app_settings set public_signup = true;`. The Auth "Before User Created" hook (`private.hook_before_user_created`) then accepts any mobile number from an enabled country (`public.allowed_phone_countries`, Pakistan only today; see "Auth hooks"). While it is off, only phones listed in `public.signup_invites` can create an account. Each hosted project must have the hook enabled (Dashboard → Authentication → Hooks → Before User Created → Postgres function `private.hook_before_user_created`). `supabase/config.jsonc` only configures it for local and CI.
2. **PostHog flag `public_signup`** (UI only): turn it on in that environment's PostHog project. While it is off, the sign-in page doesn't offer account creation and shows "invite-only" for unknown numbers.

Staging is already open at the database switch: the first-run seed sets `public_signup = true` ("Staging demo data").

Opening only the flag gives "invite-only" errors from the hook. Opening only the database leaves the UI closed. Check afterwards by signing in on staging with a number that has no account.

## Checklist (copy into the release PR or issue)

- [ ] CI green on the tag commit; staging deploy and smoke green
- [ ] migrations reviewed by Abdullah; none are destructive without `-- contract:` and 24h soak
- [ ] feature flags set for anything user-visible
- [ ] Abdullah on call for 30 minutes after release
- [ ] rollback target noted (previous tag)

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| "Check that direct OTP calls are refused" fails | the report shows what Auth answered: HTTP 429 = one of Auth's own rate limits is used up (wait an hour); `not_configured` = function secrets; HTTP 500 = the two copies of the secret differ, or the function is down; anything without `sms_refused` = Auth isn't using the hook | run Deploy staging again; then compare Dashboard, Authentication, Hooks with "Send SMS hook" |
| Sign-in says the code couldn't be sent | `send-sms` logs: `no_allowance`, `provider_disabled`, `provider_unavailable`, `send_cap_missing` | "Send SMS hook" |
| Sign-in says "Too many tries" to people who hardly tried | `send-sms` logs `send_cap_reached` (our hourly limit), or the web logs `auth.otp.send_failed` with nothing in `send-sms` (Auth's own) | "Hourly message limit" |
| A log says `ACTION NEEDED: Auth's hourly SMS limit could not be lowered` | the Management API didn't answer, or the token lacks access | set it to 30 in the dashboard at once (Authentication, Rate Limits) |
| `/auth/otp` answers 503 with `auth.otp.allowance_refused` in the web logs | the allowance couldn't be written: wrong or missing `SUPABASE_SECRET_KEY`, or the database is down | fix the key, redeploy |
| "Check that nobody can sign up past our rules" stops a release | the message names the Auth setting that is wrong, or the server key is refused. Nothing has changed yet | "What stops a release early"; apply Terraform or correct the setting, then run the release again |
| "Check the settings of this release" stops a release | the names are in the log | "Settings for a release" |
| "Check the production project and its backup" stops a release | paused project, no backup, wrong `SUPABASE_PLAN` | "What stops a release early", "Backup before a release" |
| "Check that the Send Email hook is still on" fails | somebody switched it off, or `send-email` has no secret | at once in the dashboard: Authentication, Hooks, Send Email on. Then apply Terraform and run a release |
| Staging stops with "No working server key" | the stored value is not a working key (one likely cause: the Supabase CLI prints secret keys masked, so a copy from there never works) | dashboard, Project Settings, API Keys: copy the secret key, then `gh secret set SUPABASE_SECRET_KEY --env staging` and paste it at the prompt |
| Release stops at "Check the Send SMS hook settings" | `SEND_SMS_HOOK` is `on`, and `SEND_SMS_HOOK_SECRET` is missing, `SMS_PROVIDER` is missing, `disabled` or `test`, or production Auth has a test OTP number | the message names it. To ship without the hook, delete the variable `SEND_SMS_HOOK` |
| "Turn the Send SMS hook off" fails in a release or rollback | the Management API didn't answer, or the token lacks access; the hook also stays on when Auth's limit couldn't be lowered | in the dashboard at once: Authentication, Rate Limits, SMS messages per hour to 30, then Authentication, Hooks, Send SMS off. With an older web live, every sign-in is refused until then |
| `gate` fails with "only abdullahamir2308" | wrong account ran it | run it as the owner |
| `gate` fails with "run from main" | picked a feature branch in the UI | choose `main` |
| `verify` says no successful `deploy-staging.yml` for the SHA | staging deploy skipped (credentials missing) or failed | fix staging credentials, run Deploy staging on that commit |
| Staging deploy shows notices "skipped" | secrets not set yet | expected until `SUPABASE_ACCESS_TOKEN` and Vercel secrets are added |
| `db push` says `connect ECONNREFUSED 127.0.0.1:54322` | the command ran without `--remote`, so the CLI aimed at a local database; keep `--remote` after `supabase link` |
| `supabase db push` asks for a password | `SUPABASE_DB_PASSWORD` missing or wrong | re-set the environment secret |
| "Apply staging Auth config" fails with `HTTP 4xx` | token lacks access, or the API rejected a key (the message names it) | fix the token or the key in `scripts/supabase/hosted-auth-config.mjs`, add a test, rerun |
| "... did not take effect: <key>" | the API accepted the PATCH but ignored a key | check the key name against the Management API reference; set it in the dashboard meanwhile |
| Test number sign-in fails on staging with "invite-only" | not seeded yet, or `public_signup` was turned off | check the seed step's notice; `select public_signup from public.app_settings;` |
| Seed step fails with a duplicate key | partial manual re-seed (some seed users still there) | follow the re-seed steps in "Staging demo data" |

Unverified until the first production release: the `--skip-domain` plus `promote` flow, `vercel rollback`, and filtering deployments by `meta-release`. Fix the workflow if the CLI behaves differently.
