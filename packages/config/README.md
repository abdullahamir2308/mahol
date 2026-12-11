# @mahol/config

Shared tooling presets. Consume them; do not copy them.

| Import | What |
|---|---|
| `@mahol/config/eslint/base` | ESLint 9 flat config: recommended JS and TypeScript rules, project rules, Prettier-compatible |
| `@mahol/config/eslint/next` | the same plus Next.js and React rules (`apps/web`, `packages/ui`) |
| `@mahol/config/vitest` | `vitestPreset({ environment })` for `vitest.config.mts` |
| `@mahol/config/prettier` | the Prettier options (the root `.prettierrc` points at it) |
| `@mahol/config/tsconfig/{base,library,nextjs}.json` | strict TypeScript presets; the root `tsconfig.base.json` extends `base` |

`ci/` holds the guard scripts CI runs, each with unit tests next to it:

- `check-client-bundle.mjs <dir>`: fails when the Supabase service-role key (env var name, `service_role` JWT, `sb_secret_` key) appears in a client bundle.
- `lint-migrations.mjs <dir>`: `drop table` or `drop column` needs a `-- contract: <reason>` line; no `create index concurrently` (docs/ops.md §10.3).

Wiring a new package: `docs/runbooks/ci-cd.md`, "Adding a package to the pipeline".
