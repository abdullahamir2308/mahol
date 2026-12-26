# Manual infrastructure steps

docs/ops.md §11.1: anything Terraform cannot (or should not) manage, with exact steps. Never paste a secret into chat or a commit; use each CLI's own prompt (docs/ops.md §16).

## HCP Terraform (state)

1. Sign in at app.terraform.io, create an organization, then two CLI-driven workspaces: `mahol-staging`, `mahol-production`.
2. In each workspace add the sensitive variables listed in `envs/<env>/variables.tf` (Variables, Add variable, Sensitive on). Provider credentials: Supabase access token, Vercel API token, Better Stack token, GitHub token.
3. In `envs/<env>/versions.tf` replace `<hcp-organization>` and uncomment the `cloud {}` block. Run `terraform login` (it opens its own prompt) and `terraform init`.
4. For `infra.yml` real plans: `gh secret set TF_API_TOKEN` (a team token) and `gh variable set TF_CLOUD_ENABLED --body true`.

## GitHub (free plan today)

- Environments `staging` and `production` exist or are created on first use. Variables and secrets: `docs/runbooks/ci-cd.md`.
- Bootstrap secrets are set by hand, not by Terraform: `gh secret set SUPABASE_ACCESS_TOKEN --env staging`, `gh secret set VERCEL_TOKEN --env staging` (and `--env production`).
- Branch protection and required reviewers need GitHub Pro: steps in `docs/runbooks/deploy.md`.
- Create the issue labels used by workflows: `gh label create deploy-failure --color B60205` and `gh label create P1 --color B60205` (the workflows fall back to no label if missing).

## Supabase

- Staging exists. Production (`mahol-prod`, Pro plan, daily backups): create it in the dashboard or let Terraform create it.
- Staging Auth is applied by CI on every staging deploy (`deploy-staging.yml`, `scripts/supabase/hosted-auth-config.mjs --env staging`): site URL, redirect URLs, phone provider, the 8 test OTP numbers from `supabase/config.jsonc`, the Before User Created and Send SMS hooks and the SMS rate limit. Nothing to do by hand. Details: `docs/runbooks/deploy.md`, "Auth hooks".
- Staging SMS provider: until Twilio exists, CI sets inert placeholder Twilio IDs, so only the test numbers can sign in on staging. When the Twilio account exists, configure it in the dashboard (below); CI then leaves the provider alone.
- Phone auth (production, and staging once Twilio exists): Authentication, Providers, Phone. If `twilio_verify` is not passed to Terraform, enable Phone, choose Twilio Verify, paste the Account SID, Auth Token and Verify Service SID in the dashboard. Set Twilio Geo Permissions to Pakistan only.
- Production Auth hooks, in this order: (1) create the project and apply Terraform with `before_user_created_hook = false` and `disable_signup = true` (the production defaults): the hook function does not exist yet, and without it nothing else would stop a direct sign-up; (2) run the first release (`release.yml`), which applies the migrations that create `private.hook_before_user_created`; (3) set the workspace variable `before_user_created_hook = true` and apply, or in the dashboard: Authentication, Hooks, Before User Created, Postgres function `private.hook_before_user_created`, and only after that set `disable_signup = false` (dashboard: Authentication, Sign In / Providers, Allow new users to sign up; set the workspace variable too, or the next apply closes sign-ups again); `release.yml` refuses every release while sign-ups are allowed without this hook, or while phone confirmations are off; (4) check that sign-up with a non-Pakistani number is refused. The Send SMS hook is set by `release.yml`, not by hand or Terraform, and only when asked: releases skip it until the GitHub environment `production` has the variable `SEND_SMS_HOOK` set to exactly `on`. Before that, add the secret `SEND_SMS_HOOK_SECRET` and the variable `SMS_PROVIDER` (a real adapter), and keep Auth's own SMS provider configured: it delivers the codes whenever the hook is off, for example after a rollback (`docs/runbooks/deploy.md`, "Send SMS hook"). Never point it at the Postgres function. Never add test OTP numbers to production (Terraform allows `test_otp` only on a project named `*staging*`).
- Staging demo data: seeded once by CI (`docs/runbooks/deploy.md`, "Staging demo data"). Production is never seeded.
- API keys: the publishable, anon, service-role and secret keys come from Project Settings, API Keys. Copy them to the HCP workspace variables and the GitHub Environment through the prompts above.
- Captcha (Cloudflare Turnstile) on OTP request: Phase 2.
- Custom SMTP, log drains, PITR add-on: when the scaling trigger in docs/ops.md §11.2 is hit.

## Vercel

- Plan: Pro (custom environments and commercial use). Create the token at vercel.com/account/tokens; it is a Terraform variable and `VERCEL_TOKEN`.
- `vercel_project` links the GitHub repository: install the Vercel GitHub app on the repository first (Settings, Git).
- Deployment Protection: if Vercel Authentication protects deployments, create a Protection Bypass for Automation (Project, Settings, Deployment Protection) and store it as the environment secret `VERCEL_AUTOMATION_BYPASS_SECRET` so smoke tests can reach staging.
- Domains: after the domain exists, set the `domain` variable in each root (`staging.<DOMAIN>`, `<DOMAIN>`).

## Better Stack

- Create the token under Settings, API tokens; it is a Terraform variable.
- Create the on-call policy and add Abdullah's phone and email: Terraform sets email and push on every monitor and a phone call on production, but the call needs a verified number in the account.
- Status page: create one by hand and attach both monitors (not managed yet).

## DNS and domain (not built: no domain yet)

When the domain is bought: add it to Cloudflare, create `dns/` per docs/ops.md §11.1 (zone records for `<DOMAIN>` and `staging.<DOMAIN>`), then set `domain` and `base_url` in both roots.

## Other services (docs/ops.md §16)

Twilio (Verify service), Sentry (projects, DSN, auth token for source maps), PostHog (project, flags), Expo/EAS (Phase 3). Each is connected through its own CLI login and secret prompt; none is managed by Terraform in the MVP.
