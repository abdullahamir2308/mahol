# Mahol state
Updated: 2026-12-12 PKT by Orchestrator
Current phase: 1 — in progress (Wave 3: QA and hardening)
Last tag: none   Staging: Supabase hhptefoldwnxcgdwmewy (ap-south-1), all migrations applied by CI; no web deploy yet (no Vercel project)   Prod: not yet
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
- W1.6 create plan, requests, My plans, profile (#22).
- CI fixes: staging `db push --remote` (#24), gitleaks fixture allowlist (#25). The first successful staging deploy applied all migrations.
- Visual direction v2, photo-led UI: references in docs/design-refs, §2.7, curated covers, plan-covers storage, all screens redesigned (#26, security-reviewed, approved by Abdullah).
## In progress / parked (why)
- Wave 3 (W1.8): QA against the local stack (full e2e, browser walkthrough, Lighthouse, bundle budgets), phase-end security review, allowed phone country codes as a DB setting. Staging-only checks wait for a Vercel project.
## Decisions since last phase (link DECISIONS.md entries)
- See the 2026-12-11 and 2026-12-12 entries (bootstrap, TS 5.9, Supabase CLI via npm, free GitHub, staging on Free, logged-out plan access, Women's circles, tooling pins, config.jsonc, DB-enforced sign-up gate, accepted closed-beta auth risks, accepted plan-cover risks, visual direction v2 approved).
## Known issues
- No branch protection (free GitHub); release.yml uses a software gate.
- The Supabase auth hook (before_user_created) and enable_signup are set in local config only. The hosted staging/prod projects need them enabled (Terraform or dashboard) before the first deploy.
- Initial JS over the 150 KB gz budget on most routes (PR #26 table: /p 166, /discover 168, /create 239, /sign-in 267). W1.8 trims.
- OG images use a Latin font only (Urdu titles fall back to the category name).
- Vercel workflow steps are UNVERIFIED until the Vercel project exists.
- Stale local worktrees/branches under .claude/worktrees need cleanup at the gate (a forced removal needs Abdullah's OK).
## Needs from Abdullah
- Open: Vercel Pro, Twilio (with Geo Permissions = Pakistan only), Sentry, PostHog, Better Stack, HCP Terraform, domain/Cloudflare, prod Supabase (Pro or a free slot).
- Done: Supabase login, SUPABASE_ACCESS_TOKEN (staging).
## Next step
- Wave 3 running. Then the staging deploy once Vercel exists, production setup once the accounts exist, and the gate.
