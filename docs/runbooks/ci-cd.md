# Runbook: CI/CD pipeline reference

Implements docs/ops.md §7. How the workflows fit together, how to test a workflow change, and what to configure. Deploy steps: `deploy.md`.

## Workflows

| File | Trigger | Purpose |
|---|---|---|
| `.github/workflows/ci.yml` | every PR, push to `main` | static, gitleaks, unit, db, build, e2e smoke, aggregate `CI passed` |
| `.github/workflows/deploy-staging.yml` | `ci.yml` succeeds on `main`; manual | migrations, Edge Functions, notification secrets and Vault, `send-email` secrets (opt-in), staging Auth config (test OTPs, hooks), first-run demo seed, Vercel staging deploy, smoke, revert and issue on failure |
| `.github/workflows/release.yml` | manual only (`workflow_dispatch`) | production release and rollback behind the software gate |
| `.github/workflows/backup.yml` | nightly 21:23 UTC; manual | encrypted database backup to R2; a green run means a file was stored, and `release.yml` relies on it (`restore.md`) |
| `.github/workflows/deletion-ledger.yml` | hourly; manual | ids of deleted accounts, encrypted, to the same bucket (`restore.md`) |
| `.github/workflows/infra.yml` | PRs and pushes touching `infra/`; manual | `terraform fmt -check`, `validate`, plan (dummy variables); real plan when HCP is configured |
| `.github/dependabot.yml` | weekly | npm, GitHub Actions, Terraform updates, grouped |

Shared pieces: `.github/actions/setup` (pnpm, Node from `.nvmrc`, cached, `pnpm install --frozen-lockfile`, Turborepo cache), `.github/scripts/supabase.sh` (one way to run the Supabase CLI), `.github/scripts/release-gate.sh` (release gate), `packages/config/ci/*.mjs` (bundle and migration guards), `scripts/supabase/hosted-auth-config.mjs` (hosted Auth settings through the Management API, staging only; `deploy.md`, "Auth hooks"), and the read-only checks of a release: `check-release-settings.mjs`, `check-production-project.mjs`, `check-production-auth.mjs`, `check-functions-ready.mjs` (`deploy.md`, "What stops a release early").

### ci.yml jobs

| Job | What | Fails when |
|---|---|---|
| `static` | Prettier check, ESLint (root and packages), `tsc --noEmit`, actionlint | any error or warning |
| `gitleaks` | secret scan of the full history (`.gitleaks.toml`) | a secret is found |
| `unit` | `pnpm test` (Vitest, all packages), then `node --test "scripts/**/*.test.mjs"` (root scripts) | a test fails |
| `db` | migration lint, then (via the root `db:*` scripts that delegate to `@mahol/db`) `db:start`, `db:reset`, `db:test` (pgTAP), `test:integration` (50-way `join_plan` concurrency, audience checks through the Data API), and a check that `gen:types` output is committed | any fail. Skips with a notice unless both `supabase/config.toml` and `packages/db` exist |
| `build` | `pnpm build`, then the service-role guard on `apps/web/.next/static`, uploads the build | build error or a service-role reference in a client bundle |
| `e2e` | Playwright smoke (Pixel 5 profile) against `next start` on the artifact from `build`: `/` and `/api/health` including the commit SHA | a spec fails |
| `ci-passed` | aggregate of the above | any job failed, was cancelled or skipped. Branch protection requires only this name |

Not yet built (tracked in the code as `TODO`): coverage gate for `packages/core` at 85 percent, route bundle budgets (§8.6), local Supabase inside e2e, dependency review and CodeQL (need GitHub Advanced Security on a private repo).

## Local commands (match CI)

```bash
pnpm install --frozen-lockfile
pnpm format:check && pnpm lint:root && pnpm lint && pnpm typecheck
pnpm test
pnpm build && pnpm ci:check-bundle
pnpm --filter @mahol/e2e exec playwright install chromium   # once
pnpm e2e                                                    # builds, starts next, runs the smoke specs
pnpm db:start && pnpm db:reset && pnpm db:test && pnpm test:integration   # Docker + packages/db; db:types regenerates types
pnpm ci:lint-migrations
```

`pnpm e2e` accepts `E2E_BASE_URL=<url>` to test a deployed site (no local server) and `E2E_EXPECT_COMMIT=<sha>` to assert the commit that `/api/health` reports.

## Testing a workflow change

Every workflow change is tested before merge:

1. **Lint it** with actionlint (also runs in CI as part of `static`):

   ```bash
   docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.12
   ```

   On Windows Git Bash prefix `MSYS_NO_PATHCONV=1`.
2. **Run the logic that is not YAML.** Gate and guard logic lives in scripts with unit tests: `packages/config/ci/*.test.mjs` runs `release-gate.sh`, `check-client-bundle.mjs` and `lint-migrations.mjs` (`pnpm test`). Root `scripts/` use plain `node:test` with a mocked `fetch`: `node --test "scripts/**/*.test.mjs"`. They run in `ci.yml` job `unit` (step "Root script tests") on every PR, without any secret.
3. **Run it for real on the PR.** `ci.yml` and `infra.yml` run on the pull request that changes them, so the PR's own checks are the dry run. For `deploy-staging.yml` use Run workflow on the branch (staging steps skip themselves when credentials are missing). `release.yml` can only be exercised by its gate: dispatching it with a wrong `confirm` must fail in job `gate`. Its other steps are run with bash against stubs in `scripts/supabase/send-email-hook.test.mjs` and `apps/web/tests/{notify,send-sms}/workflow.test.ts`.
4. **Optional, local:** [`act`](https://github.com/nektos/act) can run `ci.yml` jobs in Docker (`act -j unit`). It is not required and cannot run the `db`, Docker-in-Docker or Vercel steps faithfully.

Terraform: `cd infra/envs/<env> && terraform init -backend=false && terraform validate && terraform plan -var-file=ci.example.tfvars` (`infra/README.md`).

## Configuration reference

GitHub Environments `staging` and `production` (Settings, Environments). For production, `deploy.md`, "Settings for a release" is the full list, with where each value is entered. Variables are `vars.*`, secrets are `secrets.*`.

| Name | Kind | staging | production | Used by |
|---|---|---|---|---|
| `SUPABASE_PROJECT_REF` | var | yes | yes | migrations, functions |
| `SUPABASE_PLAN` | var | no | yes, `free` or `pro` | whether a release needs our own backup |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | var | yes | no (in Vercel only) | reference copies; no workflow may read a key from here, because GitHub prints variables in its public logs |
| `SUPABASE_ACCESS_TOKEN` | secret | yes | yes | `supabase link`, `db push`, `db query` (seed), Management API (staging Auth config), backups API |
| `SUPABASE_DB_PASSWORD` | secret | yes | yes | `db push` |
| `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SECRET_KEY` | secret | yes | only `SUPABASE_SECRET_KEY` | server side only, never the client: tests, and the web app's runtime (OTP limits, sign-in allowance, account deletion). Staging checks that the database accepts `SUPABASE_SECRET_KEY` before each web deploy; `SUPABASE_SERVICE_ROLE_KEY` is no longer used by a deploy |
| `VERCEL_TOKEN` | secret | **set by Abdullah** (`gh secret set VERCEL_TOKEN --env staging`) | yes | deploys |
| `VERCEL_PROJECT_ID`, `VERCEL_ORG_ID` | var | yes (project `mahol-staging`) | yes (project `mahol`) | deploys |
| `STAGING_URL`, `STAGING_DOMAIN` / `PRODUCTION_URL`, `PRODUCTION_DOMAIN` | var | yes | yes | environment link, health watch, rollback; `STAGING_URL` is also the staging Auth `site_url` |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | secret | yes | yes, while Vercel protects the deployments | smoke tests through Vercel Deployment Protection |
| `SENTRY_AUTH_TOKEN` (secret), `SENTRY_ORG`, `SENTRY_PROJECT` (vars) | | optional | optional | Sentry source map upload during `vercel build`; skipped with a notice when unset (`oncall.md`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `NOTIFY_SECRET` (secrets), `VAPID_SUBJECT` (var, defaults to `STAGING_URL`) | | optional | required | Web Push: function secrets and Vault `notify_url`/`notify_secret` set by `deploy-staging.yml` and `release.yml`; the public key is also built into the web app. All three secrets or none; staging skips them with a notice, production stops (`notifications.md`). `VAPID_SUBJECT` defaults to the site's URL |
| `PURGE_SECRET` (secret) | | optional | required | Verification-photo purge: function secret and Vault `purge_url`/`purge_secret` set by `deploy-staging.yml` and `release.yml`; skipped with a notice when unset, so queued photos wait in Storage until it is set (`purge-verifications.md`) |
| `RATE_LIMIT_PEPPER` | secret | optional | required | key of the limiter's hashes, passed to the web app at deploy time |
| `SEND_EMAIL_HOOK` (var), `SEND_EMAIL_HOOK_SECRET` (secret) | | optional; `on` needs the function and the secret | required, `on` | Auth's Send Email hook (`deploy.md`, "Send Email hook") |
| `EMAIL_PROVIDER`, `EMAIL_FROM` (vars), `RESEND_API_KEY` (secret), `BREVO_API_KEY` (secret, only with `EMAIL_PROVIDER=brevo`) | | optional, `disabled` when unset | required | who sends the codes, from which address |
| `STAGING_STAFF_OTP` | secret | recommended, 6 digits; without it staging's admin has the public test code (a warning) | never | the staff test number's code (`deploy.md`, "Staging demo data") |
| `GOOGLE_CLIENT_ID` | var | optional | no (Terraform sets it in Auth and Vercel) | Google sign-in on staging |
| `SEND_SMS_HOOK_SECRET` | secret | yes; without it the hook steps are skipped with a notice | only when `SEND_SMS_HOOK` is `on` | signs Auth's calls to the `send-sms` function; copied to the function and to Auth (`deploy.md`, "Send SMS hook") |
| `SMS_HOOK_PROBE_PHONE` | secret | no | recommended when `SEND_SMS_HOOK` is `on`; without it Auth's hourly SMS limit stays 30 | the number of a production account of our own, for the direct call that proves the hook (`deploy.md`, "Hourly message limit") |
| `SMS_PROVIDER` | var | optional, `disabled` when unset | only when `SEND_SMS_HOOK` is `on`; must be a real adapter | message provider of the `send-sms` function |
| `SEND_SMS_HOOK` | var | optional; `off` switches the hook off | optional; exactly `on` makes a release switch the hook on, after the web is promoted | Auth's Send SMS hook in `deploy-staging.yml` and `release.yml` |
| `TF_API_TOKEN` (secret), `TF_CLOUD_ENABLED` (repo var `true`) | repo | | | real `terraform plan` in `infra.yml` |

Set values with the `gh` CLI prompt, never by pasting into chat or a file: `gh secret set SUPABASE_ACCESS_TOKEN --env staging` (it asks for the value), `gh variable set STAGING_URL --env staging`.

Behaviour when something is missing: staging steps skip with a notice; production fails; the real Terraform plan skips with a notice.

## Pins and why

| Pin | Reason |
|---|---|
| pnpm 11.4 (`packageManager`), Node 24 (`.nvmrc`) | repo decision |
| TypeScript 5.9 | `docs/DECISIONS.md`: typescript-eslint and Next support TS 7 not confirmed |
| ESLint 9 (not 10) | `eslint-config-next` 16 pulls `eslint-plugin-react`, `jsx-a11y` and `import`, which do not support ESLint 10 yet. Dependabot ignores the major bump. Revisit when those plugins list ESLint 10 |
| Playwright 1.65 | pnpm 11 holds back versions newer than a day (`minimumReleaseAge`); bump freely once old enough |
| Actions pinned to major tags | checkout v7, setup-node v7, pnpm/action-setup v6, cache v6, upload-artifact v7, download-artifact v8, setup-terraform v4. Dependabot keeps them current |
| actionlint 1.7.12, gitleaks 8.30.1 (Docker images) | no third-party Action to trust, same tool locally and in CI |
| Terraform 1.17.3; providers `~>` minor, locked in `.terraform.lock.hcl` | reproducible plans |

## Adding a package to the pipeline

Give it `lint`, `typecheck` and `test` scripts and Turborepo picks it up (a package without a script is skipped):

```json
"scripts": { "lint": "eslint . --max-warnings 0", "typecheck": "tsc --noEmit", "test": "vitest run" },
"devDependencies": { "@mahol/config": "workspace:*" }
```

- `eslint.config.mjs`: `export { default } from "@mahol/config/eslint/base";` (React packages: `.../eslint/next`).
- `tsconfig.json`: `{ "extends": "../../tsconfig.base.json" }` (or `@mahol/config/tsconfig/library.json`).
- `vitest.config.mts`: `defineConfig(vitestPreset({ environment: "node" }))` from `@mahol/config/vitest`. The preset sets `passWithNoTests`.
- Generated files named `*.generated.*` or `database.types.ts` are ignored by ESLint and Prettier.

## Staging on Vercel Hobby
Staging is a separate Vercel project, `mahol-staging` (region bom1, Node 24, preview deployments off), created 12 Dec 2026. Hobby has no custom environments, so the project's **production** target is staging: `deploy-staging.yml` runs `vercel deploy --prebuilt --prod` against it, and `https://mahol-staging.vercel.app` is the staging URL. The real production app is a different project (`mahol`, also on Hobby for now) with its own `VERCEL_PROJECT_ID` in the `production` GitHub Environment, so a staging deploy can never touch it. Vercel Authentication protects every staging URL (only the account owner can open them); CI's smoke tests pass with `VERCEL_AUTOMATION_BYPASS_SECRET`. The project has no Git connection: only CI deploys it. Env vars (production target): the staging Supabase URL and keys, `NEXT_PUBLIC_APP_ENV=staging`, `NEXT_PUBLIC_SITE_URL`, `LOG_HASH_SALT`.

**Function region.** The project setting alone did not take effect on the first prebuilt deploy (functions ran in iad1), so the region is in code: `apps/web/vercel.json` (the project Root Directory, read by both `vercel build` and `vercel deploy --prebuilt`) sets `regions: ["bom1"]`, which the CLI sends when it creates the deployment, and `functions["app/**/*"].regions`, which `vercel build` writes into each page and route `.vc-config.json` (38 of 45 in a local build; Next's 404, global-error and Proxy functions rely on the top-level value). After a deploy, the second segment of `x-vercel-id` on `/api/health` must read `::bom1::`. Hobby allows one region.

**Smoke against a deployed URL.** `auth.spec.ts` skips its four local-stack tests (sign-up, under-18, API sign-in helper, Urdu OTP errors) when `E2E_BASE_URL` is not localhost (`REMOTE_TARGET`, `e2e/fixtures/supabase.ts`); the three UI-only auth tests still run on staging. Local and CI runs are unchanged.
