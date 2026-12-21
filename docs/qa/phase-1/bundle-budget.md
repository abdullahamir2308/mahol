# Initial JavaScript per route (W1.8)

Measured on a production build (`next build && next start`) with `apps/web/scripts/measure-bundle.mjs`: every script
the route's HTML loads, gzip level 6, KiB (1 KiB = 1024 bytes). Brotli (what Vercel serves) is about 6% smaller.
Budget (decided 2026-12-13, D-13; same in docs/design.md §2.7.4 and docs/ops.md §8.6), gzip: `/` at most 150 KB; `/sign-in`,
`/discover` and `/p/[id]` at most 170 KB as hard budgets; signed-in routes stay on the ratchet (cannot grow), target 200 KB by Phase 2 (reached in W2.7, see `docs/qa/phase-2/rtl/index.md`).

| Route | Before (gz) | After (gz) | After (brotli) | Limit enforced in CI (ratchet) |
|---|---|---|---|---|
| `/` landing (logged out) | 144.3 | 144.3 | 135.9 | 150 |
| `/sign-in` | 266.8 | 156.8 | 148.0 | 162 |
| `/p/[id]` plan page | 165.5 | 156.6 | 147.8 | 162 |
| `/discover` | 168.1 | 159.7 | 150.8 | 166 |
| `/plans` | 183.0 | 174.5 | 165.2 | 181 |
| `/profile` | 198.3 | 187.5 | 177.2 | 194 |
| `/create` | 239.3 | 231.0 | 219.0 | 238 |

## What changed

1. `/sign-in` -105 to -111 KB: the Supabase browser client (auth, realtime, storage, postgrest, about 55 KB gz) is loaded
   on demand (warmed 1.2 s after the page is interactive, so the first tap does not wait), and the form no longer imports
   zod (about 27 KB gz): `@mahol/core` has zod-free helpers (`isValidNationalNumber`, `nationalToE164`, `isOtpCode`, ...; country-driven, in `schemas/plain.ts`) built from the same
   patterns as the zod schemas, and `sideEffects: false` lets the bundler drop what a page does not use.
2. All routes with a `NextIntlClientProvider` -8 to -9 KB: next-intl `experimental.messages.precompile` compiles ICU messages
   at build time, so the ICU parser (`@formatjs/icu-messageformat-parser`, about 10 KB gz) is no longer shipped.
   Experimental flag; full e2e (en and ur) passes with it.

## What is left (Discover and the plan page are inside 170 KB; ideas to go lower)

Of Discover's 159.7 KB, React DOM (about 71) and the Next app router and shared runtime (about 47) are fixed: a bare Next 16
page is about 118 KB. App code is the remaining 40 KB: UI components and lucide icons (about 12), use-intl (about 4), shell and
page code (about 5). Sentry and PostHog are already lazy (not in the initial set). Ideas, biggest first:

- zod is still in `/create` (~27 KB), `/profile` and `/onboarding`: the forms validate with the same schema as the server
  action. Moving that validation to the submit step (a dynamic import) is about -27 KB on those routes but makes submit
  asynchronous and needs the focus/error handling re-tested.
- Replace the client `useTranslations` calls in `packages/ui` (category rail, select, error state, toast) with labels passed
  from the server, so Discover and the plan page need no `NextIntlClientProvider` at all (about -8 KB more).
- Icons: the shell and cards import about 20 lucide icons (about 7 KB); inline SVG sprites would be smaller.

The e2e spec `e2e/specs/bundle-budget.spec.ts` fails a PR that makes any route larger than its limit. Lower the limits as the
list above lands; raise them only with a note here.

## Reproduce

```
pnpm --filter @mahol/web build
pnpm --filter @mahol/web exec next start --port 3132
cd apps/web
node scripts/measure-bundle.mjs --url http://localhost:3132 --route /,/sign-in
MEASURE_COOKIE="<Cookie header of a signed-in user>" node scripts/measure-bundle.mjs --url http://localhost:3132 --route /discover
pnpm --filter @mahol/web exec next analyze --output --snapshot s1     # per-package breakdown
pnpm --filter @mahol/web exec next analyze export --snapshot s1 > graph.jsonl
```
Never measure `next dev` (it ships devtools and unminified React, more than 1 MB per route).
On Git Bash, set `MSYS_NO_PATHCONV=1` or the `/route` arguments are rewritten into Windows paths.
