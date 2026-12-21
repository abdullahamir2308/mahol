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
| Staging Auth config (`scripts/supabase/hosted-auth-config.mjs --env staging`) | the migration step, plus var `STAGING_URL` | migrations skipped or `STAGING_URL` missing |
| Demo data (`supabase/seed.sql`, first run only) | the migration step, and the project check (`--check-project`: name contains "staging") | migrations skipped; check failed or skipped; already seeded (notice) |
| Web (Vercel) + smoke tests | secret `VERCEL_TOKEN`, vars `VERCEL_PROJECT_ID`, `VERCEL_ORG_ID` | any is missing |

Auth config and demo data run before any Vercel step, so they work while `VERCEL_TOKEN` is missing.

Run it by hand: Actions, Deploy staging, Run workflow (branch `main`). On failure the workflow reverts staging web to the previous deployment (when it can) and opens an issue.

## Release to production (manual)

Only the owner can run `release.yml`. It is `workflow_dispatch` only.

1. Check `docs/STATE.md`, that staging is green on the commit you want to ship, and that the on-call person (Abdullah) is available for 30 minutes (§10.6).
2. Pick the version, for example `v0.1.0` (semver, a leading `v`).
3. Run it:

   ```bash
   gh workflow run release.yml --ref main -f mode=release -f tag=v0.1.0 -f confirm=v0.1.0
   ```

   or Actions, Release, Run workflow from `main`: `mode` release, `tag` and `confirm` both `v0.1.0`.
4. Job `gate` fails fast unless: the actor is `abdullahamir2308`, the run is from `main`, the tag looks like `v1.2.3`, and `confirm` equals `tag`. This is the software approval used while GitHub Pro is off (see below).
5. Job `verify` checks that the commit is on `main`, that `ci.yml` and `deploy-staging.yml` succeeded for it, lists pending migrations, and enforces the contract rule (a `-- contract:` migration needs the previous release live 24 hours, §10.3). Read its summary.
6. Job `deploy` (environment `production`) creates the tag, records the latest backup, applies migrations, deploys Edge Functions, builds web with production variables, deploys it without domains, runs the smoke tests against that URL, promotes it, then watches `/api/health` for 15 minutes. If the watch fails after promotion it rolls web back and opens a P1 issue. The database is fix-forward.
7. On success it publishes the GitHub Release with generated notes. Note the previous tag as the rollback target.

Production needs every credential; unlike staging it fails instead of skipping. Environment `production` holds: vars `SUPABASE_PROJECT_REF`, `VERCEL_PROJECT_ID`, `VERCEL_ORG_ID`, `PRODUCTION_URL`, `PRODUCTION_DOMAIN`; secrets `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `VERCEL_TOKEN`, optionally `VERCEL_AUTOMATION_BYPASS_SECRET`.

### Sign-in protection: Turnstile and the OTP limiter (W2.5)

`POST /auth/otp` refuses to send codes (503) on any `APP_ENV` other than `development`/`test` unless it has a real Cloudflare Turnstile key pair AND the limiter's service-role key. Cloudflare's test keys count as unset there.

| Variable | Where it lives | Staging | Production |
|---|---|---|---|
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Vercel project env (build time) | `mahol-staging`, production target | `mahol`, production target |
| `TURNSTILE_SECRET_KEY` | Vercel project env (runtime) | same | same |
| `SUPABASE_SECRET_KEY` | GitHub Environment secret, passed at deploy with `vercel deploy --env` | secret in `staging` (a warning when missing; OTP then answers 503) | secret in `production`, or the Vercel project env; `release.yml` fails without either |
| `RATE_LIMIT_PEPPER` | GitHub Environment secret, passed the same way | optional | optional (recommended) |
| `APP_ENV` | set by the workflow at deploy (`--env`) | `staging` | `production` |
| `SMOKE_BYPASS_SECRET` | GitHub Environment secret (32+ characters), passed at deploy with `vercel deploy --env` and to the smoke tests | secret in `staging`; without it the sign-in smoke tests skip (notice) | never set, never passed; the app ignores it unless `APP_ENV=staging` |

`RATE_LIMIT_PEPPER` is the HMAC key for limiter keys. Without it, a pepper is derived from `SUPABASE_SECRET_KEY`, so rotating that key resets the counters (harmless). The workflows map the secrets to runtime-only names, so `next build` never sees the service-role key. `release.yml` checks the names with `vercel env ls` before building. Add the values with each CLI's own prompt (`gh secret set SUPABASE_SECRET_KEY --env staging`, `vercel env add TURNSTILE_SECRET_KEY production`), never in chat. Use a Turnstile widget whose hostnames list only that environment's domain. Limits and fail modes: `docs/DECISIONS.md` (2026-12-20).

NEXT_PUBLIC values are inlined at build time and differ per environment, so production is built with production variables from the same commit. It does not promote the staging build (this deviates from the wording of §7.4 step 5 and is intentional).

## GitHub free plan: what is not enforced, and the manual steps for later

On a private repository the free plan cannot do branch protection or required reviewers (the API answers 403). Until GitHub Pro is enabled:

- `main` is protected only by discipline: never push to it, always PR, merge only when `CI passed` is green. CODEOWNERS routes review requests to Abdullah but does not block merges.
- `release.yml` uses the software gate above. `environment: production` is still on the jobs, so enabling reviewers later adds a real approval without editing the workflow.
- The Terraform resources exist but are off: `manage_github_branch_protection` and `manage_github_environment_protection` (default `false`).

When Abdullah enables GitHub Pro, do either of the following.

**Option A, Terraform:** in the HCP workspaces set `manage_github_branch_protection = true` (staging root only), `manage_github_environment_protection = true` and `github_reviewer_user_ids = [<numeric id of abdullahamir2308>]` (find it with `gh api users/abdullahamir2308 --jq .id`), then review and apply by hand (`infra/README.md`).

**Option B, by hand in the GitHub UI:**

1. Settings, Branches, Add branch ruleset (or classic rule) for `main`:
   - Require a pull request before merging; required approvals 0 while Abdullah is the only maintainer (the author cannot approve their own PR), and tick Require review from Code Owners once a second reviewer exists.
   - Require status checks to pass: add `CI passed`; require branches to be up to date.
   - Require linear history; block force pushes; block deletions.
2. Settings, Environments, `production`: Required reviewers add Abdullah; Deployment branches limit to `main`.
3. Settings, Environments, `staging`: leave open, deployment branches `main`.
4. Settings, Code security: enable Dependabot alerts (free) and, if GHAS is bought, dependency review and CodeQL (docs/ops.md §7.2 `security` row).

Afterwards, keep the software gate: it is cheap and stops accidental runs.

## Infrastructure changes

Terraform lives in `infra/` (`infra/README.md`). CI validates and plans with dummy variables on every PR that touches `infra/`. Applying is done by Abdullah from HCP Terraform or his own shell, staging first, then production. No workflow and no session applies infrastructure.

## Auth hooks (each hosted project)

`supabase/config.jsonc` wires two Auth hooks for local and CI only (`supabase config push` is not used: it would push local values such as the Postgres Send SMS hook). Hosted projects:

- **Staging: automatic.** After migrations, `deploy-staging.yml` runs `scripts/supabase/hosted-auth-config.mjs --env staging`. Through the Management API (GET, then PATCH only what differs, then GET to verify) it sets: `site_url` = `STAGING_URL`; adds `STAGING_URL/**` and `http://localhost:3000/**` to the redirect allow list (keeps entries added by hand); enables the phone provider; sets the test OTP numbers from `supabase/config.jsonc` (`auth.sms.test_otp`, code 123456) valid for 90 days, renewed when fewer than 30 days remain; enables Before User Created → `pg-functions://postgres/private/hook_before_user_created`; turns a Postgres Send SMS hook off if one is set; caps the SMS rate limit at 30 per hour (a lower value is kept); raises Auth's per-IP limits to `rate_limit_otp` (sign-ups/sign-ins) 1000 and `rate_limit_verify` 300 per 5 minutes (higher values are kept), because every OTP send now comes from our server's IPs and the app limiter (Turnstile + `otp_phone`/`otp_phone_day`/`otp_ip`) is the real control (W2.8 M4). It prints a redacted diff (secrets and test OTP codes hidden), never the token, and retries HTTP 429/5xx and network errors twice with backoff.
  - No SMS provider on staging yet, so the script sets the same **inert placeholder Twilio** IDs as local. Only the 8 test numbers can sign in on staging; a real number gets no SMS. Once a real provider is configured in the dashboard, the script leaves it alone.
  - The script refuses any `--env` other than `staging`, and uses an **allow-list**: the project's name (from the Management API) must contain "staging" (`mahol-staging` does); a missing or other name exits 2 before anything is read or changed. `--check-project` runs only that check; CI runs it before the seed. Test OTPs must never reach production.
  - Check without changing anything (needs a token in the environment, never pasted in chat): `SUPABASE_PROJECT_REF=<ref> STAGING_URL=<url> node scripts/supabase/hosted-auth-config.mjs --env staging --dry-run`.
  - If test OTP sign-in stops working on staging after a long pause in deploys, the 90-day window lapsed: run Deploy staging.
- **Production: by hand** (or Terraform: the production root's `before_user_created_hook` is `false` until the first release has run the migrations that create the hook function, then `true`; order in `infra/MANUAL.md`). No test OTPs, a real Twilio Verify account:

1. **Before User Created** → Postgres function `private.hook_before_user_created` (Dashboard → Authentication → Hooks). Rejects new accounts whose phone isn't from an enabled country, and enforces invite-only sign-up.
2. **Send SMS** refuses an SMS (sign-in, sign-up or phone change via `PUT /auth/v1/user`) to a number outside the enabled countries. Without it, a signed-in user can make Auth text any country (SMS pumping). The policy is the Postgres function `private.hook_send_sms`, but a Postgres hook can't deliver SMS, so **don't point a hosted project's Send SMS hook at it** (every SMS would silently stop). Hosted projects need an HTTP Send SMS hook (an Edge Function that applies the same check and then sends through Twilio). That function is a follow-up, not built yet. Until it exists:
   - set **Twilio Geo Permissions to Pakistan only** (Twilio Console → Messaging/Verify → Geo permissions) as soon as the Twilio account exists. This is the provider-side block, and it is required anyway;
   - keep the Auth SMS rate limit low (Dashboard → Authentication → Rate limits), and raise the per-IP "sign-ups and sign-ins" (1000) and "token verifications" (300) limits as on staging (W2.8 M4);
   - when a country is enabled in `allowed_phone_countries`, add it to Twilio Geo Permissions in the same change.

Terraform parity: `infra/modules/supabase_project` sets the same Before User Created keys (variable `before_user_created_hook`, default `true`) and allows `test_otp` only on a project whose name contains "staging". It does not set the test OTP expiry, so if HCP Terraform is applied to staging, re-run Deploy staging afterwards.

Enabling a country is a data change by an admin: `update public.allowed_phone_countries set enabled = true where iso_code = 'AE';` (insert the row first if it is missing, with its `national_pattern` and `national_max_digits`). Add `auth.countries.<name_key>` strings to both catalogs first; until then the sign-in page shows the ISO code and a generic hint.

## Staging demo data

`supabase/seed.sql` (local and staging only, never production) adds 40 demo users (the test OTP numbers 01 to 05 among them) and 60 plans, and **opens sign-up** on staging (`app_settings.public_signup = true`). It is not idempotent (plain inserts with fixed ids), and `supabase db push --include-seed` would re-run it whenever the file changes and fail on duplicate keys, so CI does not use it. Instead `deploy-staging.yml`:

1. checks the project is the staging project (`hosted-auth-config.mjs --env staging --check-project`, same allow-list); if that check fails or is skipped, the seed does not run;
2. asks, read-only, whether seed user `00000000-0000-4000-8000-000000000001` exists (`supabase db query --remote --read-only`);
3. if it does, skips with a notice (every later deploy);
4. if not, runs `begin; <seed.sql>; commit;` once with `supabase db query --remote --file`. One transaction, so a failure leaves nothing behind and the next deploy tries again.

**Staging holds demo data only, never real personal data.** The test OTP code (123456) and the test numbers are public (they are in this repository), and the staging anon key ships in the staging web bundle, so anyone can sign in on staging as any test number, including the admin (`+923000000003`; kept because e2e covers admin flows) and the fresh-signup numbers 91 to 93. This is accepted for staging (docs/00-overview.md §3.6) because nothing real is there. Consequences: never copy production data to staging, never invite real users to staging, and treat everything on staging as public. Production never gets test numbers (the script and Terraform refuse it).

Changes to `seed.sql` therefore do not reach staging automatically. Demo plan dates are relative to the seed run, so they age. To re-seed staging (Abdullah, or a session with his OK; never production): in the dashboard SQL editor delete the seed users, `delete from auth.users where raw_user_meta_data ->> 'seed' = 'true';` (profiles, interests links, plans and memberships cascade), and the 13 demo interests listed under "Demo interests" in `seed.sql` (`delete from public.interests where slug in (...)`; their slugs are unique, so the seed fails while they exist), then run Deploy staging.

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
| `gate` fails with "only abdullahamir2308" | wrong account ran it | run it as the owner |
| `gate` fails with "run from main" | picked a feature branch in the UI | choose `main` |
| `verify` says no successful `deploy-staging.yml` for the SHA | staging deploy skipped (credentials missing) or failed | fix staging credentials, run Deploy staging on that commit |
| `deploy` says missing production configuration | environment vars or secrets not set | set them (`infra/MANUAL.md`), rerun |
| Staging deploy shows notices "skipped" | secrets not set yet | expected until `SUPABASE_ACCESS_TOKEN` and Vercel secrets are added |
| `db push` says `connect ECONNREFUSED 127.0.0.1:54322` | the command ran without `--remote`, so the CLI aimed at a local database; keep `--remote` after `supabase link` |
| `supabase db push` asks for a password | `SUPABASE_DB_PASSWORD` missing or wrong | re-set the environment secret |
| "Apply staging Auth config" fails with `HTTP 4xx` | token lacks access, or the API rejected a key (the message names it) | fix the token or the key in `scripts/supabase/hosted-auth-config.mjs`, add a test, rerun |
| "... did not take effect: <key>" | the API accepted the PATCH but ignored a key | check the key name against the Management API reference; set it in the dashboard meanwhile |
| Test number sign-in fails on staging with "invite-only" | not seeded yet, or `public_signup` was turned off | check the seed step's notice; `select public_signup from public.app_settings;` |
| Seed step fails with a duplicate key | partial manual re-seed (demo interests still there) | follow the re-seed steps in "Staging demo data" |

Unverified until the Vercel project exists (first staging run will confirm): `vercel deploy --target=staging` for a custom environment, the `--skip-domain` plus `promote` flow, `vercel rollback`, and filtering deployments by `meta-release`. Fix the workflow if the CLI behaves differently.
