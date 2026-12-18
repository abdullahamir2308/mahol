# Phase 1 report

Closed 2026-12-18 by the Orchestrator, with production deferred by Abdullah's decision (docs/DECISIONS.md, 2026-12-18).

## Outcome
The Phase 1 MVP is complete on staging: phone OTP sign-in, onboarding, Discover, plan pages, joining and requests, creating plans, My plans and profile, in English and Urdu, with audience and privacy rules enforced in the database. Staging (https://mahol-staging.vercel.app, Vercel in Mumbai + Supabase ap-south-1) deploys itself from every green `main` with migrations first, smoke tests and automatic rollback. The production stack and live monitoring are deferred until Abdullah sets up the paid accounts; everything that needs no account is done.

## Definition of Done
- ✅ All P1 rows of §1.4 work on staging end to end. Evidence: browser walkthrough 44/44 PASS (docs/qa/phase-1/walkthrough.md, #37, run on a local production build); on staging, test-number sign-in and audience filtering checked against the hosted API (male user sees 10 men_only + 20 family plans, no women_only); staging smoke green (deploy run https://github.com/abdullahamir2308/mahol/actions/runs/50297299962). Real SMS is not tested (no Twilio).
- ✅ CI on `main` green: lint, typecheck, unit, pgTAP, build, e2e. Last 8 CI runs on main all green, average about 7.5 min (5-14 min), under the 12 min target. Latest: https://github.com/abdullahamir2308/mahol/actions/runs/50296264974.
- ✅ RLS: every P1 table has allow and deny tests; audience and privacy rules proven by tests. 438+ pgTAP assertions (#3), extra deny tests (#36), e2e privacy specs (#29).
- ✅ Capacity concurrency test passes: real parallel-join tests in the db job (#3).
- ❌ Deferred: production stack via Terraform, one `release.yml` deploy, invite-only behind the PostHog flag `public_signup`. Needs the paid accounts (Twilio, production Supabase, Vercel Pro, domain) plus HCP Terraform. The code, Terraform and release workflow exist (#4, #39); none has run against production.
- ❌ Deferred: Sentry, PostHog and Better Stack receiving data from staging and production. Wired and a no-op without accounts (#14); needs the free Sentry, PostHog and Better Stack accounts.
- ✅ Lighthouse mobile performance ≥ 85 on Discover and the plan page on staging: Landing 96, Discover 94, plan page 98 (median of 3, slow 4G), https://github.com/abdullahamir2308/mahol/actions/runs/50291406680.
- ✅ Runbooks for deploy, rollback, restore and incident exist (docs/runbooks/); rollback rehearsed on staging on 2026-12-18 (live in 9 s, logged in docs/runbooks/rollback.md). The automatic rollback also ran for real once (run 49094931412).
- ✅ docs/STATE.md, docs/DECISIONS.md and this report written; tag `phase-1-complete` on `main` (marks "Phase 1 complete on staging, production deferred").
- ✅ Gate (§0.5).

## What was built
- Bootstrap and plan: #1, #2, #6, #7.
- W1.1 platform: CI, deploy-staging, release with a software gate, Terraform, runbooks (#4); CI fixes (#24, #25).
- W1.2 database: schema v1, RLS, RPCs, pgTAP, real concurrency tests (#3, reviewed).
- W1.3 design system, i18n en/ur with RTL, app shell, PWA (#9); visual direction v2, photo-led (#26, approved by Abdullah).
- Wave 2 contracts: packages/core, Supabase SSR clients (#12).
- W1.4 auth: phone OTP, onboarding, DB-enforced sign-up gate (#16, reviewed); phone countries as DB config (#30).
- W1.5 Discover, plan page, OG image, join and share (#17).
- W1.6 create plan, requests, My plans, profile (#22).
- W1.7 observability wiring: Sentry, PostHog, logging, Better Stack Terraform (#14).
- W1.8 hardening: security review and fixes (#28, #31, #36); staging on Vercel (#32); e2e and privacy specs (#29); bundle trims and budgets (#33, #40); Next churn fix (#34); Lighthouse (#35, #47); QA walkthrough and defects (#37, #40); hosted staging Auth and demo seed (#39, reviewed); staging smoke fix and Mumbai region (#42).

## Decisions made
All in docs/DECISIONS.md. This phase: bootstrap and tooling pins, TS 5.9, Supabase CLI via npm, free GitHub with a software release gate, staging on Supabase Free and Vercel Hobby as a separate project, logged-out plan access, Women's circles, config.jsonc, DB-enforced sign-up gate, accepted closed-beta auth and plan-cover risks, visual direction v2, phone countries as DB config, LTR phone field and first-load JS budgets (D-11, D-13). At the gate (2026-12-18): staging stays deployed only by GitHub Actions (not Git-connected in Vercel); nightly Lighthouse measures staging; Phase 1 closes with production deferred.

## Known issues and debt
- Med: production never deployed; first release will carry all of Phase 1 and Phase 2 at once. Plan one session for it when the accounts exist.
- Med: HTTP Send SMS hook (Edge Function) for hosted projects not built; until then Twilio Geo Permissions = Pakistan only is the guard. Needed before Twilio goes live.
- Low: no branch protection (free GitHub); release.yml uses a software gate.
- Low: signed-in routes over the 170 KB budget (`/plans` 175, `/profile` 188, `/create` 231 KB gz), ratcheted; target ≤ 200 KB by Phase 2.
- Low: OG images use a Latin font only (Urdu titles fall back to the category name).
- Low: 4 local-stack auth specs skip on staging smoke (could run with the staging URL and publishable key).
- Low: after a manual `vercel rollback`, new deploys don't go live until someone promotes one (docs/runbooks/rollback.md).
- Info: staging is demo-only; the public test numbers and code let anyone with the share link sign in as a test user (accepted, no real PII).
- Info: Supabase Free pauses staging after a week of no use; opening the app or a deploy wakes it.

## Needs from Abdullah
- Free, any time (helps Phase 2 testing): Sentry, PostHog, a Cloudflare account (Turnstile in Phase 2). Log in through each service's own CLI or dashboard; no secrets in chat.
- Before real users (paid): Twilio with Geo Permissions = Pakistan only, a domain, a production Supabase project (Pro, or pause `linkedos` to free a slot), Vercel Pro, plus Better Stack and HCP Terraform (free tiers).
- Local machine: check or move the repo-root `.env` and `.env.local` (they break the Supabase CLI); OK to drop the stash `orch-tool-generated-20261213` and stop the stale local Supabase stack `mahol-w14`.

## Cost and usage
- Billable: nothing. Supabase staging on Free (ap-south-1), Vercel `mahol-staging` on Hobby, GitHub Free with Actions minutes on a private repo (within the free quota so far).
- Created: Supabase project `mahol-staging`, Vercel project `mahol-staging`, GitHub environment `staging` with its variables and secrets.

## Proposed plan for next phase
Phase 2 (docs/phases/phase-2.md) on staging, production still deferred. Wave 1: W2.1 database (P2 tables, RLS, pgTAP, reliability, cron jobs; db-engineer on opus) and W2.2 notifications infrastructure (Web Push/VAPID Edge Function; platform-engineer), in parallel. Wave 2: chat (Realtime), safety and verification UI with Turnstile, ratings, crews and family share (2-3 web/ui agents). Wave 3: security review of the new RLS and storage, QA on staging, Lighthouse and bundle budgets for signed-in routes (≤ 200 KB). About 3-4 code agents per wave plus one reviewer. No paid services are needed; Turnstile needs the free Cloudflare account.
