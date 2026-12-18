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
