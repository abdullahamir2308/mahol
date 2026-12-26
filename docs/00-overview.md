# Mahol overview: product and architecture

Sections §1, §3, §13, §14, §15. Read the parts your task names.

## 1. Product scope

### 1.1 What Mahol is

Mahol (Urdu: the atmosphere or vibe around you) is a **non-dating app for making friends through shared interests in Pakistan**. People join real plans with open spots: a futsal game short of two players, a bike trip to Kumrat with three seats left, a founders' chai meetup, a Tekken night. **The plan is the product, not the profile.** Friendships form when the same people meet again.

Positioning line: *"Your weekend plans, with your kind of people."*

What it is not: no swiping, no one-to-one matching, no private messages between strangers, no attractiveness photos. This keeps it respectable for families and safe for women, and keeps it clear of dating-app perception and store-review risk.

### 1.2 What the MVP must prove

Strangers in a city will **join each other's plans and come back for a second one**. North-star metric: **% of joiners who attend a second plan within 30 days (target ≥ 30%)**. Supporting metrics: live plans per city per weekend (≥ 15–20), join-request approval rate, show-up rate (≥ 60%; kill/change signal below), week-4 retention (20% OK, 30% good).

### 1.3 Locked decisions and defaults

| Area | Decision (default if Abdullah hasn't overridden in `docs/DECISIONS.md`) |
|---|---|
| Launch | Peshawar, Lahore, Islamabad together, Jan–Feb 2027. Ramadan starts ~8 Feb 2027 (evening/night plans). |
| Day-1 categories | Sports, Travel & trips, Tech & startups, Gaming & esports, Bikes & cars, Women's circles |
| Audience types | Every plan is **men-only, women-only or family** at launch. Mixed is a later, flagged option. |
| Age | 18+ only (self-declared at signup, confirmed in terms). |
| Client | **Web app first (Next.js PWA)** for the January launch; **Android app (Expo) in Phase 3**; iOS later. Reason: new personal Google Play accounts need 12 testers for 14 days of closed testing before production. |
| Backend | Supabase (Postgres + RLS, Auth, Realtime, Storage, Edge Functions, pg_cron). Region: **ap-south-1 (Mumbai)**, closest to Pakistan. |
| Hosting | Vercel (Next.js), function region **bom1 (Mumbai)**. |
| Auth | Phone OTP via Supabase Auth + **Twilio Verify** (SMS, WhatsApp channel where supported). Test OTP numbers in dev/staging. |
| Host verification | CNIC + selfie uploaded to a private bucket, **reviewed manually** in the admin console. Vendor integration later. |
| Payments | **None in MVP.** Show cost split per person only. JazzCash/Easypaisa/Raast later (monetization starts after ~1,000 MAU/city + 30% repeat). |
| Maps | No map SDK in MVP. Venue name + area + "Open in Google Maps" deep link. Exact meeting point visible only to approved members. |
| Languages | English + Urdu (RTL) at launch. Roman Urdu cut for now. Pashto later if translations are supplied. |
| Analytics & flags | PostHog (product analytics + feature flags; session replay **off**). |
| Errors | Sentry (web, edge functions, mobile). |
| Uptime & on-call | Better Stack (uptime monitors, status page, alerting). |
| IaC | Terraform (HCP Terraform free tier for state). |
| CI/CD | GitHub Actions + GitHub Environments (`staging`, `production` with required reviewer = Abdullah). |
| Monthly cloud budget (MVP) | **≤ USD 100/month** before launch traffic, excluding SMS. Flag anything above it. |
| Domain | `<DOMAIN>` placeholder until bought. App URLs use env vars, never hardcoded. |

### 1.4 MVP feature scope

| Feature | MVP phase | Later (planned, not built now) |
|---|---|---|
| Sign-up with Google, a code by email, or phone OTP where it is on; 18+ confirm, name, gender, city, interests | P1, P2.6 | Apple sign-in |
| Create a Plan (category, title, time, venue/area, spots, cost split, audience, join mode, skill level, multi-day flag) | P1 | Templates, recurring plan editor |
| Discover: "This weekend", by category, by city/area, by date | P1 | Personalised ranking, "near me" by GPS |
| Plan page (public preview, WhatsApp/Instagram share with OG image) | P1 | Rich itinerary builder for trips |
| Request to join; host approves/declines; open plans auto-accept; capacity + waitlist | P1 | Smart waitlist promotion |
| My plans (hosting, joined, past) | P1 | Calendar sync |
| Plan group chat (approved members only, realtime) | P2 | Voice notes, polls, images |
| Notifications (in-app + web push; Expo push in P3); reminders; confirm 2h before | P2 | WhatsApp notifications via Business API |
| Attendance check-in + reliability score + no-show handling | P2 | Trust score with decay, deposits |
| Ratings after a plan; follow people you met | P2 | Endorsements |
| "Play again with this group?" → Crew (recurring group) | P2 | Full communities with organisers, Host Pro |
| Report, block, moderation queue, keyword filter | P2 | ML moderation |
| Women-only visibility, hide profile from men, blurred/optional photos | P1 (data + RLS), P2 (UI settings) | — |
| Family share link (plan, venue, host, time, member first names) | P2 | Live location sharing |
| Verified host badge (CNIC + selfie, manual review); multi-day trips need verified host | P2 | Vendor KYC, verified tour operators |
| Admin console (reports, verifications, users, plans, cities/categories, ambassador roles) | P2 | Analytics in admin |
| Ambassador tools (bulk create plans, seed a city, host invites) | P2 | Referral rewards |
| Urdu/RTL | P2 | Roman Urdu, Pashto |
| Android app (Expo) on Play closed testing | P3 | iOS, Play production |
| Payments, booking fees, venue booking | — | After monetization gate |

## 3. Architecture

### 3.1 System overview

```
                         ┌───────────────────── Users (Android/desktop browsers; Android app in P3) ─────────────────────┐
                         │                                                                                                │
                  WhatsApp/IG link previews                                                                    Expo app (P3)
                         │                                                                                                │
                ┌────────▼─────────┐   Server Components / Server Actions / Route Handlers    ┌──────────────────────────▼──┐
                │  Vercel (bom1)   │ ───────────────────────────────────────────────────────▶ │  Supabase (ap-south-1)      │
                │  Next.js web/PWA │    supabase-js (user JWT)  ·  service role only in       │  Postgres + PostGIS + RLS   │
                │  OG image routes │    server code for admin/cron paths                      │  Auth (phone OTP, Twilio)   │
                │  Admin console   │ ◀───────────── Realtime (chat, request updates) ──────── │  Realtime · Storage         │
                └──┬───────┬───────┘                                                          │  Edge Functions · pg_cron   │
                   │       │                                                                  └──┬──────────┬───────────────┘
           Sentry ◀┘       └▶ PostHog (events, flags)                                  Web Push /   │          │ Log drain
                                                                                       Expo Push ◀──┘          ▼
                                                     Better Stack (uptime, alerts, logs)  ◀───────── Vercel + Supabase logs
```

- **Postgres is the source of truth and the security boundary.** Every table has RLS. The web app talks to Supabase with the user's JWT; the service-role key is used only in server-side admin, cron and webhook code paths, never in the browser.
- **Business rules that need atomicity live in SQL functions** (e.g. `join_plan`, `approve_request`, `cancel_membership`) using row locks, so capacity can never be oversold even under concurrent joins.
- **Next.js** renders public plan pages server-side (fast first paint, OG tags for WhatsApp previews) and uses Server Actions for mutations, validated with shared zod schemas from `packages/core`.
- **Background jobs**: pg_cron for reminders, confirmation requests, auto-complete of past plans, reliability recalculation and share-link expiry. Edge Functions for push delivery and webhooks. Move to a queue (Supabase Queues / pgmq) once volume needs it (§11).

### 3.2 Tech stack

| Layer | Choice | Notes |
|---|---|---|
| Language | TypeScript (strict) everywhere; SQL for DB | |
| Monorepo | pnpm workspaces + Turborepo | Remote cache optional later |
| Web | Next.js (App Router, latest stable) + React | PWA via manifest + service worker (offline shell, push) |
| Styling | Tailwind CSS + Radix primitives (shadcn/ui pattern) | Tokens from `packages/ui` |
| Forms/validation | react-hook-form + zod (`packages/core/schemas`) | Same schemas on server |
| Data | Supabase JS client; typed via `supabase gen types` → `packages/db` | |
| DB | Postgres 15+, PostGIS, pg_cron, pgTAP (tests) | |
| i18n | next-intl (`en`, `ur`; more locales later) | RTL via `dir` on `<html>` |
| Mobile (P3) | Expo (React Native) + Expo Router + EAS Build/Update | Shares `core`, `db`, `ui/tokens` |
| Unit/integration tests | Vitest + Testing Library | |
| DB tests | pgTAP via `supabase test db`; RLS tests per table | |
| E2E | Playwright (mobile viewport: Pixel 5/Moto G profile) | |
| Load | k6 (P3) | |
| Lint/format | ESLint + Prettier, `tsc --noEmit`, `sqlfluff` for migrations (optional) | |
| Errors | Sentry | Source maps uploaded in CI |
| Analytics/flags | PostHog | Server-side flag evaluation for gated routes |
| Uptime/alerts/logs | Better Stack | |
| Rate limiting | Upstash Redis + `@upstash/ratelimit` (P2) | Or Postgres-based limiter if avoiding a vendor |
| Bot protection | Cloudflare Turnstile on OTP request (P2) | Supabase Auth captcha support |
| IaC | Terraform (providers: supabase, vercel, github, cloudflare, betterstack, sentry where available) | |

### 3.3 Repository layout

```
mahol/
├─ CLAUDE.md                      # auto-loaded rules + doc map
├─ .claude/
│  ├─ settings.json               # permissions
│  └─ agents/                     # subagent definitions
├─ .mcp.json                      # MCP servers (docs/ops.md §16)
├─ apps/
│  ├─ web/                        # Next.js app: public pages, app, admin (/admin), OG routes
│  └─ mobile/                     # Expo app (Phase 3)
├─ packages/
│  ├─ core/                       # domain types, zod schemas, pure business rules (no I/O)
│  ├─ db/                         # generated Supabase types, typed query helpers
│  ├─ ui/                         # tokens.ts, web components, (RN components in P3)
│  ├─ i18n/                       # message catalogs + helpers
│  └─ config/                     # eslint, tsconfig, tailwind presets
├─ supabase/
│  ├─ config.toml
│  ├─ migrations/                 # timestamped, forward-only
│  ├─ seed.sql                    # cities, categories, demo users/plans (non-prod only)
│  ├─ functions/                  # Edge Functions (push, webhooks)
│  └─ tests/                      # pgTAP: schema, RLS, functions
├─ infra/
│  ├─ modules/                    # supabase_project, vercel_project, dns, monitoring
│  └─ envs/{staging,production}/  # root modules per environment
├─ e2e/                           # Playwright specs + fixtures
├─ load/                          # k6 scripts (P3)
├─ docs/
│  ├─ orchestration.md · 00-overview.md · design.md · ops.md
│  ├─ STATE.md                    # live handoff state (Orchestrator-owned)
│  ├─ DECISIONS.md                # ADR log (short entries)
│  ├─ phases/                     # phase-N-plan.md, phase-N-report.md
│  └─ runbooks/                   # deploy, rollback, incident, restore, on-call
└─ .github/
   ├─ workflows/                  # ci.yml, deploy-staging.yml, release.yml, infra.yml, nightly.yml, mobile.yml
   ├─ CODEOWNERS
   └─ pull_request_template.md
```

### 3.4 Data model (Phase 1 creates core tables; Phase 2 adds the rest)

All tables: `id uuid pk default gen_random_uuid()`, `created_at`, `updated_at` (trigger), RLS enabled, soft delete where noted.

| Table | Key columns | Phase |
|---|---|---|
| `cities` | slug, name_en, name_ur, region, aliases (search only), timezone, is_live (open for sign-ups and new plans), is_focus (ground work only, no limit in the app) | P1, P2.6 |
| `city_requests` | user_id (one per person), name, nearest_city_id; admins only, deleted with the account | P2.6 |
| `categories` | slug, name_en, name_ur, icon, color, sort, is_live | P1 |
| `interests` | category_id, slug, names | P1 |
| `profiles` | id = auth.users.id, first_name, last_initial, gender (`male`,`female`), birth_year, is_18_confirmed, city_id, bio, avatar_path, photo_visibility (`everyone`,`members`,`women`,`nobody`), hide_from_men bool, locale, reliability_score numeric, is_verified_host, role (`user`,`ambassador`,`moderator`,`admin`), status (`active`,`suspended`,`banned`), deleted_at | P1 |
| `user_interests` | user_id, interest_id | P1 |
| `plans` | host_id, category_id, city_id, title, description, starts_at, ends_at, is_multi_day, area_name, location geography(Point) (approx, public), meeting_point_text (private), maps_url (private), capacity int, cost_per_person_pkr int, cost_note, audience (`men_only`,`women_only`,`family`; `mixed` behind flag), join_mode (`open`,`approval`), skill_level, status (`draft`,`published`,`full`,`cancelled`,`completed`), crew_id null, cover_path | P1 |
| `plan_members` | plan_id, user_id, role (`host`,`member`), status (`requested`,`approved`,`declined`,`waitlisted`,`cancelled`,`removed`), requested_at, decided_at, confirmed_at, attended bool null, cancel_reason | P1 |
| `plan_private` (view or table) | meeting_point_text, maps_url exposed only to approved members | P1 |
| `messages` | plan_id, sender_id, body (≤ 2,000 chars), kind (`user`,`system`), hidden_at, created_at | P2 |
| `notifications` | user_id, type, payload jsonb, read_at | P2 |
| `push_subscriptions` | user_id, kind (`webpush`,`expo`), endpoint/token, keys | P2 |
| `ratings` | plan_id, rater_id, score 1–5, comment | P2 |
| `follows` | follower_id, followee_id | P2 |
| `crews` | name, category_id, city_id, created_from_plan_id, owner_id | P2 |
| `crew_members` | crew_id, user_id, role | P2 |
| `reports` | reporter_id, target_type (`user`,`plan`,`message`), target_id, reason, details, status (`open`,`actioned`,`dismissed`), handled_by, handled_at | P2 |
| `blocks` | blocker_id, blocked_id | P2 |
| `host_verifications` | user_id, cnic_front_path, cnic_back_path, selfie_path, status (`pending`,`approved`,`rejected`), reviewed_by, reviewed_at, reject_reason; files deleted 30 days after decision | P2 |
| `family_share_links` | token (random 32 bytes, url-safe), plan_id, created_by, expires_at, revoked_at | P2 |
| `audit_log` | actor_id, action, target, metadata, created_at (admin and moderation actions) | P2 |

**Key SQL functions (security definer, explicit checks, tested with pgTAP):**
`join_plan(plan_id)` (locks plan row; checks audience vs gender, blocks, status, capacity; returns membership), `decide_request(member_id, approve bool)`, `cancel_membership(plan_id, reason)`, `promote_waitlist(plan_id)`, `mark_attendance(plan_id, user_ids[], attended)`, `recalc_reliability(user_id)`, `create_family_link(plan_id)`, `resolve_family_link(token)` (public, returns only safe fields).

### 3.5 Security and trust model (non-negotiable)

- **Audience rules enforced in the database.** A `women_only` plan is not returned to male users by any table, view, RPC or Realtime channel. `men_only` likewise for female users. Family plans are visible to all. Tests prove each rule (pgTAP + one Playwright test per rule).
- **Profile privacy enforced in the database.** `hide_from_men` and `photo_visibility` are applied in a `public_profiles` view that clients read only through `get_public_profiles(ids)`, which returns people the viewer is connected to through a plan; the raw `profiles` table is readable only by its owner and admins.
- **Members-only data.** Exact meeting point, maps link and chat are readable only by approved members and the host.
- **No stranger DMs.** There is no direct-message table in the MVP.
- **Blocks are symmetric in visibility**: blocked users don't see each other's plans, profiles or messages.
- **Private storage**: CNIC/selfie bucket is private; signed URLs (≤ 5 min) only for moderators; auto-delete after decision + 30 days.
- **Abuse limits** (P2): OTP requests per phone/IP, plans created per user per day, join requests per hour, messages per minute, reports per day.
- **Admin actions are audited** in `audit_log`.
- **Data rights**: account deletion (soft delete + anonymise messages within 30 days); export on request.
- **Legal**: Terms (18+, conduct, no dating/solicitation), Privacy Policy, Community Guidelines. Review PECA/PTA obligations before public launch (co-founder task, not code).

### 3.6 Environments

| Env | Web | Database | Data | Who deploys |
|---|---|---|---|---|
| Local | `pnpm dev` | `supabase start` (Docker) | `seed.sql` demo data | Developer/agents |
| CI | ephemeral | `supabase start` in GitHub Actions | seed + test fixtures | CI |
| Preview (per PR) | Vercel preview URL | **staging** Supabase project (MVP); Supabase branching per PR later | staging data | Automatic on PR |
| Staging | `staging.<DOMAIN>` | Supabase project `mahol-staging` | seed + synthetic data, test OTP numbers | Automatic on merge to `main` |
| Production | `<DOMAIN>` | Supabase project `mahol-prod` (Pro plan, daily backups) | real users | Release workflow, manual approval by Abdullah |

Preview deployments must not run destructive migrations against staging. Migrations reach staging only from `main`.

## 13. Analytics events (PostHog)

Naming: `object_action`. No phone numbers, names or free text in properties. `distinct_id` = Supabase user id.

- **P1:** `signup_started`, `otp_requested`, `otp_verified`, `onboarding_completed` {city, interests_count}, `plan_viewed` {plan_id, category, audience, source}, `plan_shared` {channel}, `plan_created`, `plan_published` {category, capacity, cost_bucket, audience}, `join_requested`, `join_approved`, `join_declined`, `membership_cancelled` {late:boolean}.
- **P2:** `chat_message_sent`, `reminder_confirmed`, `attendance_marked` {attended_count, no_show_count}, `plan_rated` {score}, `user_followed`, `crew_created`, `crew_plan_created`, `report_submitted` {target_type, reason}, `user_blocked`, `family_link_created`, `verification_submitted`, `verification_decided`.
- **P3:** `app_installed`, `push_opened`, app versions.

Dashboards: acquisition funnel (landing → OTP → onboarding → first join request → first attended), **second plan within 30 days** (cohort), show-up rate, live plans per city × category per weekend, host supply (new hosts/week), moderation volume.

## 14. After the MVP (planned, not in scope now)

Payments and booking fee on paid trips (JazzCash, Easypaisa, Raast), venue partnerships and booking, Host Pro, sponsored plans, iOS app, Play production release, mixed plans (city-flagged), live location in family share, verified tour operators and deposits, more categories (running/hiking, food and culture, arts and learning, volunteering), recommendations, communities with organisers, WhatsApp Business notifications, n8n ops automations (weekly city reports, host nudges).

Security and scale follow-ups from the Phase 1 review:

- Rate-limit `join_plan` / `cancel_membership` (a scraper can join open plans to read rosters).
- `private.is_active_user` runs per plan row in the `plans` select policy; revisit for scale.

## 15. References (product source docs)

- Research, concept and pitch: https://claude.ai/artifact/LSsDMBx2UkdWcdqy28YWqj
- Founder review (market fit, odds, edge): https://claude.ai/artifact/MAQoYX8BEZQstRY6y3aKFw
- Co-founder pitch and master plan deck: https://claude.ai/artifact/V8ZwiMDD51vE9Jd4aPaqyi
- Screen mockup (early exploration, not the final design): https://claude.ai/artifact/KXS5NoJsiuX1ZoU37hjwyY
- Claude Code subagents: https://code.claude.com/docs/en/sub-agents · agent teams (not used, for reference): https://code.claude.com/docs/en/agent-teams
- Supabase branching GitHub integration: https://supabase.com/docs/guides/deployment/branching/github-integration · Terraform: https://supabase.com/docs/guides/deployment/terraform/reference · Log drains on Pro: https://supabase.com/blog/log-drains-now-available-on-pro
