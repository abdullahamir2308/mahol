# Mahol Phase 3

Read with `docs/orchestration.md`. Other docs only where a workstream names a §.

## How to read this file

Each phase lists **workstreams** (W1…Wn). A workstream is the unit the Orchestrator hands to one subagent. Each has: the agent type (`.claude/agents/`), the paths it owns, the § it must read, the task prompt to send (copy it, fill `<…>`), and its acceptance criteria. The Orchestrator may merge or split workstreams using §0.4, but must keep every acceptance criterion.

Every task prompt is sent with this standard footer (`docs/orchestration.md` §0.7):

> Work only inside the paths you own. Branch `p<N>/<workstream>`; open one PR to `main` using the PR template; CI must be green. Write tests for everything you add. Don't add dependencies outside §3.2 without saying why in the PR. Return ≤ 25 lines: PR link, what changed, tests added, anything blocked or skipped, follow-ups.

## 6. Phase 3 — Android app and launch hardening

**Goal:** an Android app on Google Play closed testing (start the 14-day clock), and a production stack hardened for the three-city launch: performance on low-end phones, load-tested for a busy weekend, backups proven, dashboards live, runbooks rehearsed, launch flags ready.

**Expected agents:** Wave 1 = 3, Wave 2 = 2–3.

### Wave 1

**W3.1 Expo app** · agent `mobile-engineer` · owns `apps/mobile/`, `packages/ui/native/`
> Create an Expo (Expo Router) Android-first app that reuses `packages/core`, `packages/db` and `packages/ui/tokens`. Screens: sign-in/onboarding, Discover, plan page, join, My plans, chat, notifications, profile, safety settings, create plan. Deep links/App Links for `/p/[id]` and `/share/[token]` (web fallback). Expo push notifications registered into `push_subscriptions` (kind `expo`) and delivered by the W2.2 pipeline. Sentry + PostHog in the app. EAS Build profiles (`development`, `preview`, `production`) and EAS Update channels matching environments. App size target ≤ 30 MB; cold start < 3s on a low-end Android emulator profile.

**W3.2 Mobile CI/CD and store readiness** · agent `platform-engineer` · owns `.github/workflows/mobile.yml`, `apps/mobile/eas.json`, `docs/runbooks/mobile-release.md`
> Pipeline: PR → typecheck/lint/tests for mobile; merge to `main` → EAS Update to `preview` channel; tag `mobile-v*` → EAS Build production AAB → submit to Play internal/closed testing track. Store listing assets checklist (screenshots per screen, short/long description en/ur, privacy policy URL, data safety form answers, content rating). Runbook for OTA rollback (republish previous update) and binary rollback (halt staged rollout).

**W3.3 Performance and resilience** · agent `web-engineer` + `db-engineer` as needed
> Performance: Lighthouse mobile ≥ 90 on Discover/plan page; ISR/caching for public plan pages with on-demand revalidation on change; image pipeline (resize, WebP/AVIF); query plans checked with `EXPLAIN ANALYZE` on seeded 100k plans / 200k members; add missing indexes. Resilience: graceful degradation if Realtime drops (polling fallback), retries with backoff on network errors, offline banner.

### Wave 2

**W3.4 Load, backup and launch readiness** · agent `platform-engineer` + `qa-engineer`
> k6 scenarios (§8.5) against staging sized like prod: launch weekend profile. Fix bottlenecks. Backup/restore drill: restore prod-like backup into a scratch project, time it, document RTO/RPO in `docs/runbooks/restore.md`. Game day: simulate Sentry error spike, DB CPU alert, failed deploy → rollback, and verify alerts reach Abdullah. Launch flags in PostHog: `public_signup` per city, `category_<slug>` toggles, `mixed_plans` (off), `ramadan_mode` (evening defaults). Product dashboards (§13): funnel, second-plan rate, show-up rate, live plans per city × category per weekend.

**W3.5 Final review** · agent `reviewer`
> Read-only end-to-end review: security, privacy, accessibility, store policy (UGC apps need report/block/filter), legal pages present, every acceptance criterion in §4–6 has evidence. Output a launch-blockers list.

### Phase 3 Definition of Done

- [ ] Android app on Play closed testing with ≥ 12 testers invited (ambassadors), 14-day clock started; date recorded in STATE.md.
- [ ] Mobile pipeline: OTA update and binary build both work from CI.
- [ ] k6 launch-weekend profile passes SLOs (§9.1) on staging; no DB CPU > 70% sustained.
- [ ] Restore drill done with measured RTO/RPO.
- [ ] Game day done; every alert reached Abdullah.
- [ ] Dashboards live; launch flags ready; reviewer reports no launch blockers.
- [ ] Docs, phase report, tag `phase-3-complete` = **MVP complete**. **Gate (§0.5).**
