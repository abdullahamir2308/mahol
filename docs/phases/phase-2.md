# Mahol Phase 2

Read with `docs/orchestration.md`. Other docs only where a workstream names a §.

## How to read this file

Each phase lists **workstreams** (W1…Wn). A workstream is the unit the Orchestrator hands to one subagent. Each has: the agent type (`.claude/agents/`), the paths it owns, the § it must read, the task prompt to send (copy it, fill `<…>`), and its acceptance criteria. The Orchestrator may merge or split workstreams using §0.4, but must keep every acceptance criterion.

Every task prompt is sent with this standard footer (`docs/orchestration.md` §0.7):

> Work only inside the paths you own. Branch `p<N>/<workstream>`; open one PR to `main` using the PR template; CI must be green. Write tests for everything you add. Don't add dependencies outside §3.2 without saying why in the PR. Return ≤ 25 lines: PR link, what changed, tests added, anything blocked or skipped, follow-ups.

## 5. Phase 2 — Trust, chat and retention

**Goal:** everything that makes people safe and makes them come back: group chat, notifications and reminders, attendance and reliability, ratings, follows, crews, reporting and moderation, host verification, women's privacy settings, family share, Urdu/RTL polish, ambassador tools and abuse limits. At the end, Mahol is **launch-ready on the web**.

**Expected agents:** Wave 1 = 2 (schema + notification infra), Wave 2 = 4, Wave 3 = 2.

### Wave 1

**W2.1 Schema v2** · agent `db-engineer` (opus) · owns `supabase/`, `packages/db/`
> Add P2 tables from §3.4 (`messages`, `notifications`, `push_subscriptions`, `ratings`, `follows`, `crews`, `crew_members`, `reports`, `blocks`, `host_verifications`, `family_share_links`, `audit_log`) with RLS and pgTAP tests. Add functions `mark_attendance`, `recalc_reliability` (formula: start 100; −15 no-show, −5 late cancel < 2h, +2 attended, clamp 0–100, documented in `docs/DECISIONS.md`), `create_family_link`, `resolve_family_link`, `create_crew_from_plan`. Enforce: multi-day plans require `is_verified_host`; blocks hide content both ways; chat readable/writable only by approved members while plan is not older than 14 days after end. Private storage buckets for verifications with policies. pg_cron jobs: reminders (24h, 2h), confirm request (2h), auto-complete plans 6h after end, expire family links, purge verification files 30 days after decision. Use expand/contract migrations (§10.3).

**W2.2 Notifications infrastructure** · agent `platform-engineer` · owns `supabase/functions/notify*`, `apps/web/lib/push*`, service worker push handlers
> Build a notification pipeline: DB insert into `notifications` → Edge Function delivers Web Push (VAPID) to subscriptions, with retries and dead-letter logging; in-app notification list API. Templates localised (en/ur). Respect user notification settings and quiet hours (23:00–08:00 Asia/Karachi except plan-day reminders). Metrics: sent/failed counters to logs; alert on failure rate > 5% (§9.3).

### Wave 2

**W2.3 Plan chat** · agent `web-engineer` · owns `apps/web/app/(app)/p/[id]/chat`, chat components
> Realtime members-only chat (Supabase Realtime on `messages` with RLS), optimistic send, pagination, system messages (joined, left, reminder), report message, hide for moderators, rate limit 10 msgs/min/user, simple keyword filter (configurable list) that flags messages for review. Works on flaky 3G (reconnect, resend queue).

**W2.4 Day-of and after the plan** · agent `web-engineer` · owns `apps/web/app/(app)/plans/[id]/after`, `apps/web/app/(app)/crews`, notifications UI
> Build S11 notifications, the "Confirm you're coming / Can't make it" action, host attendance marking (S12), ratings, follow people met, "Play again with this group?" creating a Crew (S13) and "Create next plan for this crew" (pre-fills the plan form and invites crew members first). Show reliability on profiles (bands: New, Reliable, Very reliable; never a raw number to others).

**W2.5 Safety, privacy and verification** · agent `web-engineer` (opus) · owns `apps/web/app/(app)/settings/safety`, `apps/web/app/(app)/verify`, `apps/web/app/share/[token]`, report/block components
> Build S14 safety settings (hide from men, photo visibility, blocked list), report/block flows everywhere (§2.5 flow 6), S16 host verification upload (client-side compression, private bucket, status page), "Verified host" badge, S15 family share page by token (no login, safe fields only, expires) with WhatsApp share. Add Cloudflare Turnstile to OTP requests and rate limits from §3.5 (Upstash or Postgres limiter).

**W2.6 Admin console and ambassador tools** · agent `web-engineer` · owns `apps/web/app/admin/**`
> Role-gated `/admin` (moderator/admin; server-side checks + RLS): reports queue with actions (warn, hide content, suspend, ban) and audit log; verification queue with signed-URL previews and approve/reject reasons; users and plans search; cities/categories toggles; assign `ambassador` role. Ambassador tools: create plans on behalf of a verified host, bulk create from CSV (validated), "seed weekend" checklist per city × category showing live plan counts vs target (15–20/weekend).

### Wave 3

**W2.7 Localisation and UX polish** · agent `ui-engineer`
> Complete the `ur` catalog (machine draft marked for human review by co-founders), RTL fixes across all screens, Urdu font rendering check on Android Chrome, empty states and copy review for respectful tone, accessibility pass.

**W2.8 Phase 2 QA, security review and load sanity** · agents `qa-engineer` + `reviewer`
> E2E for every §2.5 flow; security review of RLS, storage policies, admin authz, share tokens, rate limits (use the `/security-review` command on the phase diff); a quick k6 run (§8.5 smoke profile) against staging; fix PRs.

### Phase 2 Definition of Done

- [ ] All P2 rows in §1.4 work on staging; every §2.5 flow has a passing e2e test.
- [ ] Security: no RLS gaps (pgTAP for every new policy); reviewer report has no open High/Critical items; share tokens unguessable and expiring; verification files private and purged on schedule (tested with a time-shifted test).
- [ ] Notifications: delivery success ≥ 95% in staging test run; quiet hours respected.
- [ ] Moderation: report → action → audit log works; SLA dashboard in admin.
- [ ] Urdu complete for all user-facing strings; RTL layout verified by screenshots.
- [ ] Alerts from §9.3 configured and test-fired once.
- [ ] Production updated through `release.yml`; `public_signup` flag still controllable per city.
- [ ] Docs, phase report, tag `phase-2-complete`. **Gate (§0.5).**
