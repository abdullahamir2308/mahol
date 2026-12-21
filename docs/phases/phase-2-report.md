# Phase 2 report

Closed 2026-12-22 by the Orchestrator. Built and tested on staging; production still deferred (DECISIONS 2026-12-18). QA evidence: docs/qa/phase-2/README.md.

## Outcome
Phase 2 (trust, chat and retention) is complete on staging. Staging (https://mahol-staging.vercel.app, Vercel in Mumbai + Supabase ap-south-1) has all of it: group chat, notifications and Web Push, confirm/attendance/reliability, ratings, follows, crews, report/block and moderation, host verification, women's privacy settings, family share, Urdu/RTL, the admin console and ambassador tools, plus data rights and security headers. The two DoD items that need accounts Abdullah hasn't opened (Better Stack alerts, the production release) are deferred; everything else has evidence.

## Definition of Done
- ✅ All P2 rows of §1.4 work on staging; every §2.5 flow has a passing e2e test. Flow map: docs/qa/phase-2/flows.md (five whole-journey specs added in #77, plus the feature specs). CI on the QA PR: 141 passed, 2 flaky (retried green), 0 failed (run https://github.com/abdullahamir2308/mahol/actions/runs/50909620263). Staging deploy of 0cf07cb green, smoke 8 passed incl. sign-in and security headers (run https://github.com/abdullahamir2308/mahol/actions/runs/50911146719); the gate commit's deploy is recorded in STATE.
- ✅ Security. pgTAP for every new policy: 29 files, 1,492 assertions, all 28 public tables have RLS with allow/deny tests, Realtime publishes `messages` only. Per-PR reviews on #52, #51, #55, #57 (all findings fixed) and a phase-wide review: no Critical; the one High (direct Supabase OTP bypass) is accepted by Abdullah as a gate on public sign-up, not on the phase (DECISIONS 2026-12-21); its Mediums were fixed in #66 and #73. Share tokens: 256-bit, SHA-256 at rest, expire (plan end + 12 h, at most 7 days), revocable, scrubbed from logs, `no-store`. Verification files private (owner-only storage reads since #73; moderators see signed 300 s URLs after an audited view) and purged on schedule (pgTAP 190 time-shifted +2 days, 200 purge function).
- ✅ Notifications: 48 of 48 delivered (100%) on staging over two runs to real Chrome (FCM) and Edge (WNS), enqueue-to-sent p95 ≤ 2.2 s; quiet hours: a real deferral at 02:55 PKT (`deliver_after` 08:00) plus unit and pipeline tests (docs/qa/phase-2/notify-delivery.md).
- ✅ Moderation: report → hide/suspend → audit row → reporter notified (`p2.flows.spec.ts` flow 6); SLA dashboard in /admin (open count, oldest open age, % within 24 h; `admin.spec.ts`). Gap D-2 below.
- ✅ Urdu complete for all user-facing strings (a unit test fails on any missing `ur` key); RTL verified by screenshots: docs/qa/phase-2/rtl/ (32 screens × en/ur; 100 automated captures, 0 findings). Wording is a machine draft awaiting co-founder review (1,381 strings, `ur.review.json`).
- ❌ Deferred: §9.3 alerts configured and test-fired. Needs a Better Stack account and the Supabase log drain. The failure-rate query and the runbook exist (docs/runbooks/notifications.md) and were run on staging.
- ❌ Deferred: production updated through `release.yml`. Needs the paid production accounts (DECISIONS 2026-12-18). `public_signup` behaviour (flag off = invite-only, existing users still sign in) is tested in `auth.signup-closed.spec.ts`; per-city control needs PostHog.
- ✅ Docs, this report, tag `phase-2-complete` on `main`. Gate (§0.5).

## What was built
- Plan and docs: #50, #53, #59, #65 and this gate PR.
- W2.1 schema v2: 12 P2 tables, RLS, reliability, crews, family links, notification triggers + pg_net dispatch, rate limiter, verification bucket, 6 pg_cron jobs (#52, reviewed, 9 findings fixed). Follow-ups: account deletion trigger fix, test flake, `list_my_blocks`, `hide_from_men` women-only check (#63).
- W2.2 notifications: `notify` Edge Function with Web Push (RFC 8291/8292 on Web Crypto, no new dependency), retries and dead letters, quiet hours, en/ur templates; `purge-verifications` function; staging deploy wiring (#51, reviewed, 8 findings fixed).
- W2.3 plan chat: realtime, offline resend queue, report/hide (#54).
- W2.4 day-of and after: notifications list and settings, confirm/can't make it, attendance, ratings, follows, crews and "create next plan", reliability bands (#56).
- W2.5 safety: safety settings, report/block, host verification, family share, Turnstile + per-phone/IP OTP limits (#55, reviewed, 10 fixes); staging smoke bypass (#62).
- W2.6 admin and ambassador tools: reports queue with SLA, verification queue, users/plans search, cities/categories, roles, rate-limit editor, plans on behalf of hosts, CSV bulk create, weekend checklist (#57, reviewed, 11 fixes); integration-test timeout fix (#58).
- W2.7 localisation and polish: Urdu review sidecar, RTL and Urdu typography fixes, dead-key and logical-CSS guards, all signed-in routes under 200 KB (#72).
- W2.8 hardening and QA: phase-wide security review; DB fixes (storage view grants, banned senders, crews vs hide_from_men, notify dedupe, ratings vs blocks, `delete_my_account`/`export_my_data`) (#66); web fixes (security headers, report-only CSP, server-side verification signing, delete account / download my data, sign-out push cleanup, Supabase auth limits, required site URL) (#73, #76); QA flows, staging delivery test, k6 smoke, report (#77).

## Decisions made
All in docs/DECISIONS.md (2026-12-19 to 2026-12-22): reliability formula and bands; rate limits (Postgres limiter, no Upstash); family link tokens hashed; push endpoint allowlist; purge via an Edge Function so the DB never holds the service-role key; OTP through the server with Turnstile then per-IP/per-phone limits, strict on every deployed environment; staging-only smoke bypass; family share shows the venue and attendees' first names (accepted risk); admin data surfaces (staff see last-4 phones, moderators see real names, ambassadors create on behalf of hosts with `hide_from_men` respected); repository made public (Actions minutes); direct OTP bypass gates public sign-up; static report-only CSP without a nonce.

## Known issues and debt
- High, release gate (DECISIONS 2026-12-21): direct `/auth/v1/otp` skips Turnstile and the app limits; no country check on hosted phone changes. Before `public_signup` or Twilio: HTTP Send SMS hook or Supabase captcha, Twilio Geo Permissions = Pakistan only.
- Medium, release gate: a banned user can delete their account and sign up again (no hashed-phone ban list), and deleting anonymises messages under an open report. Proposed: hashed-phone ban list; keep reported messages until the report closes (within the 30-day window of §3.5).
- Medium: D-2, moderation "warn" and "hide content" don't notify the person acted on, and members of a hidden plan are told "The host cancelled" (docs/qa/phase-2/README.md).
- Medium: production never deployed; the first release carries Phase 1 + Phase 2. Ship the #73 web build with or before its storage-policy migration (moderators can't view ID documents in between).
- Medium: §9.3 alerts not wired (Better Stack).
- Low: CSP is report-only (`'unsafe-inline'` scripts); enforce after clean staging reports. D-6: two flaky e2e specs (chat realtime visibility within 15 s, a day-of cleanup race). k6 numbers come from a US runner (p95 plan page ~0.6 s, landing ~0.7 s, 0 errors); a Pakistan run is pending. Blocked-list avatars need an avatar bucket. OG images still Latin-only. OTP limiter fails open on a DB error (documented).
- Info: Urdu wording is a machine draft (1,381 strings) for co-founder review.

## Needs from Abdullah
- Free: a Better Stack account (alerts DoD item); co-founder review of the Urdu strings (`pnpm --filter @mahol/i18n review:export`); a decision on D-2 (should a warned person and the host of a hidden plan be told, and in what words).
- Optional: a k6 run from Pakistan; after 08:00 PKT, confirm the three quiet-hours rows in docs/qa/phase-2/notify-delivery.md were delivered.
- Before real users (paid, deferred): Twilio (Pakistan only), a domain, a production Supabase project, Vercel Pro, plus HCP Terraform; then the release-gate items above.

## Cost and usage
- Billable: nothing. Supabase staging on Free (two Edge Functions added), Vercel Hobby, Cloudflare Turnstile free, GitHub Free. The repository went public on 2026-12-20 after the private Actions minutes ran out; public Actions minutes are free.
- Created: GitHub `staging` secrets NOTIFY_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, PURGE_SECRET, RATE_LIMIT_PEPPER, SMOKE_BYPASS_SECRET, TURNSTILE_SECRET_KEY (+ variable NEXT_PUBLIC_TURNSTILE_SITE_KEY); Vercel `mahol-staging` env TURNSTILE_SECRET_KEY and NEXT_PUBLIC_TURNSTILE_SITE_KEY; Supabase Vault entries on staging (set by the deploy workflow).
- Agent usage: the 5-hour limit stopped agents several times; from 2026-12-21 at most two code agents ran at once, with full e2e only in CI.

## Proposed plan for next phase
Phase 3 (docs/phases/phase-3.md), Android app and launch hardening. Before it, or as its first wave, close the release-gate items (Send SMS hook or captcha, ban list and evidence retention, D-2, CSP enforcement) and set up production once the accounts exist. Wave 1: W3.1 Expo app (mobile-engineer) and W3.2 mobile CI/CD and store readiness (platform-engineer), with W3.3 performance and resilience after them, keeping at most two code agents at a time per Abdullah's usage rule. Wave 2: W3.4 load, backup and launch readiness (platform + qa) and W3.5 final review (reviewer). Needs Expo/EAS and a Google Play Console account.
