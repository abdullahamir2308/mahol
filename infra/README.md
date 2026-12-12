# Mahol infrastructure (Terraform)

docs/ops.md §11.1. Two root modules, one per environment, built from small modules.

```
infra/
  modules/
    supabase_project/   project in ap-south-1, Data API + Auth settings (phone/Twilio Verify, test OTP)
    vercel_project/     the ONE Vercel project, custom environment "staging", env vars per environment, domains
    monitoring/         Better Stack monitors (health, plan page, sign-in page); monitoring/sentry/ holds the Sentry alert rules
    github/             GitHub Environment, its variables and secrets, branch protection (flagged)
  envs/
    staging/            workspace mahol-staging: mahol-staging Supabase, creates the Vercel project, owns branch protection
    production/         workspace mahol-production: mahol-prod Supabase, attaches to the Vercel project, production variables
  sentry/               workspace mahol-sentry: Sentry alert rules for both environments, applied by hand (needs a real token, so it is not planned in CI; see docs/runbooks/oncall.md)
  MANUAL.md             what no provider can do, step by step
```

Not built yet: `dns` (Cloudflare) because there is no domain, and Sentry projects and PostHog as code (docs/ops.md §11.1 "Later"). Only the Sentry alert rules are code.

## Rules

- **Nothing here is applied by a coding session or by a workflow.** CI runs `fmt -check`, `validate` and `plan`. Abdullah applies from HCP Terraform or his own shell, staging first.
- **Every secret is a variable** marked sensitive in the HCP workspace. The repository holds only `ci.example.tfvars` (dummy values).
- State backend: HCP Terraform, workspaces `mahol-staging` and `mahol-production`. The `cloud {}` block in `versions.tf` is commented out until the organization exists.

## Order and shared resources

One Vercel project and one repository serve both environments, so ownership is split:

1. **Staging root first.** It creates the Vercel project and the `staging` custom environment, and manages the repository's branch protection when that flag is on.
2. Copy the staging output `vercel_project_id` into the production workspace variable `vercel_project_id`.
3. **Production root second.** It attaches to the project and adds the Production variables and domain.

## Existing resources must be imported first

Staging Supabase and the GitHub `staging` environment (with its variables and secrets) already exist, created by hand. Import them so the first plan is not "create":

```bash
cd infra/envs/staging
terraform init
terraform import module.supabase.supabase_project.this <staging project ref>   # SUPABASE_PROJECT_REF in the staging environment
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
| `manage_github_branch_protection` (staging) | `false` | branch protection on a private repo needs GitHub Pro (403) |
| `manage_github_environment_protection` (both) | `false` | required reviewers need GitHub Pro |
| `github_reviewer_user_ids` | `[]` | numeric ids of reviewers when the flag above is on |

Manual equivalents: `docs/runbooks/deploy.md`.

## Design notes

- Vercel Git builds of `main` are disabled with `ignore_command`; staging and production deploys come from `deploy-staging.yml` and `release.yml` (`vercel deploy --prebuilt`). PR branches still get preview deployments using the staging variables (§3.6).
- The Data API exposes only `public`. Meeting-point and moderation data live in schemas that are not exposed (W1.2).
- Auth setting keys follow the Supabase Management API and are validated by the API, not by Terraform. The first apply is their real test.
- Better Stack: keyword monitor on `/api/health` (`"status":"ok"`), plus a plan page monitor (only once `canary_plan_id` is set) and a sign-in page monitor, regions `eu` and `as`, confirmation 120 s. Production calls Abdullah (P1, §9.3) for health and the plan page, not for sign-in.
