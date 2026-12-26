# Mahol infrastructure (Terraform)

docs/ops.md §11.1. Two root modules, one per environment, built from small modules.

```
infra/
  modules/
    supabase_project/   project in ap-south-1, Data API + Auth settings (Google, e-mail, phone, hooks)
    vercel_project/     one Vercel project per environment, no Git connection, env vars, domain
    monitoring/         Better Stack monitors (health, landing, plan page, sign-in page) and a heartbeat; monitoring/sentry/ holds the Sentry alert rules
    github/             GitHub Environment, its variables and secrets, branch protection (flagged)
  envs/
    staging/            workspace mahol-staging: describes staging as it is (planned, not applied), owns branch protection
    production/         workspace mahol-production: takes over mahol-prod, creates the Vercel project `mahol`, everything of production
  sentry/               workspace mahol-sentry: Sentry alert rules for both environments, applied by hand (needs a real token, so it is not planned in CI; see docs/runbooks/oncall.md)
  MANUAL.md             what no provider can do, step by step
```

Not built yet: `dns` (Cloudflare) because there is no domain, and Sentry projects and PostHog as code (docs/ops.md §11.1 "Later"). Only the Sentry alert rules are code.

## Rules

- **Nothing here is applied by a coding session or by a workflow.** CI runs `fmt -check`, `validate` and `plan`. Abdullah applies production from HCP Terraform or their own shell (`MANUAL.md`, "Production, step by step"). Staging is not applied.
- **Every secret is a variable** marked sensitive in the HCP workspace. The repository holds only `ci.example.tfvars` (dummy values).
- State backend: HCP Terraform, workspaces `mahol-staging` and `mahol-production`. The `cloud {}` block in `versions.tf` is commented out until the organization exists.

## The two roots don't depend on each other

Each has its own Supabase and Vercel project. The only shared thing is the repository's branch protection, which the staging root owns.

**Production** takes over the Supabase project made by hand, through an `import` block that reads `supabase_project_ref`. So the API keys exist before the first plan, and a missing ref is an error, not a second project. The import works only while the project isn't in the state: another project (after a restore) needs `terraform state rm` first (`docs/runbooks/restore.md`, step 7). Everything else is new. `prevent_destroy` protects the Supabase and Vercel projects.

**Staging** was made by hand and by CI, and this root only describes it. Applied without imports it would create a second one of everything. If it is ever applied, import first:

```bash
cd infra/envs/staging
terraform init
terraform import module.supabase.supabase_project.this <staging project ref>   # SUPABASE_PROJECT_REF in the staging environment
terraform import module.vercel.vercel_project.this <team id>/<project id of mahol-staging>
terraform import module.github.github_repository_environment.this mahol:staging
terraform import 'module.github.github_actions_environment_variable.this["SUPABASE_PROJECT_REF"]' mahol:staging:SUPABASE_PROJECT_REF
terraform import 'module.github.github_actions_environment_secret.this["SUPABASE_DB_PASSWORD"]' mahol:staging:SUPABASE_DB_PASSWORD
# repeat for each variable and secret the plan wants to create and that already exists
terraform plan
```

Read the plan before any apply. `supabase_project.database_password` is ignored after creation (`lifecycle.ignore_changes`), so importing does not rotate it.

## Local validation

```bash
cd infra/envs/staging            # or production
terraform init -backend=false
terraform fmt -check -recursive ../..
terraform validate
terraform plan -lock=false -refresh=false -var-file=ci.example.tfvars
```

On Windows without Terraform on `PATH`: `"$LOCALAPPDATA/Microsoft/WinGet/Links/terraform.exe"`.

**Why the plan works with dummy values:** Terraform only needs real credentials to read or change remote objects. A plan of brand-new resources needs neither, and `-refresh=false` skips reads. Two providers check at configuration time and are handled in `ci.example.tfvars`: Vercel validates that the token is 24 hex characters, and the GitHub provider looks the owner up on api.github.com (anonymous locally, the job token in CI). The Vercel `team` is left unset because the provider would read it at plan time. A plan against real state (with `TF_API_TOKEN`) runs in `infra.yml` when `TF_CLOUD_ENABLED=true`.

## Flags that are off on purpose

| Variable (root) | Default | Why |
|---|---|---|
| `manage_github_branch_protection` (staging) | `false` | free since the repository is public; Abdullah switches it on |
| `manage_github_environment_protection` (both) | `false` | the same |
| `send_sms_hook`, `phone_sign_in` (production) | `false` | no codes by phone in production |
| `alert_by_phone` (production) | `false` | needs a paid Better Stack plan |
| `heartbeat_paused`, `backup_heartbeat_paused` (production) | `true` | until the heartbeat URLs are connected (`docs/runbooks/oncall.md`) |
| `github_reviewer_user_ids` | `[]` | numeric ids of reviewers when the flag above is on |

Manual equivalents: `docs/runbooks/deploy.md`.

## Design notes

- The Vercel projects have no Git connection; `deploy-staging.yml` and `release.yml` deploy with `vercel deploy --prebuilt` to each project's Production target. Preview deployments are off.
- The plan hides the whole `auth` value, because it contains secrets. The output `auth_settings_review` shows it without them.
- The Data API exposes only `public`. Meeting-point and moderation data live in schemas that are not exposed (W1.2).
- Auth setting keys follow the Supabase Management API and are validated by the API, not by Terraform. The first apply is their real test.
- Better Stack: keyword monitor on `/api/health` (`"status":"ok"`), the landing page (it reads the database, so it notices a paused project), the sign-in page, and a plan page once `canary_plan_id` is set. Regions `eu` and `as`, every 180 s, confirmation 120 s, e-mail; and three heartbeats (background jobs, nightly backup, deletion ledger). Production also gets the GitHub environment `backup`, limited to `main`.
