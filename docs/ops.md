# Mahol operations: CI/CD, testing, observability, releases, IaC, cost, services

Sections §7–§12 and §16.

## 7. CI/CD automation

### 7.1 Branching and merge policy

Trunk-based. Short-lived branches `p<N>/<workstream>` or `fix/<topic>`. Squash-merge PRs into `main` only when CI is green and (for `supabase/migrations`, `infra/`, `.github/`) CODEOWNERS approval is given. Conventional commit titles (`feat:`, `fix:`, `chore:`, `db:`, `infra:`) so release notes generate automatically.

### 7.2 `ci.yml` (every PR and push to `main`)

| Job | What it does | Fails the PR when |
|---|---|---|
| setup | pnpm install with cache, Turborepo cache | lockfile drift |
| static | ESLint, Prettier check, `tsc --noEmit`, gitleaks, "no service-role key in client bundles" grep | any error |
| unit | Vitest for `packages/*` and `apps/web` | test fail, coverage of `packages/core` < 85% |
| db | `supabase start`; `supabase db reset` (applies all migrations + seed); `supabase test db` (pgTAP); migration lint (no `drop column`/`drop table` without an `-- contract:` marker, §10.3) | any fail |
| build | `next build` with bundle-size check (route budgets, §8.6) | over budget |
| e2e | Playwright against the CI build + local Supabase (smoke on PRs; full suite on `main` and nightly) | any fail |
| infra | `terraform fmt -check`, `validate`, `plan` for staging (comment plan on PR) | invalid |
| security | Dependency review on PRs, CodeQL weekly | High/Critical new vulns |

Target: PR CI ≤ 12 minutes. Run jobs in parallel; e2e shards ×2 if needed.

### 7.3 `deploy-staging.yml` (on merge to `main`)

1. Wait for `ci.yml` success on the merge commit.
2. Apply migrations to staging: `supabase link --project-ref $STAGING_REF && supabase db push` (non-interactive). Deploy Edge Functions.
3. Vercel deploys `main` to the staging domain (Git integration or `vercel deploy --prebuilt` with the staging env).
4. Post-deploy: smoke e2e against staging (5 tests: health, landing, sign-in with test number, discover, plan page), Sentry release finalize, PostHog annotation.
5. On failure: auto-revert the staging web deployment to the previous one and open an issue with logs.

### 7.4 `release.yml` (production; manual)

Trigger: push of tag `v*` (created from `main` by `workflow_dispatch` "Cut release"), using GitHub Environment `production` with **required reviewer: Abdullah**.

1. Verify the tag's commit passed staging smoke tests.
2. **Pre-deploy checks:** pending migrations listed in the job summary; any migration marked `-- contract:` requires the previous release to have been live ≥ 24h (§10.3).
3. Snapshot point: record latest backup id (and on Pro+PITR later, the timestamp) in the summary.
4. Apply migrations to prod (`supabase db push`), deploy Edge Functions.
5. Deploy web to production (Vercel promote of the tested build).
6. Post-deploy smoke against prod (read-only tests + test account), then a 15-minute watch: Sentry error rate and Better Stack checks. If error rate > 2× the 7-day baseline or smoke fails → run the rollback job automatically (web) and page Abdullah (DB is fix-forward, §10.4).
7. Publish GitHub Release with generated notes.

### 7.5 Other workflows

- `infra.yml`: on PRs touching `infra/` → `terraform plan` comment; on merge → `apply` staging automatically, production only via manual approval.
- `nightly.yml`: full e2e on staging, `supabase db diff` drift check (staging vs migrations), dependency audit, broken-link check on public pages, backup-age check.
- `mobile.yml` (P3): see W3.2.

## 8. Testing strategy

### 8.1 The pyramid

| Level | Tool | Scope | Where it runs |
|---|---|---|---|
| Unit | Vitest | `packages/core` rules (plan validation, audience eligibility, reliability formula, time zones), utilities | Every PR |
| Component | Vitest + Testing Library + axe | `packages/ui` components, forms | Every PR |
| Database | pgTAP | Schema, RLS allow/deny per role, SQL functions, concurrency, cron job functions | Every PR |
| Integration | Vitest against local Supabase | Server Actions and route handlers with real DB | Every PR |
| E2E | Playwright (mobile viewport, 4G throttle on perf tests) | User flows in §2.5 | Smoke per PR; full on `main`/nightly |
| Visual | Playwright screenshots (en + ur RTL) for key screens | Layout regressions | Nightly |
| Performance | Lighthouse CI, bundle budgets | Discover, plan page, create | Per PR (budgets), nightly (Lighthouse) |
| Load | k6 | API + DB under weekend peak | Phase 3, then before each city launch |
| Security | `/security-review`, CodeQL, dependency review, gitleaks | Diffs and repo | Per phase / weekly / per PR |

### 8.2 Rules for agents writing tests

Every bug fix ships with a test that fails before the fix. No `test.skip` on `main` without an issue link. Tests use factories (`e2e/fixtures`, `supabase/tests/helpers`) not hand-built rows. E2E tests create their own data and clean up; they never depend on order.

### 8.3 RLS test matrix (must exist for every table)

Roles: `anon`, `user_male`, `user_female`, `owner`, `host`, `approved_member`, `blocked_user`, `moderator`, `admin`. For each table: select/insert/update/delete × role → expected allow/deny. Audience and `hide_from_men` cases are mandatory.

### 8.4 Test data

`seed.sql` (local/staging only): all cities from the migrations (demo data in Islamabad, Lahore and Peshawar), 6 categories, 40 users (mixed genders, some verified hosts, an admin, an ambassador), 60 plans across categories/audiences/dates. A `scripts/seed-scale.ts` generates 100k plans / 200k memberships for performance tests (never on prod).

### 8.5 Load profiles (k6)

- **Smoke:** 20 VUs, 5 min, all core endpoints.
- **Launch weekend:** ramp to 500 concurrent users across 3 cities; mix: 60% discover/plan views, 15% join requests, 10% chat sends, 10% notifications, 5% plan creation. Include a "hot plan" scenario: 300 users try to join one 10-spot plan within 60 seconds (capacity must hold).
- Pass criteria = SLOs in §9.1.

### 8.6 Performance budgets

Initial JS (gzip, measured on the production build by `e2e/specs/bundle-budget.spec.ts`; the same numbers are in `docs/design.md` §2.7.4): the landing shell `/` ≤ 150 KB; `/sign-in`, `/discover` and `/p/[id]` ≤ 170 KB, as hard budgets. The signed-in routes (`/plans`, `/profile`, `/create`, `/p/[id]/chat`, `/notifications`, `/crews`, `/settings/safety`, `/verify`; `/onboarding` once measured) may not grow past their measured size (a ratchet); all are under the 200 KB Phase 2 target since W2.7 (`/create` 188 KB, `/profile` 188 KB, chat 193 KB). LCP < 2.5s and INP < 200ms on mobile 4G emulation, images ≤ 150 KB, plan page TTFB < 600 ms from Pakistan (measure with Better Stack checks from the nearest region).

## 9. Monitoring and observability

### 9.1 SLOs (MVP)

| SLI | SLO |
|---|---|
| Availability of plan page + discover (Better Stack checks) | 99.5% monthly |
| Join request success (non-4xx errors / total) | 99% |
| p95 server response for discover/plan API | < 800 ms |
| Chat message delivery (sent → visible to others) | p95 < 3 s |
| Reminder notifications sent on time (± 5 min) | 98% |
| OTP success rate (verified / requested) | ≥ 85% (drop signals SMS provider issue) |

### 9.2 Signals and where they live

| Signal | Source → Destination | MVP | Later |
|---|---|---|---|
| Errors and traces | Sentry (web, server, edge, mobile), release = SHA | ✅ P1 | Performance tracing sampled at 10% |
| Product analytics | PostHog events (§13), no PII in properties | ✅ P1 | Warehouse export |
| Uptime and synthetic checks | Better Stack monitors + status page | ✅ P1 | Multi-step synthetic (sign-in → join) |
| App logs | Structured JSON (`level`, `msg`, `request_id`, `user_id_hash`, `route`, `duration_ms`) → Vercel logs; Supabase logs in dashboard | ✅ P1 | Vercel + Supabase log drains → Better Stack Logs (Supabase log drains are available on Pro) |
| DB health | Supabase reports (CPU, memory, connections, slow queries via `pg_stat_statements`) | ✅ P1 (manual weekly look) | Exported metrics + alerts via Prometheus endpoint/Grafana |
| Job health | pg_cron run history table + daily "jobs ran" check | P2 | Queue metrics |
| Business health | PostHog dashboards: live plans per city/category, funnel, second-plan rate, show-up rate | P3 | Weekly auto-report to WhatsApp/Slack via n8n |
| Tracing | — | — | OpenTelemetry across web → DB → functions |

### 9.3 Alerts (route to Abdullah; email + push via Better Stack; phone call for P1 severity)

| Alert | Condition | Severity |
|---|---|---|
| Site down | Health or plan page check fails 2× from 2 regions | P1 (call) |
| Error spike | Sentry: new issue in prod with > 20 events/10 min, or error rate > 2× baseline | P1 |
| Deploy watch failure | `release.yml` post-deploy check fails | P1 |
| OTP failure | OTP success < 70% over 30 min | P1 |
| DB pressure | CPU > 80% 10 min, connections > 80% of pool, disk > 80% | P2 |
| Notification failures | push failure rate > 5% over 1h | P2 |
| Cron missed | reminder job didn't run in last 20 min | P2 |
| Moderation backlog | open reports older than 24h | P3 (daily digest) |
| Cost | Vercel/Supabase usage > 80% of plan or budget | P3 |

Every alert links to a runbook section in `docs/runbooks/`.

### 9.4 Incident process (lightweight)

Acknowledge in Better Stack → check status page → follow runbook → mitigate (rollback/flag off) → write a 10-line post-incident note in `docs/incidents/YYYY-MM-DD-<slug>.md` within 48h (what happened, impact, root cause, fixes).

## 10. Release reliability

### 10.1 Principles

Small, frequent, reversible releases. Every release is: tested on staging, guarded by flags when user-visible, watched after deploy, and roll-back-able in < 5 minutes for the app layer.

### 10.2 Preview and staging

Every PR gets a Vercel preview URL (linked in the PR) using the staging database (read/write test data). Database changes are tested in CI on a fresh local Supabase. Later (when budget allows), switch to Supabase Branching so each PR gets its own database branch built from migrations; make the Supabase check a required status.

### 10.3 Migrations: expand → migrate → contract

- **Forward-only.** No down migrations. Each migration runs in a transaction (no `create index concurrently` in branch-applied migrations; for large tables in prod, use a separate manual migration documented in the runbook).
- **Expand/contract for any breaking change:** release 1 adds new column/table and writes both; backfill in batches; release 2 switches reads; release 3 (≥ 24h later) drops old with a `-- contract:` header. CI blocks drops without the marker.
- **Backward compatible by default:** the previous app version must keep working on the new schema, so app rollback never needs a DB rollback.
- Migrations are reviewed by Abdullah (CODEOWNERS) and by the `reviewer` agent for locking risks (no long `ACCESS EXCLUSIVE` locks on hot tables).

### 10.4 Rollback

| Layer | How | Time |
|---|---|---|
| Web (Vercel) | Promote previous production deployment (`vercel rollback` / dashboard); `release.yml` rollback job does it automatically on failed watch | < 2 min |
| Feature | Turn off the PostHog flag | < 1 min |
| Edge Functions | Redeploy previous tag via `release.yml` rollback input | < 5 min |
| Database | Fix-forward migration. Data corruption: restore from backup into a new project and repoint (runbook), or PITR once enabled | 30–120 min |
| Mobile JS | Republish previous EAS Update to the production channel | < 10 min |
| Mobile binary | Halt staged rollout in Play Console; ship hotfix | hours |

### 10.5 Feature flags (PostHog)

Rules: every user-visible feature that isn't trivial ships behind a flag; flags are evaluated server-side for access control-adjacent features; each flag has an owner and a removal date in `docs/DECISIONS.md`; remove flags within 2 releases after 100% rollout. Planned flags: `public_signup` (per city), `category_<slug>`, `chat`, `crews`, `family_share`, `mixed_plans`, `ramadan_mode`, `payments` (later).

### 10.6 Release checklist (in `release.yml` summary)

CI green on tag · staging smoke green · migrations reviewed · flags set · on-call (Abdullah) available for 30 min · rollback target noted.

## 11. Infrastructure as code and scaling path

### 11.1 Terraform layout (MVP)

```
infra/
  modules/
    supabase_project/   # project, region ap-south-1, auth settings (phone, Twilio), API settings
    vercel_project/     # project, git repo link, env vars per environment, domains, function region bom1
    dns/                # Cloudflare zone records for <DOMAIN>, staging.<DOMAIN>
    monitoring/         # Better Stack monitors + status page; Sentry projects (if provider used)
    github/             # repo settings, branch protection, environments, environment secrets
  envs/
    staging/main.tf
    production/main.tf
```

State in HCP Terraform (free tier) workspaces `mahol-staging`, `mahol-production`. Secrets are Terraform variables set in the workspace, never committed. Anything a provider can't manage (e.g. some Supabase settings, Twilio, PostHog project) is documented in `infra/MANUAL.md` with exact steps, so the whole stack is reproducible.

**MVP scope:** Supabase projects + core settings, Vercel project + env vars + domains, DNS, Better Stack monitors, GitHub environments/branch protection. **Later:** Sentry/PostHog as code, Upstash, AWS resources (11.2).

### 11.2 Scaling stages (planned now, built when metrics say so)

| Stage | Trigger | Changes |
|---|---|---|
| 0 — MVP | ≤ 10k MAU, 3 cities | Vercel Pro + Supabase Pro (small compute). Supavisor pooling. ISR for public plan pages. |
| 1 — Growth | 10k–100k MAU or DB CPU > 60% at peak | Bigger Supabase compute; read replica for discover queries; enable PITR; Upstash Redis cache for hot discover lists; move notifications/reminders to Supabase Queues (pgmq) + workers; log drains + OpenTelemetry; Supabase Branching per PR; Turborepo remote cache. |
| 2 — Scale | 100k+ MAU, more cities, payments | Split chat to a dedicated realtime service if Supabase Realtime limits bind; background workers on AWS (ECS Fargate or Lambda) managed in Terraform; search service (Postgres FTS → Meilisearch/Typesense) for discover; CDN image service; payments service isolated (PCI scope minimised by using provider-hosted checkout); multi-environment data warehouse (PostHog export → BigQuery) for analytics. |
| 3 — Large | Multi-country or heavy traffic | Evaluate self-managed Postgres (RDS/Aurora) only if Supabase cost/limits justify; regional read replicas; event bus. |

Rule: don't build a stage before its trigger. Revisit at each monthly review with real numbers.

## 12. Cost guardrails (MVP, approximate; verify current pricing before buying)

Vercel Pro (~USD 20/member/mo; Hobby is non-commercial), Supabase Pro (~USD 25/mo per org plus compute for 2 projects; staging can use the smallest compute), Sentry/PostHog/Better Stack free tiers, HCP Terraform free tier, Twilio Verify per verification (largest variable cost; watch OTP abuse), Upstash free tier, Expo EAS free tier for low build volume, Google Play one-time developer fee. The Orchestrator lists any new paid resource in the phase report under "Cost and usage".

## 16. Connecting to services (Claude Code does the setup)

### 16.1 Principle

Claude Code connects to every service directly, through the service's **CLI** and, where one exists, its **MCP server**, and does the setup itself: creating projects, environment variables, workflows, monitors, flags and dashboards, and writing the matching Terraform (§11). Abdullah only does what a machine can't: create an account, accept billing, approve an OAuth login, or type a key into the service's own secret prompt. **Secrets are never pasted into chat or committed.**

### 16.2 Services

| Service | How Claude Code connects | What Claude Code sets up itself | What only Abdullah does (once) | Guardrail |
|---|---|---|---|---|
| GitHub | `gh` CLI; GitHub MCP | Repo settings, branch protection, environments, workflows, PRs, secret *names* | Create the `mahol` repo (or let `gh` do it after login), run `gh auth login`, set secret values via `gh secret set` (prompts) | No pushes to `main`; production environment needs his approval |
| Vercel | `vercel` CLI; Vercel MCP (`https://mcp.vercel.com`); Terraform provider | Project, Git link, env vars per environment, domains, preview settings, region | `vercel login` (OAuth), pick team, Pro plan for production | Production deploys only via `release.yml` |
| Supabase | `supabase` CLI; Supabase MCP (`https://mcp.supabase.com/mcp`) scoped to the **staging** project | Staging/prod projects (CLI or Terraform), auth settings, storage buckets, migrations to local/staging, Edge Functions, types | `supabase login` (OAuth), org on Pro plan, approve MCP OAuth | MCP never connected to production (Supabase advises against it); prod migrations only via `release.yml` |
| Twilio (OTP) | Twilio CLI / API | Verify service config, test numbers, Supabase phone provider settings | Create account, add billing, put Account SID / Auth Token / Verify SID into the secret stores | Spend alert in Twilio; Geo Permissions = the countries enabled in `allowed_phone_countries` (Pakistan only today); Auth hooks per `docs/runbooks/deploy.md` "Auth hooks" |
| Sentry | `sentry-cli`; Sentry MCP (`mcp.sentry.dev`) | Projects (web, edge, mobile), DSNs into env vars, release + source maps, alert rules (§9.3) | Create org, approve OAuth / create auth token | — |
| PostHog | PostHog API (personal API key) or its MCP server if available | Project settings, feature flags (§10.5), dashboards (§13), annotations | Create project, generate personal API key | Session replay off |
| Better Stack | API / Terraform provider | Monitors, status page, on-call policy (§9.3) | Create account, API token, add his phone for calls | — |
| HCP Terraform | `terraform login` | Workspaces, variables (non-secret) | Create org, approve login, enter secret variables in the workspace UI | No `terraform apply` on production from a session |
| Cloudflare (DNS, Turnstile) | API token | DNS records, Turnstile site keys | Buy/point the domain, create a scoped API token | — |
| Upstash (P2) | API | Redis database for rate limits | Create account, token | — |
| Expo / EAS (P3) | `eas` CLI | Project, build profiles, update channels, submit config | `eas login`; create Google Play developer account and the service-account JSON for submissions | Store releases need his approval |

### 16.3 "Enable when required": the service check

At the start of each phase (§0.3 step 4) the Orchestrator:

1. Lists the services the phase needs: **P1** GitHub, Vercel, Supabase, Twilio, Sentry, PostHog, Better Stack, HCP Terraform, domain/Cloudflare · **P2** Upstash, Cloudflare Turnstile (VAPID keys it generates itself) · **P3** Expo/EAS, Google Play Console.
2. Tests each connection (e.g. `gh auth status`, `vercel whoami`, `supabase projects list`, MCP tool list).
3. Sends Abdullah **one** message with every missing item, in this form, and keeps working on tasks that don't need them:

```
ENABLE REQUEST — Phase <N>
1. <Service>: <why it's needed now>
   Do: <exact command or console link>   (e.g. run `vercel login`)
   Secret (if any): run `<command that prompts for it>`; it goes to <store>, named <NAME>
   After that I will: <what Claude Code sets up>
2. ...
```

4. After Abdullah confirms, re-tests the connections and continues. Anything still missing goes in the phase report under "Needs from Abdullah".

### 16.4 MCP configuration (`.mcp.json`, committed, no secrets)

```json
{
  "mcpServers": {
    "github":   { "type": "http", "url": "https://api.githubcopilot.com/mcp" },
    "vercel":   { "type": "http", "url": "https://mcp.vercel.com" },
    "supabase": { "type": "http", "url": "https://mcp.supabase.com/mcp?project_ref=<STAGING_REF>" },
    "sentry":   { "type": "http", "url": "https://mcp.sentry.dev/mcp" }
  }
}
```

Each server signs in with OAuth the first time (`/mcp` in Claude Code). Check the URLs against each vendor's docs when setting up; they change. Add PostHog or others the same way if they offer an MCP server.
