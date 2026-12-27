# Mahol decisions

Format:

## YYYY-MM-DD — <title>
Context: … Decision: … Consequences: … Owner: … Revisit: <date or trigger>

## 2026-12-11 — Bootstrap scaffold committed directly by the Orchestrator
Context: The repo was empty and Wave 1 runs three agents in parallel worktrees that all need a pnpm workspace and an `apps/web` to exist. Decision: The Orchestrator committed the initial docs plus a minimal scaffold (root `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `.gitignore`, a bare Next.js `apps/web`) as the repo's first commit, before branch protection exists. Every later change goes through PRs. Consequences: W1.1 owns and extends these files from here. Owner: Orchestrator. Revisit: never (one-off).

## 2026-12-11 — Pin TypeScript 5.9 (not 7.x)
Context: npm `latest` is TypeScript 7 (native port), and ESLint/Next tooling support for it is not yet confirmed. Decision: Pin `typescript@5.9.3` across the workspace. Consequences: No TS 7 speedups for now. Owner: Orchestrator. Revisit: when typescript-eslint and Next.js officially support TS 7.

## 2026-12-11 — Supabase CLI via npm devDependency
Context: The `supabase` CLI isn't installed globally on the dev machine. Decision: Use the `supabase` npm package as a workspace devDependency (`pnpm supabase …`), the same version in CI and locally. Consequences: The CLAUDE.md commands run as `pnpm supabase …`. Owner: Orchestrator. Revisit: —

## 2026-12-11 — Stay on free GitHub for now
Context: Branch protection and environment required reviewers on a private repo need GitHub Pro. Decision (Abdullah): stay on free GitHub for now. Consequences: "no direct pushes to main" is enforced by process and `.claude/settings.json` deny rules, not by GitHub. `release.yml` uses a software gate instead (manual dispatch, tag confirmation input, actor allowlist) and keeps `environment: production` so a real approval applies once Pro is enabled. The Terraform branch-protection resources sit behind a flag, default off. Owner: Abdullah. Revisit: before the first public production launch.

## 2026-12-11 — Supabase staging on the Free plan, in the existing org
Context: Abdullah's Supabase org ("abdullahamir2308's Org") already has one unrelated project (`linkedos`); the Free plan allows two active projects. Decision: create `mahol-staging` (ref `hhptefoldwnxcgdwmewy`, ap-south-1) on Free. The Supabase MCP in `.mcp.json` is scoped to this staging ref. Consequences: a production project needs Pro or a freed slot, so it is a Needs-from-Abdullah item. Owner: Orchestrator. Revisit: before the production deploy.

## 2026-12-11 — What logged-out visitors can see of plans
Context: S1 (landing preview) and S5 (`/p/[id]`, OG image) must work logged out, but audience rules (§3.5) must not leak gendered plans. Decision: base tables stay closed to anon. Two SECURITY DEFINER functions are added. `list_public_plan_previews` returns upcoming published `family` plans only. `get_public_plan` returns public fields for `family` plans. For `men_only`/`women_only` it returns only `{id, audience, restricted: true}` to anon and to signed-in users with no gender set, and nothing to signed-in users of the other gender. The meeting point is never public. The db agent proposed this stricter shape over the Orchestrator's first draft, which exposed city and time. Consequences: a shared women-only link shows "A plan for women. Sign in to see it." and its OG image is generic. Owner: Orchestrator (default; Abdullah may overrule). Revisit: Phase 2 privacy review.

## 2026-12-11 — The Women's circles category is always women_only
Context: the Day-1 category list includes Women's circles, and another audience would contradict it. Decision: a DB check/trigger forces `audience = women_only` for that category. Owner: Orchestrator (default). Revisit: if Abdullah wants mixed or family women's events.

## 2026-12-11 — Tooling pins from W1.1
Context: these came up while building the platform foundation (PR #4). Decision: ESLint is pinned to 9 because the plugins under `eslint-config-next` don't support 10. Playwright is pinned to 1.65.2 because pnpm 11's minimum-release-age guard blocks 1.66.0. Production builds from the release tag with production env vars instead of promoting the staging build (deviating from §7.4 step 5), because `NEXT_PUBLIC_*` values are inlined at build time. Owner: Orchestrator. Revisit: on Dependabot bumps.

## 2026-12-11 — Supabase config is `config.jsonc`
Context: the Supabase CLI 3.x writes `supabase/config.jsonc`, and CI was looking for `config.toml`, so the db job silently skipped. Decision: CI and deploy-staging accept either file. Owner: Orchestrator. Revisit: —

## 2026-12-12 — Invite-only sign-up is enforced in Supabase, not only in the UI
Context: the PR #16 review found the `public_signup` PostHog flag gated only the UI. Direct calls to Supabase Auth could create accounts and send SMS to any country. Decision: a Before User Created auth hook rejects non-Pakistani numbers always, and rejects new accounts unless the DB setting `app_settings.public_signup` is true or the phone is in `signup_invites`. Opening sign-up means flipping both the DB setting and the PostHog flag (runbook: deploy.md). Owner: Orchestrator. Revisit: public launch.

## 2026-12-12 — Accepted risks for the closed beta (auth)
Context: findings from the PR #16 review. Decision:
- Phone enumeration. While sign-up is closed, the sign-in flow reveals whether a number has an account. Accepted for the closed beta, and it goes away once sign-up opens. Mitigation in P2: Turnstile on OTP requests and per-IP limits.
- 18+ is self-declared (§1.3). A user can set `is_18_confirmed` on their own row. There is no ID check at MVP.
- Auth tokens are JS-readable cookies, because OTP verify runs in the browser (@supabase/ssr default). In production they're set `Secure`, and a strict CSP is a Phase 2 hardening item.
Owner: Orchestrator (Abdullah may overrule). Revisit: Phase 2 security review.

## 2026-12-12 — Accepted risks for plan covers (accepted by design)
Context: findings from the PR #26 security review of the plan-covers bucket (docs/design.md §2.7.4). Decision:
- Covers of gendered (`men_only`, `women_only`) plans are public-read for anyone who has the unguessable object URL. The URL is never returned for a restricted plan (the public functions null the cover fields), but a URL that was shared on is readable by anyone, as with any public bucket.
- Uploads aren't moderated before they're published. Admins can delete any cover (storage RLS), and plans can be reported.
- Signed upload URLs stay valid for about 2 hours. A host who is suspended, or whose plan is cancelled, after getting one can still upload to it in that window, but can no longer link it: setting `cover_path` goes through RLS and the `plans_before_update` trigger.
Consequences: an unlinked object can stay in storage. A pg_cron sweep of unreferenced objects is a follow-up. Owner: Orchestrator (Abdullah may overrule). Revisit: Phase 2 security review, or when reports of cover abuse arrive.

## 2026-12-12 — Photo-led visual direction v2 approved
Context: Abdullah asked for a more visual UI with a photo for every plan, better than Luma, Airbnb Experiences, Meetup, Playo and Timeleft (docs/design.md §2.7, PR #26). Decision, approved by Abdullah on 12 Dec 2026:
- Visual direction v2 (§2.7) is the design baseline.
- The curated cover library (35 activity photos, no identifiable faces, under the Unsplash License; credits in `apps/web/public/covers/CREDITS.md`) is approved as imagery beyond `brand/`. New library photos must follow the same rules and be added to CREDITS.
- The six category tints (§2.7.4) are approved as brand tokens. The accent stays reserved for spots and actions.
Consequences: CLAUDE.md's "imagery only from brand/" rule now also covers the curated library. Follow-ups: stepped onboarding, a pg_cron sweep of unreferenced covers, bundle trimming. Owner: Abdullah.

## 2026-12-12 — Banned hosts' plans disappear; profiles need a plan connection (W1.8)
Context: Phase 1 security review findings on the database. Decision:
- When a host is banned, suspended or deleted, their plans disappear for everyone else: Discover, `/p/[id]`, the OG image and the landing previews show nothing ("This plan isn't available"), joining answers `plan_not_found`, and members lose the meeting point and the roster. Members can still leave. Admins still see the plans, and reinstating the host brings them back. Plans are not cancelled automatically.
- Other people's profiles come only from `get_public_profiles(ids)`, which returns people the viewer is connected to through a plan: the host of a plan they can see, people approved with them in a plan, and anyone who requested or joined their own plans. `/u/<id>` for anyone else shows "This profile isn't available". Direct reads of the `public_profiles` view are revoked (any signed-in user could download every profile).
- Names saved directly (not through onboarding) follow the onboarding rules in the database. Publishing a draft, or moving a plan to another city or category, re-checks that the host may still host it.
Consequences: a profile link shared outside a plan doesn't open for people with no plan in common. The revoke ships in the same release as the web change, so the old web version can't show profiles in the minutes between the migration and the web deploy. Owner: Orchestrator (Abdullah may overrule). Revisit: Phase 2 (follows and crews add new connections).

## 2026-12-12 — Allowed phone countries are database config; Pakistan only for now
Context: sign-up and sign-in hard-coded `+923` in the auth hook, invites, zod schemas and UI. Mahol goes Pakistan, then nationwide, then worldwide, so this is config, not code. Decision: `public.allowed_phone_countries` (ISO code, calling code, catalog name key, optional national regex, max digits, enabled) is the single allowlist. The Before User Created hook, a new Send SMS hook (covers phone changes, which skipped the sign-up hook) and the `signup_invites` trigger all call `private.phone_is_allowed`. The sign-in page reads the enabled list through `list_phone_countries()` and shows a country picker only when more than one is enabled. Only Pakistan (mobiles `3XXXXXXXXX`) is enabled. Enabling a country is an admin data change plus Twilio Geo Permissions plus catalog strings (runbook: deploy.md "Auth hooks"). Hosted projects still need an HTTP Send SMS hook (Edge Function, follow-up); until then Twilio Geo Permissions = Pakistan only is the hosted block. Owner: Orchestrator. Revisit: first country after Pakistan, or when Twilio is set up.

## 2026-12-12 — Staging is a separate Vercel project on Hobby
Context: Abdullah approved a free Hobby Vercel project for staging, upgrading to Pro before the production launch. Hobby has no custom environments, so the planned "staging environment inside one project" isn't available. Decision: staging is its own project, `mahol-staging`, whose production target serves staging at `https://mahol-staging.vercel.app`; production will be a separate `mahol` project on Pro. Staging is protected by Vercel Authentication (test data, test OTP numbers) and deployed only by `deploy-staging.yml`. Consequences: staging and production are fully isolated (separate env vars, tokens and domains); link previews (OG) can't be fetched by WhatsApp on staging while it's protected. Owner: Abdullah. Revisit: when moving to Pro (a staging custom environment becomes possible, but separate projects remain simpler).

## 2026-12-13 — Phone field is always left-to-right; first-load JS budgets fixed (QA D-11, D-13)
Decision: (1) The phone field group is `dir="ltr"` in en and ur, so "+92" sits on the visual left of the digits; its label, hint and error follow the page direction. (2) First-load JS (gzip): `/` ≤ 150 KB; `/sign-in`, `/discover` and `/p/[id]` ≤ 170 KB as hard budgets; signed-in routes (`/plans`, `/profile`, `/create`) stay on the ratchet (cannot grow), target ≤ 200 KB by Phase 2. Same numbers in design.md §2.7.4, ops.md §8.6 and `e2e/specs/bundle-budget.spec.ts`.
Owner: Orchestrator (Abdullah may overrule). Revisit: Phase 2 (signed-in routes reach 200 KB or less).

## 2026-12-18 — Phase 1 closes with production deferred; nightly Lighthouse measures staging
Context: everything in the Phase 1 DoD that needs no account is done and evidenced (docs/phases/phase-1-report.md). Production, its first `release.yml` run and live monitoring need accounts Abdullah doesn't want to pay for yet. Decision: (1) close Phase 1 and tag `phase-1-complete`, with the production stack and Sentry/PostHog/Better Stack data deferred; Phase 2 is built and tested on staging. (2) The nightly Lighthouse run measures the deployed staging site; the local build on a 2-core runner was too noisy (Discover 76-88). The local job still runs on PRs that change the Lighthouse files and on demand. (3) `mahol-staging` stays unconnected to Git in Vercel; only `deploy-staging.yml` deploys it (migrations first, smoke, auto-rollback).
Consequences: the first production release will carry Phase 1 and Phase 2 together (about one session of work once the accounts exist); real SMS sign-in and production monitoring stay untested until then. Owner: Abdullah. Revisit: before inviting real users.

## 2026-12-19 — Phase 2 schema rules: reliability, rate limits, family links, chat moderation, verification files (W2.1)
Context: Phase 2 schema v2 (§3.4, §5). Decision:
- **Reliability.** `recalc_reliability(user)` replays the user's member rows in plan start order, starting at 100: each attended plan +2, each no-show (`attended = false`) −15, and each late cancel −5. A late cancel means leaving an approved spot less than 2 hours before the start; it is recorded on the row as `late_cancel`. The score is clamped to 0–100 after every step. Rows with no event don't count, and a user with no events keeps NULL, which the UI shows as "New".
  - Other people never see the score, only `reliability_band` from `get_public_profiles`: `new` when there is no score yet or fewer than 3 attended plans, `very_reliable` at 95 or more, `reliable` at 80 or more, and no badge below 80. There is never a public "unreliable" label, and a low score is never shown as `new`. You see your own score; admins see everyone's. The score is recalculated automatically whenever attendance or `late_cancel` changes. Hosts are never scored on their own plans.
- **Rate limits** (fixed windows in `private.rate_limits`; errors are `rate_limited` / SQLSTATE PT429, which PostgREST serves as HTTP 429). The limits apply to the API roles; the service role and SQL are exempt.

  | Action | Limit |
  |---|---|
  | Chat messages | 10 per minute per user |
  | Plans created | 10 per day per user; 200 per day for ambassadors, moderators and admins (seeding) |
  | `join_plan` | 20 per hour per user; idempotent re-taps don't count |
  | Reports | 10 per day per user |
  | Family links | 20 per day per user |
  | Verification submissions | 5 per day per user |

  Admins can override any limit without a migration through `app_settings.rate_limits` (`{ "<name>": n }`, names `plan_create`, `join`, `msg`, `report`, `family_link`, `verification`; audited). seed.sql raises them for local/CI only, because e2e reuses a few seeded users; staging and production keep the defaults.
  `public.check_rate_limit(key, limit, window_seconds)` is service-role only, and its keys are prefixed with `ext:`. It is the limiter for Edge Functions, for example OTP per phone and per IP (W2.5).
- **Family links.** The token is 32 bytes from `gen_random_bytes`, base64url without padding (43 characters), and is shown only once. Only its SHA-256 is stored, as `family_share_links.token_hash`, so a database leak doesn't leak working links. This deviates from §3.4's `token` column.
  - A link expires 12 hours after the plan ends (start + 3 hours if there is no end time), and never more than 7 days after creation. Expired and revoked links are deleted hourly.
  - `resolve_family_link` (callable by anon) returns nothing when the link is malformed, unknown, expired or revoked. It also returns nothing when the plan is a draft or cancelled, when the host or creator is inactive, or when the creator is no longer the host or an approved, audience-allowed, unblocked member. That last case is what "restricted" means.
  - Women-only plans can be shared by their members (the family is the audience of the link). The audience is shown on the page.
  - Women with `hide_from_men` are left out of the member names, and a host with `hide_from_men` shows no name.
- **Chat and moderation.** Chat is open to the host and approved members from publishing until 14 days after the end (start + 3 hours if there is no end time). Messages are never blocked: a keyword match (the `moderation_terms` table, case-insensitive, matching whole words) flags the message and opens one `keyword_filter` report.
  - Moderators can read a message only while it is flagged or reported, not all chats.
  - Hidden messages are invisible to everyone but moderators.
  - Every moderator or admin action writes `audit_log`: RPCs, and direct writes to profiles, plans, reference tables and settings.
- **Blocks.** A block works both ways. It hides plans, profiles, rosters and messages, refuses joins as `plan_not_found`, and removes the pair from each other's upcoming plans. Blocking the host of a plan you're in counts as your own cancellation, so inside the 2-hour window it is still a late cancel. Someone you block is removed from your plans without a penalty. Rejoining a crew through "Play again" is refused after being removed by the owner (tombstone) or across a block with any member.
- **Multi-day plans.** A plan longer than 24 hours is multi-day, and only a verified host (`is_verified_host`) can create one. The database enforces this.
- **Verification files.** They go in the private `host-verifications` bucket: owners upload to their own folder, moderators read through signed URLs, and there is no public read, update or delete.
  - 30 days after a decision, the paths are cleared and the objects are queued in `private.storage_deletions`. Abandoned uploads are queued the same way. An hourly job wakes the `purge-verifications` Edge Function (pg_net, header `x-purge-secret`), which deletes the queued objects through the Storage API with its own service key, because Storage refuses direct SQL deletes. The database holds only Vault `purge_url` and `purge_secret` (written by the deploy workflows from the GitHub secret `PURGE_SECRET`); Vault `project_url` and `service_role_key` are no longer used (W2.2, migration `20261219110000`; they were the first design and can be deleted). Without the Vault values the queue waits, and nothing is exposed because the bucket is private. Runbook: `docs/runbooks/purge-verifications.md`.
- **Notifications** follow the Wave 1 contract in phase-2-plan.md. A notification is dropped if the recipient is inactive, the plan is outside their audience, or either side has blocked the other. The database fills `plan_title`, `actor_name` (first name + last initial; left out when the actor has `hide_from_men` and the recipient isn't a woman) and `crew_name` (crew members only) per recipient; values supplied by the caller are discarded. A push endpoint moves to another account on a shared device (`claim_push_subscription`) only with its own Web Push keys. Web Push endpoints must be https on the browser push services (`fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.notify.windows.com`, `*.push.apple.com`); this is a CHECK constraint, so it also applies to the RPCs. An Expo token moves to whoever presents it, because the token is itself the device secret. Revisit in Phase 3 with the Expo app (for example, bind tokens to a device id). pg_net's queue briefly holds the secret headers. Supabase grants the API roles access to `net`, and those grants can't be revoked from a migration because supabase_admin owns the objects. The control is that `net` is never added to the exposed API schemas, and no API-callable function or view in `public` touches `net` (pgTAP tripwire).
- **Reports.** Reporters see the status and outcome of their own reports, but not `handled_by` or `resolution_note` (column grants). Moderators read the full queue through `list_reports`. The trigger posts to Vault `notify_url` with `notify_secret`, and does nothing when they are unset. Local values are in seed.sql (`local-notify-secret`).
Owner: Orchestrator (Abdullah may overrule). Revisit: Phase 2 gate, or when abuse data arrives (limits).

## 2026-12-20 — OTP requests go through the server: Turnstile, then per-IP and per-phone limits (W2.5)
Context: the 2026-12-12 accepted auth risks named Turnstile and per-IP limits as the Phase 2 mitigation for phone enumeration and SMS pumping. Decision:
- **Flow.** The sign-in page no longer calls Supabase Auth to send a code. It posts `{ phone, turnstileToken }` to `POST /auth/otp`, which checks, in this order: the phone is from an enabled country; Cloudflare Turnstile siteverify (`TURNSTILE_SECRET_KEY`, the action must be `otp`, the hostname must be ours); the per-IP limit, then the per-phone limits; and only then calls `signInWithOtp`. The `public_signup` gate is now evaluated on the server too. Verifying the code still happens in the browser, which sets the session cookies. Turnstile runs before the limits, so a bot without a valid token can't use up a real person's per-phone budget.
- **Limits** (fixed windows through `public.check_rate_limit`, service role, keys hashed with SHA-256 so no phone number or IP is stored). Admins can override them by name in `app_settings.rate_limits`.

  | Name | Limit |
  |---|---|
  | `otp_ip` | 30 per hour per IP (IPv6 counted per /64). Generous because Pakistani carriers put many people behind one address (CGNAT) |
  | `otp_phone` | 5 per hour per phone |
  | `otp_phone_day` | 10 per day per phone |

  Supabase Auth's own limits still apply on top (one code per phone per 60 s, the project SMS cap).
- **Keys and failure modes.** When `TURNSTILE_SECRET_KEY` or `NEXT_PUBLIC_TURNSTILE_SITE_KEY` is unset, Cloudflare's published test keys are used (local dev, CI). Production (`APP_ENV`/`NEXT_PUBLIC_APP_ENV=production`) refuses to send a code (503) without a Turnstile secret or without a service-role key for the limiter. If Cloudflare can't be reached, the request is refused (fail closed). If the limiter's database call errors, the request goes ahead and the error is logged (fail open), because Turnstile has already passed and Supabase's own limits still apply. Outside production, a missing service-role key skips the limits.
- **Service-role key in the web app.** `lib/rate-limit-server.ts` is the only module that reads `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`), and only `app/(auth)/auth/otp/route.ts` imports it. A Vitest guard and the CI client-bundle scan enforce this. It is used for `check_rate_limit` and for reading `app_settings.rate_limits`, nothing else.
- **Residual risks (accepted for the closed beta).** (1) Supabase Auth's `/otp` endpoint is still callable directly with the publishable key, which skips Turnstile and our limits. Closing this needs either Supabase's built-in captcha (which can't share a single-use token with our siteverify) or a Send SMS hook that checks a short-lived allowance written by `/auth/otp`. That is a db/platform follow-up. (2) Every code request now reaches Supabase Auth from the server's IPs, so Auth's per-IP `sign_in_sign_ups` limit (30 per 5 min) counts all users together. Before real users, raise it on hosted projects; our per-IP limit does that job now.
Owner: Orchestrator (Abdullah may overrule). Revisit: Phase 2 security review (W2.8), before public sign-up.

## 2026-12-20 — Family share link shows the meeting point to the link holder (W2.5)
Context: docs/00-overview.md §1.4 lists "venue" among the family link's fields; telling family where you'll be is the feature's purpose. §3.5 otherwise shows the exact meeting point only to the host and approved members. Decision: the family share link shows the meeting point to whoever holds the link. This amends §3.5 for this one case. Mitigations: only approved members (and the host) can create links; the token is stored hashed; a link expires at the latest 24 h after the plan ends (`create_family_link` caps it at min(7 days, plan end + 12 h)); the host or the creator can revoke it at once; the page is noindex, `Referrer-Policy: no-referrer`, `Cache-Control: private, no-store`, has no preview tags, and logs/Sentry map `/share/<token>` to `/share/[token]`.
Owner: Orchestrator (Abdullah may overrule). Revisit: Phase 2 security review (W2.8).

## 2026-12-20 — OTP protections are strict on every deployed environment (W2.5 review)
Amends the OTP entry above. (1) Only `APP_ENV` `development`/`test` (or unset off Vercel) may fall back to Cloudflare's test keys or skip the limiter; staging, production and an untagged Vercel deployment need a real Turnstile key pair and the limiter's key, and Cloudflare test keys count as unset (503). (2) Limiter keys are HMAC-SHA256 under `RATE_LIMIT_PEPPER`, or a pepper derived from the service-role key, never a constant. (3) `x-real-ip`/`x-forwarded-for` are trusted only on Vercel (`VERCEL` set); elsewhere the IP is unknown, only the per-phone limits apply, and a deployed server logs that once. (4) The route verifies Turnstile before any database read. Deploy wiring: docs/runbooks/deploy.md.
Owner: Orchestrator. Revisit: with the direct Auth API bypass fix, before public sign-up.

## 2026-12-20 — Admin console data surfaces: what staff see and what ambassadors may do (W2.6)
Context: W2.6 adds `/admin` (ambassador, moderator, admin) and ambassador tools. Staff read and write data that ordinary users never see, so each surface needs a stated rule. Decision:
- **Roles.** Moderators and admins see moderation pages (reports, audit, verifications, users, plans); only admins see settings and assign roles; ambassadors see only the ambassador tools. Every database function checks the role and refuses suspended, banned and deleted staff (`account_inactive`); the pages and actions check it again. A signed-out or expired session at `/admin` goes to sign-in and back; a signed-in person who is not staff gets a 404.
- **Phone numbers.** Staff never receive a full phone number. Search results carry the last 4 digits, which staff can also search by. The one exception is the ambassador host lookup, which echoes back the number the ambassador typed (`matched_phone`) so one call can serve a whole CSV. Phone lookups count against `host_lookup` (2,000 numbers per ambassador per day, an admin can change it).
- **Ambassadors create plans on behalf of verified hosts** (`create_plan_for_host`): the host must be verified, active and 18+, and the audience follows the host's gender, not the ambassador's. The plan is published under the host's name, audited (`plan.create_on_behalf`) and the host gets a `plan_created_on_behalf` notification that cannot be switched off. Two identical requests (same host, title and start) queue on an advisory lock, so one plan is created and the other is refused as `duplicate_plan`.
- **`hide_from_men` is respected on the ambassador surface.** For a caller who is not a woman, a host with `hide_from_men` has no name, first initial or gender in `ambassador_find_hosts`; she shows as "Private profile" with the last 4 digits of her phone, is never found by name, and can still be found by phone number or id. Plans for such a host accept only the family audience in the browser and the server action (the browser cannot judge the audience without her gender); the database still applies her real audience rule. Women see names and genders.
- **Moderation search is a deliberate exception.** `admin_search_users` and the reports queue show names whatever the person's `hide_from_men`, because a moderator must be able to identify who a report is about and act. Their actions are audited. Revisit if moderators ever include people outside the trusted team.
- **Verification documents.** The queue lists no document. A moderator opens one pending request at a time (`admin_view_verification`), which writes `verification.view` (who, which request, whose documents) before any signed URL (five minutes) is made.
- **Rate limits.** Admins change limits by patch (`patch_rate_limit_overrides`): the database merges the patch in one statement, names must be known, and each has a maximum (plan_create 200, join 100, msg 60, report 50, family_link 100, verification 20, host_lookup 10,000), so a limit can be loosened but not switched off. Values stored by seeds above those maxima are left alone until that field is edited.
- **Bulk create** sends at most 25 rows per server call (the browser chunks bigger files, up to 200 rows) and looks up all the phone numbers of a file in one call.
- **Role changes.** The server action looks up the target and refuses to change the role of an admin account; only admins assign roles and never the admin role.
Owner: Orchestrator (Abdullah may overrule). Revisit: Phase 2 security review (W2.8) and when staff beyond the founding team are added.

## 2026-12-20 — Repository made public (GitHub Actions minutes)
Context: GitHub Actions stopped starting jobs on the private repo ("recent account payments have failed or your spending limit needs to be increased"): the free private-repo minutes ran out mid-Phase 2, so no PR could get green CI. Decision (Abdullah, 2026-12-20): make `abdullahamir2308/mahol` public; public repos get free Actions minutes. Checked first: gitleaks over the full history (88 commits, no leaks), no secret-like files ever committed, no `pull_request_target` or self-hosted runners. Consequences: the code, docs, commit author email and the staging test phone numbers/code are public (staging holds demo data only; the web app stays behind Vercel Authentication; the staging Supabase API accepts the test numbers). Fork PRs run CI without access to secrets. Branch protection becomes available on the free plan and can replace the software gate. Owner: Abdullah. Revisit: before real users (consider private + paid minutes, or keep public).

## 2026-12-21 — Staging-only Turnstile bypass for the automated smoke run
Context: since W2.5 staging requires a real Turnstile token for `POST /auth/otp`. Playwright can't solve a real widget, so the staging smoke sign-in tests failed and the deploy rolled back (issue #60). Decision:
- The OTP route and the sign-in page accept header `x-mahol-smoke`, compared in constant time (SHA-256 digests, `timingSafeEqual`) with `SMOKE_BYPASS_SECRET` (32+ characters). It is honoured only when the runtime `APP_ENV` is exactly `staging` (hard-coded, no fallback to `NEXT_PUBLIC_APP_ENV`); production and every other environment ignore both the header and the variable, and `release.yml` never passes it.
- When honoured, only Turnstile is skipped: the country check, the per-IP and per-phone limits and the `public_signup` gate still apply. The route logs `otp.turnstile_bypassed` (no phone, no secret). The sign-in page renders no widget for that request, and the browser only ever sees a missing site key, never the secret. With no widget on the page (no site key), the form posts without a token and the server decides (`captcha_failed` unless the bypass was accepted); a widget that fails is still refused in the browser.
- `deploy-staging.yml` passes the `staging` secret to the deployment runtime (`vercel deploy --env`) and to the smoke tests, which add the header by `page.route` to `/sign-in` and `/auth/otp` on the deployment's origin only (service workers blocked for that run). Without the secret the sign-in smoke tests skip with a notice.
Why: the smoke tests must prove sign-in works on every staging deploy without weakening production. Risk: whoever holds the staging secret can request codes on staging without Turnstile, still rate limited; rotate it with `gh secret set SMOKE_BYPASS_SECRET --env staging`.
Owner: Orchestrator. Revisit: if staging ever holds real users' phone numbers.

## 2026-12-21 — Direct Supabase OTP bypass gates public sign-up, not Phase 2 (W2.8 security review H1)
Context: the phase-wide review found that calling Supabase Auth `/auth/v1/otp` directly skips Turnstile and the app's per-phone/per-IP limits; on hosted projects nothing enforces the phone-country allow-list on phone changes either. Today the exposure is small: no real SMS provider (no Twilio) and public sign-up is off (closed beta, seeded test numbers only). Decision (Abdullah, 2026-12-21): accept for Phase 2. It becomes a hard release gate: before `public_signup` opens for any city or Twilio goes live, build the HTTP Send SMS hook (allowance check + country allow-list) or enable Supabase captcha, confirm Twilio Geo Permissions = Pakistan only, and raise Supabase's own per-IP OTP limit (all requests now come from Vercel egress). Consequence: the Phase 2 security DoD item counts H1 as accepted, not open. Owner: Abdullah. Revisit: before public sign-up / Twilio.

## 2026-12-21 — Family share links show attendees' first names on every plan (accepted risk, W2.8 security review M3)
Context: `resolve_family_link` returns the venue and the other approved attendees' first names to anyone holding the link, including on `women_only`/`men_only` plans and for women who set "hide my profile from men"; those attendees didn't opt in. Options offered: names on family plans only, count only, or keep. Decision (Abdullah, 2026-12-21): keep first names on every plan, as §1.4 lists them. Mitigations: only approved members create links; the token is 256-bit and hashed at rest; links expire (earlier of 7 days and plan end + 12h) and the host or creator can revoke them; first name only, never last initial, photo or phone. Owner: Abdullah. Revisit: first user complaint, or before public launch.

## 2026-12-22 — Content-Security-Policy is static and nonce-free (W2.8 M1 fix)
Context: PR #73 sent a report-only CSP with a per-request nonce and `'strict-dynamic'` from `proxy.ts`. On Vercel, prerendered and CDN-cached pages (landing, sign-in) carry a nonce baked in at build time, so every Next.js script violated the policy, the staging smoke test failed and the deploy rolled back (run 50906909065). Locally the pages render dynamically, so it passed.
- **No nonce, no `'strict-dynamic'`.** A nonce must be fresh per request, which forces dynamic rendering (Next.js docs, "Content Security Policy"): no static pages or ISR, a slower first byte and a bigger hosting bill, for a PWA that wants cached public pages. The policy is now one fixed string set by `next.config.ts` `headers()` (so cached pages carry it too); `proxy.ts` no longer touches it. Hashes were rejected: the inline bootstrap scripts differ on every page and build.
- **What it still restricts.** `script-src 'self' 'unsafe-inline'` plus Turnstile (and PostHog's assets host when configured); `connect-src` only self, our Supabase (https and wss), Sentry, PostHog and Turnstile; `img-src`/`frame-src`/`worker-src`/`manifest-src` allowlists; `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'` (also enforced on its own). The enforced headers (X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy) are unchanged. The one thing given up is script-injection protection from inline `<script>`: `'unsafe-inline'` allows it, so XSS defence still rests on React escaping, no `dangerouslySetInnerHTML` with user data, and the other directives.
- **Still report-only.** Enforcing it is a later step: once staging shows no violations (browser console, Sentry CSP reports) for a few days, switch the header key to `Content-Security-Policy` in `next.config.ts`. If we want inline scripts blocked later, Next.js's experimental SRI hash mode (`experimental.sri`) keeps pages static; revisit then.
- **Test.** `e2e/specs/security-headers.spec.ts` checks the directives, that the HTML has no nonce and that the landing and sign-in pages load with zero violations, against `next start` (and the deployed URL in the staging smoke run).
Owner: Orchestrator (Abdullah may overrule). Revisit: when switching the CSP to enforcing, and if staging reports violations.

## 2026-12-25 — Phase 2.5 (release gate) approved with the defaults
Context: six items block public sign-up (docs/phases/phase-2-report.md, "Known issues and debt"). Decision (Abdullah, 2026-12-25): run Phase 2.5 before Phase 3, as written in docs/phases/phase-2.5.md, with its recommended defaults:
- **Message provider:** chosen later. This phase builds the provider interface with a `test` and a `disabled` adapter only. WhatsApp is accepted as the permanent main sign-in route; no provider account exists yet.
- **Bans** block the phone number (stored as a keyed hash) until an admin lifts them. A suspended person who deletes their account stays blocked for 90 days after deletion.
- **Evidence** about a deleted account is kept until its reports close, and never more than 30 days after deletion (§3.5), even if a report is still open.
- **Notices:** people are told about a warning, hidden content, a suspension and a ban, in the wording of §5A.3, and never that someone reported them.
- **Consent:** existing accounts accept the terms once, at their next visit, and again only when the terms change in a way that matters.
- **Legal text** comes from a co-founder or lawyer. Until it is reviewed the pages are marked as drafts and public sign-up in production can't be opened. The contact address is still open; a marked placeholder stands in for it.
- **Out of scope:** the Urdu text review (moved to the beta), anything in production, Better Stack alerts, the Android app.
Owner: Abdullah. Revisit: when a provider account, the contact address or the reviewed legal text exists.

## 2026-12-26 — Banning a deleted account also bans the account that uses the number now
Context: a person can be reported, delete their account and join again with the same number before a moderator acts. Banning them then goes through the hashed phone kept with the evidence. The Phase 2.5 plan says that this blocks the number, but not what happens to an account that already uses it. **This default was chosen by Claude because the plan did not cover it. Abdullah has not decided it and can change it.** Working default:
- **What happens:** the number is blocked, and the live account with that number is banned the same way as any other ban. It gets its own audit row (`user.linked_ban`: who, report, both accounts, source; no phone, no hash).
- **Never through the link:** moderators, admins and the acting moderator. Then only the number is blocked, and the audit row of the report says that the link was skipped.
- **Reason:** a number block only stops new sign-ups, so without this the banned person keeps using Mahol with the new account.
- **Risk:** a number can be given to someone else inside the 30-day evidence window, and that person would be banned. An admin can undo it with `set_user_status(..., 'active')`, which restores the account and lifts the number block.
- **Switching it off:** an admin sets `app_settings.ban_linked_accounts` to `false` (packages/db/README.md, "Linked ban"); no migration or deploy. From then on only the number is blocked. Accounts already banned stay banned until reinstated.
Owner: Orchestrator. Revisit: when Abdullah reviews it.

## 2026-12-26 — Count real sends ourselves, and raise Auth's hourly limit only behind a proven hook
Context: Supabase Auth's project-wide hourly SMS limit (30) counts every call to `/auth/v1/otp`, also those our Send SMS hook refuses (measured on v2.199.0). So anyone with the public key could block all real sign-ins for an hour at a time. **This is an engineering choice by Claude, made as part of closing the `/auth/v1/otp` bypass (Phase 2.5, G3). Abdullah has not decided it and can change it.** Decision:
- **Our own limit:** `app_settings.sms_sends_per_hour`, default 30 as before and never above 500, counts only the codes we allow, in the same transaction that uses up the allowance. No setting, no send.
- **Auth's limit:** raised to 1,000,000 an hour, but only behind a proven hook: it is on with our address, the function refused a signed call, and on staging Auth itself refused a direct one (production makes that call only for a number of our own, `SMS_HOOK_PROBE_PHONE`; without one the limit stays 30). In every other case, also after a failure half way, it is 30. On goes hook, proof, limit; off goes limit, hook.
- **Not chosen:** Auth's built-in captcha. Auth would then check the Turnstile token itself. A token works only once, so `/auth/otp` could no longer check it before touching the database, and the staging smoke run, which signs in without a token, would need another way in. Also not chosen: leaving Auth's limit at 30 (keeps the weakness), or raising it without a limit of our own (no ceiling on cost).
- **What remains:** someone who passes Turnstile and stays under the per-number and per-address limits from many addresses can use up our limit with real sends, which blocks sign-in and costs up to that many messages an hour. And if the hook is switched off by hand without lowering Auth's limit first, direct calls can send at our cost until someone notices (docs/runbooks/deploy.md, "Hourly message limit").
Owner: Orchestrator. Revisit: when a message provider account exists.

## 2026-12-26 — The consent gate covers the web app, not direct API calls
Context: acceptance of the terms is checked by the web app (proxy, layouts, pages and server actions). Someone who signs in can also call the database API with their own token and skip those screens.
- **Decision:** leave direct API calls outside the consent gate. RLS and the RPCs still decide what an account may read and write, and paused, banned and deleted accounts are refused there. Nothing is ever recorded as accepted without the person's own call.
- **Also:** the gate's cached "yes" is a signed cookie valid for 120 seconds; without the server key nothing is cached.
- **Not chosen:** checking acceptance in every policy and RPC (a large change to all write paths for someone who is deliberately bypassing their own screen).
Owner: Claude (engineering choice, not Abdullah's). Revisit: when a second client (the Android app) is built, or if counsel requires acceptance to be enforced in the database.

## 2026-12-26 — Smoke sign-ins on staging have a rate limit of their own
Context: the staging key was invalid, so the OTP limiter never counted there. With a working key, the second deploy within an hour failed: each smoke run signs demo user 5 in four times, and `otp_phone` allows five codes an hour (run 51865041857). **An engineering choice by Claude; Abdullah has not decided it and can change it.** Decision, amending 2026-12-21:
- A request with the accepted smoke header (`APP_ENV` exactly `staging`, and the secret) counts towards `otp_smoke`, 60 an hour per number, instead of `otp_ip`, `otp_phone` and `otp_phone_day`. Everyone else's limits are unchanged, on staging too. Production ignores the header.
- **Not chosen:** raising the normal limits on staging (then staging no longer tests what production does), or one shared session for the smoke tests (ten codes a day still stops a busy day of deploys).
- **Risk:** whoever holds the staging secret can ask for more codes there. Staging has no message provider, and the send allowance and hourly send limit still apply.
Owner: Orchestrator. Revisit: when staging gets a message provider.

## 2026-12-26 — A direct sign-in call no longer says that a number is banned
Context: the sign-up hook answered `phone_blocked`, and anyone with the public key can call `/auth/v1/otp`, past Turnstile and our limits. So anyone could look up which numbers are banned. **An engineering choice by Claude; Abdullah has not decided it and can change it.** Decision:
- A blocked number gets the refusal every other new number gets: `signup_closed` while sign-up is closed, and the Send SMS hook's `sms_refused: no_allowance` while it is open. Compared through a real Auth server: status, code and message are equal.
- Our own `/auth/otp` tells the person, after Turnstile and the rate limits. If that check fails, the request goes on and the hook refuses, so no code is sent.
- **What remains:** (1) with sign-up open, a blocked number is refused before the Send SMS function is called, so the answer can come faster (not measured). (2) When every other number gets another answer, a blocked one stands out: Auth's own hourly limit used up, the Send SMS hook off or down, or a public test number (staging and local). (3) Someone who solves Turnstile can still ask `/auth/otp` about a few numbers an hour; that is the price of telling the person. (4) Whether a number has an account can be seen from a direct call, as before.
- **Not chosen:** letting the hook accept blocked numbers and relying on the missing send allowance alone. That would hide (1), but a ban would then depend on the Send SMS hook being on.
Owner: Orchestrator. Revisit: before public sign-up opens in production.

## 2026-12-26 — What was reported is kept as it was, per report, for at most 30 days
Context: evidence was copied only when content was deleted, so a reported host could rewrite the plan before anyone looked. **An engineering choice by Claude; Abdullah has not decided it and can change it.** Decision:
- Every report on a plan or a person stores a copy when it is filed: one per report, because one per plan would let a friend report a harmless version first. Messages can't be edited, so they need none.
- It is deleted when that report closes, and at most 30 days after the report was filed, also while the content is still online. That is never longer than decision 4 of Phase 2.5 allows (30 days after a deletion). The deletion copy keeps its own 30 days.
- The photo of a reported plan can't be overwritten or deleted by the host while a copy names it. Then its files are deleted, unless a plan still uses them.
- **What remains:** a host who removes a photo and checks its old address, or calls the Storage API directly, can notice that it is still there and guess that the plan was reported. A host who asked for an overwriting upload link before the report can use it for up to two hours. The exact meeting point is not copied. Reports that were already open got a copy of the content as it was on the day of the migration.
Owner: Orchestrator. Revisit: when profile photos can be uploaded (they must be copied too), or if reports stay open for weeks.

## 2026-12-26 — Hidden content that is already gone: the author is still told; removed copies are shown as removed
Context: when a host deletes the account, the plan and its chat go. "Hide content" on a reported message from that chat closed the report, but its sender heard nothing. **An engineering choice by Claude; Abdullah has not decided it and can change it.** Decision:
- The author gets the usual "removed" notice once per message or plan, if their account is active. It names the plan from the kept copy and has no plan id, so it opens the notifications list (or My plans), not a missing page. Nobody is told if the author's account is gone too, or if the content was already hidden before.
- A message's kept copy now also holds its plan's title, under the same limit (until the report closes, 30 days at most). The console shows the title only after the copy is opened, because opening is audited; before that it asks the moderator to open the copy first.
- The report card says when a copy has been removed and stops offering it. With the original gone too, only "Dismiss" is offered.
Owner: Orchestrator. Revisit: with the evidence rules above.

## 2026-12-26 — The direct OTP bypass is closed and the CSP is enforced
Closes two earlier entries. (1) DECISIONS 2026-12-21 on calling `/auth/v1/otp` directly: closed in code and live on staging, where every deploy checks it (Phase 2.5, G3). Still on the launch list: the provider account, its Pakistan-only setting, and `SEND_SMS_HOOK=on` in production. (2) The CSP that the 2026-12-22 entry calls report-only is enforced since #82; `CSP_MODE=report-only` is the way back (docs/runbooks/rollback.md).
Owner: Orchestrator.

## 2026-12-26 — Phase 2.5 approved; production setup comes next
Context: the Phase 2.5 gate asked for approval and for the next step. Decision (Abdullah, 2026-12-26, "Approve, then production setup"): Phase 2.5 is approved. Next is Phase 2.6, production setup, before Phase 3. The approval covers writing the plan and the list of accounts only: nothing is paid for or released without Abdullah's approval. Consequences: `docs/phases/phase-2.6.md` is a draft until its decisions (§5B.2) are answered. The seven choices listed in the Phase 2.5 report were not discussed one by one, so they stay Claude's and can still be changed. Owner: Abdullah. Revisit: when Phase 2.6 is approved.

## 2026-12-26 — All of Pakistan can join; WhatsApp codes; production starts on free plans
Context: answers to the draft of Phase 2.6. Decisions (Abdullah, 2026-12-26):
- **Reach:** everyone in Pakistan can join. Peshawar is the focus for ground work only (ambassadors, partners), not a limit in the app. Other countries come later.
- **Sign-in codes go by WhatsApp.** SendPK is an optional backup.
- **Supabase free plan for production**, in the slot freed by pausing `linkedos`. Upgrade when usage grows.
- **Vercel Hobby for production.** Abdullah was told that Vercel's terms allow it only for personal or non-commercial use, and accepts that. Upgrade when users grow.
- **Contact address:** an `amitrixlabs.com` address until a Mahol domain exists; Claude recommends `hello@amitrixlabs.com`.
Consequences: no Supabase backups and possible pausing, so Phase 2.6 plans our own encrypted nightly backup and an alert. WhatsApp codes need a business verified by Meta. Building Phase 2.6 is not approved by this entry. Owner: Abdullah. Revisit: at the upgrade points in docs/phases/phase-2.6.md §5B.2, or before the app earns money (Vercel).

## 2026-12-26 — Free sign-in: Google and a code by e-mail, before and after launch
Context: WhatsApp codes cost money per message and seem to need a business verified by Meta, so sign-in, and with it the launch, depended on a provider. Decision (Abdullah, 2026-12-26 15:12 UTC): "go with free options which is valid after launch also." This replaces "Sign-in codes go by WhatsApp" in the entry above. **How Claude reads it, open to correction:**
- Google first, a one-time code by e-mail second. No passwords. Phone codes stay in the code but are off in production.
- WhatsApp and SMS are an optional later step and no condition for public sign-up.
- Invites go to e-mail addresses. Bans cover the normalised address and the Google account, both hashed.
- Bans get weaker than with phone numbers. Free measures make up for a part of it; the plan lists what stays weaker.
Consequences: `docs/phases/phase-2.6.md` is changed; nothing is built. Free e-mail has a daily cap (Resend: 100). Owner: Abdullah. Revisit: before public sign-up.

## 2026-12-26 — Phase 2.6 building starts
Context: the plan was updated to free sign-in. Decision (Abdullah, 2026-12-26 15:20 UTC): "start". It covers building and staging. It doesn't cover opening accounts, the production Supabase project, production infrastructure, migrations or releases, anything paid, or the Vercel login in front of staging. The open points in §5B.2 go ahead on their recommended defaults, unconfirmed: hosts need an ID checked by hand during the beta (a setting that can be turned off), and the city list includes Azad Kashmir and Gilgit-Baltistan. Owner: Abdullah. Revisit: at the gate.

## 2026-12-26 — Sign-in by Google and e-mail code: choices made while building
- **The page shows only what works.** It reads from Auth and the database which ways are on, so staging keeps its phone form until e-mail and Google are set up there.
- **Codes by e-mail:** 90 a day, 30 of them kept for people with an account, 2,900 a month, counted by UTC day like Resend. All three are settings in the database.
- **"I live in Pakistan"** is required at onboarding and not stored. It is a statement, not a check.
- **No e-mail test accounts on staging:** nobody could read their codes. The smoke test proves the hook with a phone test account instead.
- **Google's script** comes from four listed addresses in the CSP and loads on the sign-in page only.
Owner: Claude. Revisit: R7 (all of Pakistan) for the statement; before public sign-up for the limits.

## 2026-12-26 — E-mail codes have eight digits
Context: Supabase Auth doesn't count wrong tries per code, only calls per connection (300 in 5 minutes with our setting). In the review of #100 one code took 2,550 wrong tries and still worked. With six digits, somebody with 100 connections has about a 46% chance a day to get into one known account.
Decision (Orchestrator): codes by e-mail have eight digits and live 10 minutes. Phone codes stay at six.
Consequences: about 0.6% a day for the same attacker. The code is a little longer to type; the page shows it as 4 + 4 and takes it by paste. Hosted projects need `mailer_otp_length` = 8 and `mailer_otp_exp` = 600 (R1); with another length no code is sent.
Owner: Orchestrator. Revisit: when Auth can limit tries per code, or before public sign-up.

## 2026-12-26 — All of Pakistan: choices made while building the city list
- **208 cities, all open.** District capitals and the larger towns of the 2023 census, plus Azad Kashmir and Gilgit-Baltistan as groups of their own. The groups are for finding a city, not a statement about borders. Towns that aren't listed are spellings of their neighbour, or a request.
- **"Focus" is a label for our ground work.** It puts a city first in the picker and in the ambassador screens. It never limits anyone.
- **A closed city** takes no new residents and no new plans. Its name, its people and its published plans stay. The landing page doesn't advertise plans there; "Plans in other cities" shows them.
- **"My city isn't listed"** never holds up a sign-up: the person picks the nearest city. One request per person, admins only, gone with the account.
- **The city list isn't in the page.** The picker loads it when it opens (`/api/cities`, cached for a minute), so a page costs the same with 4 or 200 cities.
Owner: Claude. Revisit: when an admin sees many requests, or before other countries.

## 2026-12-26 — Follow-ups from the Phase 2.6 reviews
- **The chat filter's six starter words** come from a migration, not the seed, so production has them from the start. A migration runs once: a word that a moderator removes stays removed. Moderators keep the list under **Chat filter** in the admin console.
- **Google accounts don't count for the limit per mailbox**, also when the person asked for a code by e-mail first. Only when Google confirmed that very address; the limit for e-mail accounts is unchanged.
- **Pasted addresses:** of "Ali Khan <ali@x.pk>" the part in the brackets counts. Other brackets and quotes are refused. An apostrophe inside the name stays allowed, because real addresses have one.
- **Hosts who need an ID check** are told on the create page before they write anything, and are only offered "Save draft".
- **Chat:** Supabase Realtime says "subscribed" before it reads the database for the channel (about two seconds on a cold server). Messages from that gap were missing until the re-read every 30 seconds. The room now reads the newest page again when Realtime reports that it is ready.
Owner: Claude. Revisit: the word list, once moderators have seen real reports.

## 2026-12-27 — Unfinished accounts are deleted after 30 days
Context: somebody who signs in once and never fills in the form leaves an address or a number with us for ever.
Decision: a daily job deletes accounts that never finished sign-up, 30 days after they were created.
- **Not while somebody is at it:** a sign-in, a code or an open session in the last 30 days keeps the account.
- **"Never finished"** means that no gender was ever saved. The form saves everything at once and the gender can't be emptied afterwards, so nobody who finished can fall under it, even if they empty their name or city.
- **Never deleted:** staff, suspended or banned accounts, demo and test accounts, and accounts with a plan, a membership, a message, an ID check, or a report by or about them.
- **Same way out as every deletion:** invites, Auth's log and the list for a restore are handled by the same triggers. The job reads Auth's log once per run and not once per account. An account that was never confirmed leaves its rows there until the daily clean-up, at most a day.
- **If one can't be deleted,** the others still are, and the health job reports it from the second day.
- **Known limit:** somebody who calls the API directly (accepts the terms, saves one interest or a gender, or marks their own account as `seed`) keeps an unfinished account. Harmless: only the clean-up misses it.
- **After a restore** the deletion waits 30 days by itself, because a backup holds no sessions.
Consequences: the person can sign up again (with a new invite while sign-up is by invite). The privacy text must name the 30 days.
Owner: Claude. Revisit: if onboarding is ever saved in steps.

## 2026-12-27 — Phase 2.6: staging tested, choices of the day
- **By Abdullah:** hosts need a checked ID during the beta; unfinished accounts are deleted after 30 days; staging's tests of Google, e-mail code and admin are "done and ok".
- **By Claude:** the home button reads "Join Mahol", because it leads to every way of signing in. A robot check that fails is reported to our own log with Cloudflare's code and no address. The phase stays open, without a tag, until the first release and the phone tests are done.
Owner: Abdullah. Revisit: at the gate.
