# Mahol state
Updated: 2026-12-12 PKT by Orchestrator
Current phase: 1 — in progress (Wave 2: only W1.6 left)
Last tag: none   Staging: Supabase hhptefoldwnxcgdwmewy (ap-south-1), no web deploy yet   Prod: not yet
Repo: https://github.com/abdullahamir2308/mahol (private, free GitHub)
## Done (by workstream, PR links)
- Bootstrap + plan (#1), Supabase staging MCP + decisions (#2), Wave 1 notes (#6), Dependabot @types/node rule (#7).
- W1.1 platform: CI, deploy-staging, release (software gate), Terraform, runbooks (#4).
- W1.2 DB schema v1, RLS, RPCs, 438 pgTAP assertions, real-concurrency tests (#3, reviewed, 12 findings fixed).
- W1.3 design system, i18n en/ur + RTL, app shell, PWA (#9).
- Wave 2 contracts: packages/core skeleton, Supabase SSR clients (#12).
- W1.7 observability: Sentry, PostHog, logging, Better Stack Terraform; no-op without accounts (#14).
- W1.5 Discover, /p/[id], OG image, join + share (#17).
- W1.4 auth: phone OTP, proxy, landing/sign-in/onboarding, DB-enforced sign-up gate, complete_onboarding RPC (#16, reviewed, all findings fixed).
## In progress / parked (why)
- W1.6 create plan / requests / my plans / profile: fresh agent running (an earlier run was lost to a session end).
- Wave 3 (W1.8 QA + reviewer) starts after W1.6 merges.
## Decisions since last phase (link DECISIONS.md entries)
- See the 2026-12-11 and 2026-12-12 entries (bootstrap, TS 5.9, Supabase CLI via npm, free GitHub, staging on Free, logged-out plan access, Women's circles, tooling pins, config.jsonc, DB-enforced sign-up gate, accepted closed-beta auth risks).
## Known issues
- No branch protection (free GitHub); release.yml uses a software gate.
- The Supabase auth hook (before_user_created) and enable_signup are set in local config only. The hosted staging/prod projects need them enabled (Terraform or dashboard) before the first deploy.
- /p/[id] first-load JS ~199 KB gz vs the 150 KB budget (W1.5's measurement; W1.3 measured the shell at 140 KB). QA to re-measure.
- OG images use a Latin font only (Urdu titles fall back to the category name).
- Vercel workflow steps are UNVERIFIED until the Vercel project exists.
- Stale local worktrees/branches under .claude/worktrees need cleanup at the gate (a forced removal needs Abdullah's OK).
## Needs from Abdullah
- Open: Vercel Pro, Twilio (with Geo Permissions = Pakistan only), Sentry, PostHog, Better Stack, HCP Terraform, domain/Cloudflare, prod Supabase (Pro or a free slot).
- Done: Supabase login, SUPABASE_ACCESS_TOKEN (staging).
## Next step
- Merge W1.6, then Wave 3: QA (sonnet) + reviewer (sonnet), staging deploy once Vercel exists.
