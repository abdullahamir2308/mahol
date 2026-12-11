# Mahol Phase 1

Read with `docs/orchestration.md`. Other docs only where a workstream names a §.

## How to read this file

Each phase lists **workstreams** (W1…Wn). A workstream is the unit the Orchestrator hands to one subagent. Each has: the agent type (`.claude/agents/`), the paths it owns, the § it must read, the task prompt to send (copy it, fill `<…>`), and its acceptance criteria. The Orchestrator may merge or split workstreams using §0.4, but must keep every acceptance criterion.

Every task prompt is sent with this standard footer (`docs/orchestration.md` §0.7):

> Work only inside the paths you own. Branch `p<N>/<workstream>`; open one PR to `main` using the PR template; CI must be green. Write tests for everything you add. Don't add dependencies outside §3.2 without saying why in the PR. Return ≤ 25 lines: PR link, what changed, tests added, anything blocked or skipped, follow-ups.

## 4. Phase 1 — Foundation and the core loop

**Goal:** a deployed, observable, tested walking skeleton where a user can sign up with phone OTP, discover plans in their city, create a plan, request to join, and the host can approve, on staging and (invite-only) production.

**Target window:** ~1 week of agent time. **Expected agents:** Wave 1 = 3, Wave 2 = 3–4, Wave 3 = 1–2.

### Wave 1 (contracts and platform; no dependencies)

**W1.1 Platform and repo foundation** · agent `platform-engineer` · owns `/` root configs, `.github/`, `infra/`, `packages/config/`, `docs/runbooks/`
Read: §3.2, §3.3, §3.6, §7, §10, §11.
> Set up the Mahol monorepo per §3.3 with pnpm + Turborepo, strict TypeScript, ESLint/Prettier shared config in `packages/config`, and a minimal `apps/web` Next.js app that renders "Mahol" and a `/api/health` route returning version + commit SHA. Create the CI workflow (`ci.yml`) per §7.2 (install with cache, lint, typecheck, unit tests, `supabase start` + `supabase test db`, build, Playwright smoke). Add `deploy-staging.yml` and `release.yml` skeletons per §7.3–7.4 with GitHub Environments `staging` and `production` (production requires reviewer). Write Terraform in `infra/` per §11.1 for: two Supabase projects (staging, prod) in ap-south-1, one Vercel project with env vars per environment, and Better Stack monitors for `/api/health` (staging + prod). Use variables for every secret; don't apply anything. Add `docs/runbooks/deploy.md`, `rollback.md`, `restore.md`, `incident.md` (skeletons with the steps from §10). Add CODEOWNERS (Abdullah on `supabase/migrations`, `infra/`, `.github/`), PR template, branch protection as Terraform (github provider) or documented manual steps. Add Dependabot/Renovate config and a gitleaks step.

Acceptance: `pnpm i && pnpm lint && pnpm typecheck && pnpm test && pnpm build` pass locally and in CI; `terraform validate` and `terraform plan` (with dummy vars) succeed in CI; runbooks exist; health route returns SHA.

**W1.2 Database schema v1 and security** · agent `db-engineer` (opus) · owns `supabase/`, `packages/db/`
Read: §3.4, §3.5, §8.3.
> Create Supabase migrations for P1 tables in §3.4 (`cities`, `categories`, `interests`, `profiles`, `user_interests`, `plans`, `plan_members`, private meeting-point access) with PostGIS enabled, enums, indexes for discover queries (city_id, category_id, starts_at, status, audience), `updated_at` triggers, and a trigger creating a `profiles` row on `auth.users` insert. Write RLS for every table and the `public_profiles` view honouring `hide_from_men` and `photo_visibility`. Write SQL functions `join_plan`, `decide_request`, `cancel_membership`, `promote_waitlist` with row locking so capacity can't be exceeded, and audience/gender + status checks. Write pgTAP tests: every RLS policy (allowed and denied cases for owner, other male user, other female user, anon, admin), audience visibility rules, capacity under concurrency (simulate parallel joins), waitlist promotion. Seed `cities` (Peshawar, Lahore, Islamabad, + Rawalpindi inactive) and the six day-1 `categories` with Urdu names; demo data only in `seed.sql` for local/staging. Generate types into `packages/db` and add typed helpers for discover and plan detail queries.

Acceptance: `supabase db reset && supabase test db` green; a women-only plan is invisible to a male user through tables, views and RPC (tested); 50 concurrent `join_plan` calls on a 10-spot plan yield exactly 10 approved (or requested) and the rest waitlisted; types generated and compile.

**W1.3 Design system and app shell** · agent `ui-engineer` · owns `packages/ui/`, `packages/i18n/`, `apps/web/app/(shell)` layout files, Storybook/Ladle config
Read: §2 entirely.
> Implement the design tokens from docs/design.md §2.2 in `packages/ui/tokens.ts` and the Tailwind preset; load the brand font (Outfit until the designer's font arrives) and Noto Naskh Arabic for `ur` with `next/font`, subset, `display: swap`. Build the P1 components from §2.3 (Button, IconButton, Input, PhoneInput, OtpInput, Select, Chip/ChipGroup, Badge, PlanCard, SpotsMeter, AvatarStack, Sheet, Dialog, Tabs, BottomNav, EmptyState, Skeleton, Toast, DateTimePicker, CostSplit) with stories covering default, loading, empty, error, RTL and long text. Set up next-intl with `en` and `ur` catalogs and RTL switching via `dir`. Build the app shell: mobile-first layout, bottom nav (Discover, My plans, +, Notifications placeholder, Profile), PWA manifest and icons from `brand/` (dark app icon, maskable 192/512, favicon), the six-dot loading indicator, service worker with offline shell. Accessibility: axe checks in component tests.

Acceptance: stories render; axe reports no serious violations; RTL screenshots look right for PlanCard and forms; initial JS for the shell route ≤ 150 KB gzipped.

### Wave 2 (features on top of Wave 1; start after Wave 1 PRs are merged)

**W1.4 Auth and onboarding** · agent `web-engineer` (opus) · owns `apps/web/app/(auth)`, `apps/web/app/onboarding`, `apps/web/lib/auth*`, middleware
Read: §1.3, §2.4 S1–S3, §2.5 flow 3, §3.5.
> Implement phone OTP sign-in with Supabase Auth (Twilio Verify in staging/prod; test OTP numbers locally and in CI), session handling with `@supabase/ssr`, and middleware that sends unauthenticated users to sign-in while **preserving the return URL** (deep link from a shared plan must come back to that plan). Build S1 landing, S2 sign-in (resend timer, errors, rate-limit message), S3 onboarding (first name, last initial, gender, 18+ confirmation, city, ≥ 3 interests, language) with zod schemas from `packages/core`. Write Playwright tests: new user signs up via shared plan link and lands back on that plan; returning user signs in; under-18 is blocked.

Acceptance: e2e green; no service-role key in any client bundle (CI grep check); OTP errors are human-readable in English and Urdu.

**W1.5 Discover and plan page** · agent `web-engineer` · owns `apps/web/app/(app)/discover`, `apps/web/app/p/[id]`, `apps/web/app/api/og`
Read: §2.4 S4–S5, §2.5 flows 1 and 3, §3.1.
> Build S4 Discover: city switcher (default from profile), category chips, "This weekend" / "Next week" / date filter, paginated plan cards (cursor pagination), skeletons, empty state with "Host a plan". Build S5 public plan page at `/p/[id]` rendered server-side, readable logged out (only public fields), with dynamic OG image (`/api/og`) showing activity, date, area and "N spots left", and share actions (WhatsApp deep link first, copy link). Join/Request button calls `join_plan` (sign-in first if needed). Members see exact meeting point and maps link. Respect audience rules (a male user opening a women-only link sees a neutral "This plan isn't available" page, not plan details).

Acceptance: plan page LCP < 2.5s on Playwright mobile emulation with 4G throttling against staging; WhatsApp-style OG preview validated by fetching meta tags in a test; audience e2e test passes.

**W1.6 Create plan, requests, my plans, basic profile** · agent `web-engineer` · owns `apps/web/app/(app)/create`, `apps/web/app/(app)/plans`, `apps/web/app/(app)/profile`, `packages/core/plans*`
Read: §2.4 S6–S9, §2.5 flow 2, §3.4.
> Build S6 create/edit stepper with validation (start in the future, capacity 2–50, multi-day needs end date, cost ≥ 0, women-only only hostable by female users, family allowed for all), drafts, publish, and share sheet after publish. Build S7 request management (approve/decline, capacity warnings, waitlist view) using `decide_request`. Build S8 My plans (Hosting / Going / Past) and S9 basic profile (self edit + public view via `public_profiles`). Unit-test the business rules in `packages/core`; Playwright: host creates plan → second user requests → host approves → member sees meeting point.

Acceptance: e2e golden path green; rules have ≥ 90% line coverage in `packages/core`.

**W1.7 Observability baseline** · agent `platform-engineer` · owns `apps/web/instrumentation*`, `apps/web/lib/analytics*`, `infra/modules/monitoring`, `docs/runbooks/oncall.md`
Read: §9, §13.
> Wire Sentry (client, server, edge; source maps uploaded in CI; release = git SHA; environment tag), PostHog (events in §13 P1 list, server-side flag client, session replay disabled, PII-free properties), structured JSON logging helper with request id, and Better Stack monitors (health, plan page, sign-in page) for staging and prod. Add the alert rules in §9.3 that apply to P1. Document on-call basics.

Acceptance: a thrown test error appears in Sentry staging with readable stack; `plan_created` event visible in PostHog staging; uptime monitors green.

### Wave 3 (integration and verification)

**W1.8 Phase 1 QA and hardening** · agent `qa-engineer` + `reviewer` (read-only) · owns `e2e/`, fixes via small PRs
> Run the full e2e suite against staging, add missing tests for §2.5 flows 1–3, run Lighthouse CI on Discover and plan page (mobile), check bundle budgets, run the reviewer over auth, RLS and migrations PRs, and open fix PRs for anything failing. Produce a defect list for the Orchestrator.

### Phase 1 Definition of Done

- [ ] All P1 rows of §1.4 work on **staging** end to end.
- [ ] CI on `main` green: lint, typecheck, unit, pgTAP, build, e2e smoke; average CI time ≤ 12 min.
- [ ] RLS: every P1 table has allow + deny tests; audience and privacy rules proven by tests.
- [ ] Capacity concurrency test passes.
- [ ] Production stack exists via Terraform (applied by Abdullah or CI with approval), deployed once via `release.yml`, invite-only behind a PostHog flag `public_signup` (off).
- [ ] Sentry, PostHog, Better Stack receiving data from staging and prod.
- [ ] Lighthouse mobile performance ≥ 85 on Discover and plan page (staging).
- [ ] Runbooks: deploy, rollback, restore, incident exist and the rollback steps were rehearsed once on staging.
- [ ] `docs/STATE.md`, `docs/DECISIONS.md`, phase report written; tag `phase-1-complete`.
- [ ] **Gate (§0.5).**
