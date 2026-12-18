# Lighthouse, mobile (W1.8)

Lighthouse 13.8 through `@lhci/cli` 0.17 (a devDependency of `e2e`), mobile emulation with Lighthouse's simulated slow 4G
(RTT 150 ms, 1.6 Mbps down, 4x CPU slowdown), performance category, 3 runs per page, median. Run against a production build
(`next build && next start`) on the local Supabase stack, on a developer laptop that was busy with other work.
Target (Phase 1 Definition of Done): performance >= 85 on Discover and the plan page. The DoD wants it on staging;
there is no staging web deploy yet, so this is the local result. Re-run on staging once Vercel exists (`LH_BASE_URL`).

| Page | Performance (3 runs) | FCP | LCP | TBT | CLS | Speed Index |
|---|---|---|---|---|---|---|
| Landing `/` | **97** (74, 97, 97) | 0.8 s | 2.0 s | 169 ms | 0.000 | 1.0 s |
| Discover `/discover` (signed in) | **89** (87, 89, 94) | 0.9 s | 3.0 s | 249 ms | 0.000 | 1.9 s |
| Plan page `/p/[id]` (logged out) | **99** (99, 99, 98) | 0.7 s | 2.0 s | 108 ms | 0.000 | 1.1 s |

Reading it: all three clear 85. Discover is the weakest and the noisiest (87 to 94): its LCP is the first card photo
(3.0 s simulated, above the 2.5 s goal in design.md §2.7.4 even though the score is fine) and its TBT is the largest.
The single 74 on Landing is one run disturbed by other processes on the laptop; the median ignores it. Expect
a shared CI runner to be noisier than this, which is why the workflow reports and does not block merges.
These numbers were taken on the build from PR #33 (trimmed bundles); `/p/[id]` and Discover were about 9 KB gz larger before it.

## Run it

```
pnpm db:start                                         # local Supabase with seed data
pnpm --filter @mahol/web build                        # NEXT_PUBLIC_SUPABASE_* must point at it
pnpm --filter @mahol/web exec next start --port 3100  # a production build, never `next dev`
LH_BASE_URL=http://localhost:3100 pnpm --filter @mahol/e2e run lighthouse
```

`e2e/scripts/lighthouse.mjs` signs in seeded user 1 for Discover (a Cookie header via `settings.extraHeaders`), picks a
published family plan for the plan page, runs `lhci collect` per page, prints the table above and writes it to
`e2e/.lighthouseci/summary.md` next to the raw reports (git-ignored). It exits 1 when a median is below `LH_MIN_PERF` (85).
Other env: `LH_RUNS` (3), `LH_PLAN_ID`, `CHROME_PATH` (default: Playwright's Chromium).
Against staging: `LH_BASE_URL=https://mahol-staging.vercel.app` plus `NEXT_PUBLIC_SUPABASE_URL` and `_PUBLISHABLE_KEY` of
staging for the sign-in cookie (hosted staging has the same test OTP numbers, applied by deploy-staging.yml), and
`VERCEL_AUTOMATION_BYPASS_SECRET`, sent as `x-vercel-protection-bypass` because Vercel Authentication is on. In CI:
`gh workflow run lighthouse.yml --ref main -f target=staging` (job `lighthouse-staging`, environment `staging`).

## CI

`.github/workflows/lighthouse.yml`: nightly (03:00 Pakistan time), on demand, and on a PR that changes the Lighthouse files.
Same stack as the e2e job. It is NOT in `ci-passed`: a 2-core runner is too noisy to gate merges on a median of 3 (the
spread here was 87 to 94 on Discover). Promote it to a required check, or tighten `LH_MIN_PERF`, once a few weeks of nightly
history show the spread is small.
