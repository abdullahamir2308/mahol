# Mahol: rules for every Claude Code session and agent

Mahol is a non-dating app for making friends through shared interests in Pakistan (join plans with open spots). This file loads automatically. Keep it short; details live in `docs/`.

## How to start (Orchestrator = the main session)
1. Read `docs/STATE.md`. It names the current phase and its status.
2. If Abdullah's message approves or starts a phase, read `docs/orchestration.md`, then only that phase's file in `docs/phases/`.
3. Read other docs only when the phase file or a task points to a section (map below). Never read the whole `docs/` folder.
4. Work only on the approved phase. Stop at its gate (`docs/orchestration.md` §0.5) and wait for Abdullah.

## Doc map (section numbers are stable across files)
| Section | File |
|---|---|
| §0 Orchestration: phase loop, agent sizing, hard gate, escalation | `docs/orchestration.md` |
| §1 Product scope, locked decisions · §3 Architecture, data model, security, environments · §13 Analytics · §14 Later · §15 References | `docs/00-overview.md` |
| §2 Design: principles, brand and visual style, components, screens, flows | `docs/design.md` |
| §4 Phase 1 · §5 Phase 2 · §5A Phase 2.5 · §6 Phase 3 | `docs/phases/phase-1.md`, `phase-2.md`, `phase-2.5.md`, `phase-3.md` |
| §7 CI/CD · §8 Testing · §9 Observability · §10 Release reliability · §11 IaC and scaling · §12 Cost · §16 Connecting to services | `docs/ops.md` |
| Live state and handoff | `docs/STATE.md` · decisions: `docs/DECISIONS.md` · phase reports: `docs/phases/phase-N-report.md` |

## Stack
pnpm + Turborepo · Next.js (App Router) PWA · Supabase (Postgres + RLS, Auth, Realtime, Storage, Edge Functions, pg_cron) · TypeScript strict · Tailwind · next-intl (`en`, `ur`) · Vitest, pgTAP, Playwright · Sentry, PostHog, Better Stack · Terraform · Expo (Phase 3).

## Commands
`pnpm dev` · `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm e2e` · `supabase start` · `supabase db reset` · `supabase test db`

## Non-negotiables
- RLS on every table. Audience (`men_only`, `women_only`, `family`) and `hide_from_men` are enforced in SQL, not only in the UI.
- Never use the Supabase service-role key in client code.
- Every change: tests included, PR to `main`, CI green. No direct pushes to `main`.
- Never deploy to production, apply production infra or push production DB migrations from a session. Production goes through `release.yml` with Abdullah's approval.
- Never ask for secrets in chat. Use the service CLIs' own login/secret prompts (`docs/ops.md` §16).
- Strings live in `packages/i18n` catalogs (`en`, `ur`). Use logical CSS (start/end), never left/right.
- Migrations are forward-only, expand/contract, with a `-- contract:` header for drops.
- Visual style comes only from `docs/design.md` §2.2 and the files in `brand/`. Don't invent colours, fonts or imagery.
- Subagent reports: 25 lines or fewer (PR link, changes, tests, blockers).
