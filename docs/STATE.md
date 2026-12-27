# Mahol state
Updated: 2026-12-27 PKT by Orchestrator (Phase 2.6 built and tested on staging)
Current phase: 2.6 (production setup, invite-only first release), **built and tested on staging, not complete**: the first release and the phone tests need Abdullah (docs/phases/phase-2.6-report.md). Phase 2.5 is complete. Not covered by any approval yet: accounts, production infrastructure, migrations and releases, anything paid
Last tag: phase-2.5-complete   Staging: web https://mahol-staging.vercel.app (Vercel Hobby, bom1, Vercel Authentication on) + Supabase hhptefoldwnxcgdwmewy (ap-south-1), deployed by deploy-staging.yml on every green main   Prod: not yet
Repo: https://github.com/abdullahamir2308/mahol (public since 2026-12-20, free GitHub; DECISIONS 2026-12-20)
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
## Wave 3 (W1.8), done
- Security review of the whole system; fixes merged: CI/OG/release hardening (#28), phone countries as DB config + Send SMS hook (#30), banned-host hiding + get_public_profiles + name/publish rules (#31, verified by a second review), extra deny tests (#36).
- Staging on Vercel Hobby: project `mahol-staging`, env vars, bypass secret, workflow (#32).
- QA: e2e hardening + privacy specs, 70/70 (#29); bundle trims + per-route ratchet (#33); no AGENTS.md/next-env churn (#34); Lighthouse script + nightly workflow (#35); browser walkthrough 44/44 PASS + defects log (#37, docs/qa/phase-1/).
- Lighthouse mobile (median, CI runner): landing 96, Discover 86, plan page 97 (DoD ≥ 85 locally; staging not yet measured).
## Session 2026-12-13 (afternoon), done
- QA follow-ups D-10..D-13: bidi names, LTR phone field, local OTP limits, hard JS budgets (#40).
- Hosted staging Auth applied by CI: test OTP numbers, before_user_created hook, SMS cap, inert Twilio placeholders, staging-only allow-list; demo seed on first run (#39, reviewed, 9 findings fixed). Verified: test number signs in, male user sees 10 men_only + 20 family plans and no women_only; real numbers get sms_send_failed.
- VERCEL_TOKEN set; first staging web deploys. Smoke fix (local-stack auth specs skip on a deployed URL) + functions pinned to bom1 (#42). Run 49096320385: deploy + smoke green (5 passed); x-vercel-id shows bom1. Auto-rollback was exercised for real once (run 49094931412 reverted after a smoke failure). Issues #41, #43 closed.
## Session 2026-12-18, done
- Lighthouse on staging (DoD): Landing 96, Discover 94, plan page 98 (median of 3, mobile, slow 4G, commit c25d875), run https://github.com/abdullahamir2308/mahol/actions/runs/50291406680. On-demand job `lighthouse.yml -f target=staging` (#47). Discover LCP on staging 2.0 s (D-7 met there).
- Rollback rehearsed on staging: `vercel rollback` c25d875 to b043058 live in 9 s, `vercel promote` back (run by Abdullah; the session's permission rules refuse it). Logged in docs/runbooks/rollback.md.
- bundle-budget.md now states the D-13 budgets.
## Phase 1 gate (2026-12-18)
- Report: docs/phases/phase-1-report.md. Nightly Lighthouse now measures staging. Stale worktrees and merged branches cleaned up.
## In progress / parked (why)
- Small follow-ups: shared local stacks need `supabase stop && supabase start` for the new rate limits (also D-1); the 4 skipped auth specs could run on staging if the smoke step gets the staging URL + publishable key.
- HTTP Send SMS hook (Edge Function) for hosted projects: not built; until then Twilio Geo Permissions (Pakistan only) is the guard.
## Decisions since last phase (link DECISIONS.md entries)
- See the 2026-12-11 and 2026-12-12 entries (bootstrap, TS 5.9, Supabase CLI via npm, free GitHub, staging on Free, logged-out plan access, Women's circles, tooling pins, config.jsonc, DB-enforced sign-up gate, accepted closed-beta auth risks, accepted plan-cover risks, visual direction v2 approved).
## Known issues
- No branch protection (free GitHub); release.yml uses a software gate.
- Production Auth (hook, Twilio) is manual (docs/runbooks/deploy.md, infra/MANUAL.md); hook defaults off in infra/envs/production until the first release ran migrations.
- Staging is demo-only: public test numbers + code 123456 let anyone with the share link sign in as a test user (accepted, no real PII on staging). Public sign-up UI is off (no PostHog flag), so only seeded test users can sign in.
- First-load JS after #33: / 144, /sign-in 157, /p 157, /discover 160, /plans 175, /profile 188, /create 231 KB gz (budgets decided, see D-13). Discover LCP ~3.0 s vs 2.5 s goal (D-7).
- OG images use a Latin font only (Urdu titles fall back to the category name).
- Local cleanup done 2026-12-19: stale `mahol-w14` stack removed; root `.env.local` (unused by code, broke the Supabase CLI) moved to `D:\projects\mahol-local-backup\`; stash dropped. Apps read `apps/web/.env.local`. Dependabot #45 (minor/patch) and #46 (Vite 8; Vitest JSX now via Oxc) merged.
## Needs from Abdullah
- Free, any time: Sentry, PostHog, Cloudflare account (Turnstile in Phase 2).
- Before real users (paid, deferred): Twilio (Geo Permissions = Pakistan only), domain, prod Supabase (Pro or a free slot), Vercel Pro; plus Better Stack and HCP Terraform (free tiers).
- Done: Supabase login, SUPABASE_ACCESS_TOKEN (staging), VERCEL_TOKEN (staging).
- Decided: keep mahol-staging NOT Git-connected in Vercel; deploys go only through deploy-staging.yml (migrations first, smoke, auto-rollback).
## Phase 2
- 2026-12-19: started. Service check done (plan file). Upstash replaced by a Postgres limiter. Waiting on: Better Stack (alerts DoD). Turnstile done.
- Wave 1 merged: W2.1 schema v2 (#52, 08f9a59; reviewed, 9 findings fixed; 1184 pgTAP), W2.2 Web Push + purge-verifications Edge Functions (#51, 1ebd1a9; reviewed, 8 findings fixed; insert-to-push test in CI). Staging deploy 50530372971 green: both functions answer, Vault/function secrets set, VAPID public key in the web build.
- Staging secrets set 2026-12-19/20: NOTIFY_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, PURGE_SECRET (GitHub `staging`); Turnstile keys in Vercel `mahol-staging` + GitHub `staging`.
- Wave 2 merged 2026-12-20: W2.3 chat (#54), W2.4 day-of/after/notifications/crews (#56), W2.5 safety/verification/family share/Turnstile+OTP limits (#55, reviewed), W2.6 admin + ambassador (#57, reviewed), integration timeout fix (#58). Usage limit paused agents twice; Abdullah: pause at ~80% on his word, auto-resume on reset, only near-done work when asked.
- GitHub Actions stopped (private minutes) on 2026-12-20; repo made public (DECISIONS).
- Open before the Phase 2 gate: W2.1b (account deletion broken: auth.admin.deleteUser → "permission denied for function is_api_role"; 145_notifications time-of-day flake; list_my_blocks; hide_from_men DB trigger), release gate on direct /auth/v1/otp before public_signup, Better Stack alerts, Wave 3.
## Phase 2 gate (2026-12-22)
- All workstreams merged: #51, #52, #54-#58, #62, #63, #66, #72, #73, #76, #77 (see docs/phases/phase-2-report.md). Deferred DoD items: §9.3 alerts (Better Stack), production release.
- Release gate before public sign-up / Twilio: Send SMS hook or Supabase captcha (direct OTP bypass), hashed-phone ban list, keep reported messages until closed, D-2 moderation notices, enforce CSP.
- Working rules from Abdullah: pause agents at ~80% of the 5-hour limit on his word, auto-resume on reset; at most 2 code agents at once; full e2e only in CI.
## Phase 2.5
- 2026-12-26: started after Abdullah's approval with the defaults (DECISIONS 2026-12-25). G1 to G5 run as in the phase file; at most 2 code agents.
- Merged: G1 #80 #81, G2 #82, G3 #83 #85 #89, message limit #86 #91, G4 #87, G5 #92 #93 #94. All live on staging. Closes the Phase 2 release gate list above (direct OTP bypass, ban list, reported messages, D-2, CSP).
- Abdullah replaced the staging SUPABASE_SECRET_KEY on 2026-12-26. Run 51942414568: the key is accepted and used, 26 smoke tests pass, no errors in the web logs. The fallback to the legacy key is still in deploy-staging.yml (Phase 2.6, R1 drops it).
- Waiting on Abdullah, not blocking the build: contact address for appeals and privacy, reviewed legal text, a message provider account.
## Phase 2.6
- 2026-12-26 to 27: R1 (#97, #101), R2 (#98, #99), R8 (#100), R4 (#102), R7 (#103, #104), whole-phase review (#112, #113), follow-ups (#115 to #119, #121, #122). All live on staging.
- 2026-12-27: Abdullah tried Google, a real e-mail code and the admin side on staging: "All done and ok." The records show one account for Google and e-mail with the same address.
- Staging's Turnstile secret had been stored as the public site key. Rotated on 2026-12-27; site key in Vercel `mahol-staging` and GitHub `staging` corrected.
- Staging admin sign-in has a code of its own (`STAGING_STAFF_OTP`), known to Abdullah only.
## Next step
1. Abdullah answers the decisions in docs/phases/phase-2.6-report.md. Then the first release, step by step: infra/MANUAL.md, "Production, step by step". Create the production database only when the release can follow within days. No accounts, Terraform apply or production release without Abdullah.
2. After the first release and the phone tests: tag `phase-2.6-complete`, gate.
3. Phase 3 only when Abdullah types "Start Phase 3".
