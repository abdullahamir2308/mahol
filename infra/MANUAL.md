# Manual infrastructure steps

docs/ops.md §11.1: anything Terraform cannot (or should not) manage, with exact steps. Never paste a secret into chat or a commit; use each CLI's own prompt (docs/ops.md §16).

## HCP Terraform (state)

1. Sign in at app.terraform.io, create an organization, then two CLI-driven workspaces: `mahol-staging`, `mahol-production`.
2. In each workspace add the sensitive variables listed in `envs/<env>/variables.tf` (Variables, Add variable, Sensitive on). Provider credentials: Supabase access token, Vercel API token, Better Stack token, GitHub token.
3. In `envs/<env>/versions.tf` replace `<hcp-organization>` and uncomment the `cloud {}` block. Run `terraform login` (it opens its own prompt) and `terraform init`.
4. For `infra.yml` real plans: `gh secret set TF_API_TOKEN` (a team token) and `gh variable set TF_CLOUD_ENABLED --body true`.

5. The workspace `mahol-staging` is optional: that root is only planned. `mahol-production` is needed before the first apply.

## Production, step by step

The whole way from the accounts to the first invites. Nothing here is run by a session or a workflow: Abdullah does it, in this order. Where a runbook has the details, this list only names it. Each secret goes into the service's own prompt or into HCP Terraform (Variables, type "Terraform", Sensitive on).

**Prepare**

1. **Accounts:** Google Cloud (OAuth client of type Web, with production's address as an authorized JavaScript origin), Resend (domain confirmed, a key that may only send), Cloudflare (Turnstile widget for production's address only; R2 for the backups), Better Stack, HCP Terraform (above).
2. **Supabase project by hand:** dashboard, New project, name `mahol-prod`, region Mumbai (`ap-south-1`), a generated password that you keep. By hand, because its API keys are needed in step 4. Its ref is the 20 letters in the address.
3. **Switch sign-ups off at once:** in that project, Authentication, Sign In / Providers, "Allow new users to sign up" off, Save. A new project lets anyone with its public key create an account, until the apply in step 7. Terraform keeps it off.
4. **Workspace variables of `mahol-production`.** Providers: `supabase_access_token`, `vercel_api_token`, `vercel_team`, `betterstack_api_token`, `github_token`. The rest: `docs/runbooks/deploy.md`, "Settings for a release"; also `supabase_organization_id`. Every secret is a new value, never staging's. Leave `disable_signup` (true), `before_user_created_hook` (false), `phone_sign_in` (false) and the two `..._paused` (true) at their defaults.
5. **By hand in GitHub:** `gh secret set SUPABASE_ACCESS_TOKEN --env production`, `gh secret set VERCEL_TOKEN --env production`.
6. **Plan:** `cd infra/envs/production && terraform init && terraform plan`. The import is part of it (`supabase_project_ref`). Check that it says **1 to import and 0 to destroy**, doesn't replace anything, and that the output `auth_settings_review` shows Google and e-mail `true`, phone `false`, `disable_signup` `true`, and the Send Email hook at this project's `send-email`.
7. **Apply**, then plan again: it must show no changes. The first apply is the real test of the Auth keys, because only Supabase's API checks them.
8. **Bypass for the smoke tests:** Vercel, project `mahol`, Settings, Deployment Protection, Protection Bypass for Automation; then `gh secret set VERCEL_AUTOMATION_BYPASS_SECRET --env production`.

**Go live, still closed**

9. **First release, v0.1.0** (`docs/runbooks/deploy.md`, "Release to production (manual)"). It runs the migrations while sign-ups are off. It needs no backup, because there is nothing to back up. If it fails: `deploy.md`, "When the first release fails".
10. **Second lock on text messages:** `sms_sends_per_hour` to 0 (`deploy.md`, "After the first release").
11. **Open the door, in two applies:** `before_user_created_hook = true`, apply; then `disable_signup = false`, apply. In the other order anyone could create an account; Terraform and `release.yml` both refuse it. Sign-up stays invite-only in the database. Check it with a Google account and an address that aren't invited: both refused.
12. **First admin:** `docs/runbooks/first-admin.md`. This is the first real sign-in.

**Make it safe, before anybody else joins**

13. **Heartbeats, first half:** `docs/runbooks/oncall.md`, "Connect the heartbeats", steps 1 to 3 (the URLs).
14. **Backups:** `docs/runbooks/restore.md`, "Set up", all 8 steps. It includes protecting `main` and ends with a file that you decrypted yourself.
15. **Heartbeats, second half:** `oncall.md`, the same section, step 4 (`heartbeat_paused` and `backup_heartbeat_paused` to false, apply). All of them turn green within a day.
16. **Rollback rehearsal.** Results go into the log in `docs/runbooks/rollback.md`.
    1. From now on a release needs a green backup that started **less than 24 hours** ago: `gh workflow run backup.yml --ref main`, wait for green.
    2. Release `v0.1.1`.
    3. Back to v0.1.0: `gh workflow run release.yml --ref main -f mode=rollback -f tag=v0.1.0 -f confirm=v0.1.0`. Sign out and in again, with Google and with a code.
    4. Forward to v0.1.1. **Not a release** (a tag is released once), but two steps:
       - The functions: `gh workflow run release.yml --ref main -f mode=rollback -f tag=v0.1.1 -f confirm=v0.1.1`. Its step "Return production web..." may fail, because Vercel's Hobby plan only rolls back to the immediately previous deployment. That is expected; the steps before it must be green.
       - The web, always, also if that step was green: promote v0.1.1 as in `rollback.md`, "Forward again, or further back". Then `/api/health` shows v0.1.1's commit. Sign in again.
    5. If anything failed, fix it before going on.

**Invite**

17. **Real phones:** the check list of R6 in `docs/phases/phase-2.6.md`, on Android and iPhone.
18. **First invites:** admin console, Invites (`first-admin.md`, "From now on"). In small groups: the team, then about 10 people, then 50.

## GitHub

- Environments `staging` and `production` exist or are created on first use. Variables and secrets: `docs/runbooks/ci-cd.md`.
- Bootstrap secrets are set by hand, not by Terraform: `gh secret set SUPABASE_ACCESS_TOKEN --env staging`, `gh secret set VERCEL_TOKEN --env staging` (and `--env production`).
- Branch protection and required reviewers are free, because the repository is public. Not switched on yet: steps in `docs/runbooks/deploy.md`, "GitHub protection".
- Create the issue labels used by workflows: `gh label create deploy-failure --color B60205` and `gh label create P1 --color B60205` (the workflows fall back to no label if missing).

## Supabase

- Staging exists. Production (`mahol-prod`, free plan for now): "Production, step by step" above.
- Staging Auth is applied by CI on every staging deploy (`deploy-staging.yml`, `scripts/supabase/hosted-auth-config.mjs --env staging`): site URL, redirect URLs, phone provider, the 8 test OTP numbers from `supabase/config.jsonc`, the Before User Created and Send SMS hooks and the SMS rate limit. Nothing to do by hand. Details: `docs/runbooks/deploy.md`, "Auth hooks".
- Staging SMS provider: until Twilio exists, CI sets inert placeholder Twilio IDs, so only the test numbers can sign in on staging. When the Twilio account exists, configure it in the dashboard (below); CI then leaves the provider alone.
- Phone auth (staging once Twilio exists; production only with phone codes, `docs/runbooks/deploy.md`, "Phone codes in production"): Authentication, Providers, Phone. If `twilio_verify` is not passed to Terraform, enable Phone, choose Twilio Verify, paste the Account SID, Auth Token and Verify Service SID in the dashboard. Set Twilio Geo Permissions to Pakistan only.
- Production Auth is Terraform's. The Before User Created hook goes on after the first release, and sign-ups are allowed only after that (steps 9 and 11 above). The Send Email hook is on from the first apply and is never switched off alone. The Send SMS hook is set by `release.yml`, and only with phone codes. Never point it at the Postgres function. Never add test OTP numbers to production (Terraform allows `test_otp` only on a project named `*staging*`).
- Staging demo data: seeded once by CI (`docs/runbooks/deploy.md`, "Staging demo data"). Production is never seeded.
- API keys: the publishable, anon, service-role and secret keys come from Project Settings, API Keys. Copy them to the HCP workspace variables and the GitHub Environment through the prompts above.
- Captcha (Cloudflare Turnstile) on OTP request: Phase 2.
- Custom SMTP, log drains, PITR add-on: when the scaling trigger in docs/ops.md §11.2 is hit.

## Vercel

- Plan: Hobby for both projects; its terms allow only personal, non-commercial use, which Abdullah accepted for now (docs/phases/phase-2.6.md §5B.2). Create the token at vercel.com/account/tokens; it is a Terraform variable and `VERCEL_TOKEN`.
- Two projects, `mahol-staging` and `mahol`, neither connected to Git: only the deploy workflows deploy them.
- Deployment Protection: if Vercel Authentication protects deployments, create a Protection Bypass for Automation (Project, Settings, Deployment Protection) and store it as the environment secret `VERCEL_AUTOMATION_BYPASS_SECRET` of that environment, so smoke tests can reach it.
- Domains: after the domain exists, set the `domain` variable in each root (`staging.<DOMAIN>`, `<DOMAIN>`).

## Better Stack

- Create the token under Settings, API tokens; it is a Terraform variable.
- Alerts go by e-mail only, checks run every 3 minutes: the free plan's limits. Phone calls are one variable (`alert_by_phone`) and need a paid plan and a verified number.
- The heartbeats `Mahol production background jobs`, `... nightly backup` and `... deletion ledger` are created paused. Connect them and set `heartbeat_paused` and `backup_heartbeat_paused` to false: `docs/runbooks/oncall.md`, "Connect the heartbeats".
- Status page: create one by hand and attach both monitors (not managed yet).

## DNS and domain (not built: no domain yet)

When the domain is bought: add it to Cloudflare, create `dns/` per docs/ops.md §11.1 (zone records for `<DOMAIN>` and `staging.<DOMAIN>`), then set `domain` and `base_url` in both roots.

## Other services (docs/ops.md §16)

Twilio (Verify service), Sentry (projects, DSN, auth token for source maps), PostHog (project, flags), Expo/EAS (Phase 3). Each is connected through its own CLI login and secret prompt; none is managed by Terraform in the MVP.
