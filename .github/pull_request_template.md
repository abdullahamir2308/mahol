## What and why

<!-- One or two sentences. Link the workstream or issue. Conventional title: feat:, fix:, chore:, db:, infra: -->

## Changes

-

## Tests

<!-- What was added or run. "Tests included" is non-negotiable (CLAUDE.md). -->

-

## Checklist

- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm build` pass locally and CI is green
- [ ] RLS is enabled on every new table; audience and `hide_from_men` rules are enforced in SQL, not only in the UI
- [ ] No service-role key in client code; no secrets in the diff
- [ ] Migrations are forward-only, backward compatible, and any drop has a `-- contract:` header (docs/ops.md §10.3)
- [ ] User-visible strings are in `packages/i18n` (`en`, `ur`); CSS uses logical properties (start/end)
- [ ] Any new user-visible feature is behind a PostHog flag, or I say why not
- [ ] Docs and runbooks updated (`docs/runbooks/`) if CI/CD, infra or operations changed
- [ ] New dependencies are listed below with a reason (docs/00-overview.md §3.2)

## New dependencies

<!-- none, or: package, version, why it is needed -->

## Screenshots (UI changes, mobile viewport and RTL)

## Rollback

<!-- How to undo this if it misbehaves in production (docs/ops.md §10.4). -->
