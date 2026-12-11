# Phase 1 plan

Started 2026-12-11 by Orchestrator. Spec: `docs/phases/phase-1.md` §4. Process: `docs/orchestration.md` §0.

## Bootstrap (done by Orchestrator, first commit)
Docs + minimal scaffold (root `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `.gitignore`, `.gitattributes`, bare Next.js 16 `apps/web`). Private repo `abdullahamir2308/mahol` created with `gh`. See DECISIONS 2026-12-11.

## Task graph

| Wave | WS | Agent (model) | Owns | Depends on |
|---|---|---|---|---|
| 1 | W1.1 Platform & repo | platform-engineer (sonnet) | root configs, `.github/`, `infra/`, `packages/config/`, `docs/runbooks/`, `e2e/` (config + smoke only), `apps/web`: `app/api/health`, lint/test configs, package.json scripts | bootstrap |
| 1 | W1.2 DB schema v1 & security | db-engineer (opus) | `supabase/`, `packages/db/` | bootstrap |
| 1 | W1.3 Design system & shell | ui-engineer (sonnet) | `packages/ui/` (incl. Tailwind preset), `packages/i18n/`, `apps/web/app/layout.tsx`, `app/page.tsx`, `app/(shell)/`, `apps/web/i18n/`, `apps/web/public/`, `apps/web/next.config.ts`, Ladle config | bootstrap |
| 2 | W1.4 Auth & onboarding | web-engineer (opus) | `(auth)`, `onboarding`, `lib/auth*`, middleware, `packages/core/` (schemas, created here) | W1.1–W1.3 merged |
| 2 | W1.5 Discover & plan page | web-engineer (sonnet) | `(app)/discover`, `p/[id]`, `api/og` | W1.1–W1.3 merged |
| 2 | W1.6 Create plan, requests, my plans, profile | web-engineer (sonnet) | `(app)/create`, `(app)/plans`, `(app)/profile`, `packages/core/plans*` | W1.1–W1.3 merged |
| 2 | W1.7 Observability | platform-engineer (sonnet) | `apps/web/instrumentation*`, `lib/analytics*`, `infra/modules/monitoring`, `docs/runbooks/oncall.md` | W1.1 merged; needs Sentry/PostHog/Better Stack access |
| 3 | W1.8 QA & hardening | qa-engineer + reviewer | `e2e/`, small fix PRs | Wave 2 merged; staging live |

## Sizing note (§0.4)
- **Wave 1: 3 agents** (W1.1 platform, W1.2 db, W1.3 design-system). Their paths don't overlap: root/`.github`/`infra`/`packages/config` vs `supabase`/`packages/db` vs `packages/ui`/`packages/i18n`/web shell. The only shared file is `pnpm-lock.yaml` (plus `apps/web/package.json` for W1.1 and W1.3). The Orchestrator merges in the order W1.1 → W1.2 → W1.3, then rebases and regenerates the lockfile. The Tailwind preset lives in `packages/ui` (not `packages/config`) so W1.1 and W1.3 don't overlap. The Supabase CLI is a devDependency of `packages/db` (run with `--workdir` at the repo root); W1.1's root `db:*` scripts delegate to it.
- **Wave 2: 4 agents** (W1.4–W1.7, the cap). `packages/core` starts in W1.4 (schemas); W1.6 adds `plans*` files only. W1.7 is held if Sentry/PostHog/Better Stack access isn't ready, and W1.4 then runs with Twilio test OTPs only.
- **Wave 3: 1 qa-engineer + 1 reviewer** (read-only).

## Status
- Wave 1: W1.1 merged (#4). W1.2 PR #3 green, awaiting review. W1.3 still running.
- Wave 2: W1.7 observability started early (needs only W1.1; no-ops until Sentry/PostHog/Better Stack exist). W1.4–W1.6 start after W1.2 + W1.3 merge, as fresh agents (Abdullah asked for fresh ones).
