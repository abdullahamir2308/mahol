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
