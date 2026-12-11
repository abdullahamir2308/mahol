# Mahol decisions

Format:

## YYYY-MM-DD — <title>
Context: … Decision: … Consequences: … Owner: … Revisit: <date or trigger>

## 2026-12-11 — Bootstrap scaffold committed directly by the Orchestrator
Context: The repo was empty and Wave 1 runs three agents in parallel worktrees that all need a pnpm workspace and an `apps/web` to exist. Decision: The Orchestrator committed the initial docs plus a minimal scaffold (root `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `.gitignore`, a bare Next.js `apps/web`) as the repo's first commit, before branch protection exists. Every later change goes through PRs. Consequences: W1.1 owns and extends these files from here. Owner: Orchestrator. Revisit: never (one-off).

## 2026-12-11 — Pin TypeScript 5.9 (not 7.x)
Context: npm `latest` is TypeScript 7 (native port), and ESLint/Next tooling support for it is not yet confirmed. Decision: Pin `typescript@5.9.3` across the workspace. Consequences: No TS 7 speedups for now. Owner: Orchestrator. Revisit: when typescript-eslint and Next.js officially support TS 7.

## 2026-12-11 — Supabase CLI via npm devDependency
Context: The `supabase` CLI isn't installed globally on the dev machine. Decision: Use the `supabase` npm package as a workspace devDependency (`pnpm supabase …`), the same version in CI and locally. Consequences: The CLAUDE.md commands run as `pnpm supabase …`. Owner: Orchestrator. Revisit: —

## 2026-12-11 — Stay on free GitHub for now
Context: Branch protection and environment required reviewers on a private repo need GitHub Pro. Decision (Abdullah): stay on free GitHub for now. Consequences: "no direct pushes to main" is enforced by process and `.claude/settings.json` deny rules, not by GitHub. `release.yml` uses a software gate instead (manual dispatch, tag confirmation input, actor allowlist) and keeps `environment: production` so a real approval applies once Pro is enabled. The Terraform branch-protection resources sit behind a flag, default off. Owner: Abdullah. Revisit: before the first public production launch.

## 2026-12-11 — Supabase staging on the Free plan, in the existing org
Context: Abdullah's Supabase org ("abdullahamir2308's Org") already has one unrelated project (`linkedos`); the Free plan allows two active projects. Decision: create `mahol-staging` (ref `hhptefoldwnxcgdwmewy`, ap-south-1) on Free. The Supabase MCP in `.mcp.json` is scoped to this staging ref. Consequences: a production project needs Pro or a freed slot, so it is a Needs-from-Abdullah item. Owner: Orchestrator. Revisit: before the production deploy.
