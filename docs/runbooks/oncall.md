# Runbook: on-call and observability

Implements docs/ops.md §9 (signals and alerts) and §10.5 (feature flags). Phase 1, workstream W1.7. What to do during an incident: `incident.md`. Deploy, rollback, restore: `deploy.md`, `rollback.md`, `restore.md`.

Sentry, PostHog and Better Stack accounts do not exist yet. Everything below is built so that **a missing key switches the service off** (no errors, no network calls): no Sentry DSN means no Sentry, no PostHog key means no analytics and every flag returns its safe default. Connecting an account is configuration only, in the order given in "Connect the services".

## On-call basics

- **Who:** Abdullah, the only person on call at the MVP. The escalation policy lives in Better Stack. Every monitor sends email and push; the production health and plan page monitors also **call**. The call needs a verified phone number on the account (`infra/MANUAL.md`).
- **Severity:** P1 users cannot use the product or data is at risk, act now. P2 degraded, act within hours. P3 daily digest, act within days. Same scale as `incident.md`.
- **First five minutes of any alert:**
  1. Acknowledge it in Better Stack so the escalation stops.
  2. `curl -i https://<DOMAIN>/api/health`. The `commit` field is the deployed git SHA; Sentry's release is the same SHA.
  3. Did a release just go out? Compare `commit` with the last run of `release.yml` or `deploy-staging.yml`.
  4. Mitigate first (flag off in PostHog, or roll back web: `rollback.md`), diagnose second.
  5. Write the 10-line note within 48 hours (`incident.md`).
- **Before a release:** be reachable for 30 minutes after it (§10.6).

## Where each signal lives

| Signal | Where | Look here for |
|---|---|---|
| Errors | Sentry, one project for the web app, filter by **environment** (`staging`, `production`) | issue, release (commit SHA), readable stack (source maps), tags `request_id` and `route`, breadcrumbs |
| Product analytics, flags | PostHog, one project per environment | events from docs/00-overview.md §13, the flag `public_signup`, funnels |
| Uptime | Better Stack monitors `Mahol <env> health`, `... plan page`, `... sign-in page` | down or up, response time, incident timeline |
| App logs | Vercel project, Logs. One JSON object per line | search a `request_id` to follow one request |
| Database | Supabase dashboard, Reports and Logs | CPU, connections, slow queries (a weekly manual look, §9.2) |
| Which build is live | `GET /api/health` and the Vercel deployment list | `commit`, `version` |

A log line looks like this (the PII scrubber removes phone numbers and emails from every field):

```json
{"ts":"2026-12-12T09:30:01.120Z","level":"info","msg":"request","request_id":"9ff1ba59-13b0-4226-b1b0-6984e95f92d6","route":"/api/health","method":"GET","status":200,"duration_ms":3}
```

Fields: `ts`, `level`, `msg`, `request_id`, `route`, `user_id_hash` (when a user is bound), `duration_ms`, plus the call's own fields. Set `LOG_LEVEL` (`debug`, `info`, `warn`, `error`, `silent`) to change what is written.

## Alert to action

Rows are the P1 alerts of docs/ops.md §9.3, plus the one P2 monitor Phase 1 adds. Each links to the step-by-step in `incident.md`.

| Alert | Raised by | How it reaches you | Severity | Do this |
|---|---|---|---|---|
| Site down | Better Stack `health` or `plan page` monitor fails twice from two regions (`eu`, `as`) | email, push, **phone call** (production) | P1 | `incident.md#site-down-p1` |
| Error spike | Sentry alerts `[production] error spike` (an issue over 20 events in 15 minutes) and `[production] error rate above 2x the 7-day baseline` | email | P1 | `incident.md#error-spike-p1` |
| Deploy watch failure | `release.yml` post-deploy check fails; it rolls web back and opens an issue labelled `P1` | GitHub issue | P1 | `incident.md#deploy-watch-failure-p1` |
| OTP failure | PostHog insight (success under 70% over 30 minutes), set up by hand, see "OTP alert" | PostHog email | P1 | `incident.md#otp-failure-p1` |
| Sign-in page down | Better Stack `sign-in page` monitor | email, push (no call) | P2 | check Supabase Auth status and the latest deploy; `incident.md#otp-failure-p1` if SMS |
| DB pressure, notification failures, cron missed | not wired in Phase 1 (P2 features) | weekly manual look at Supabase Reports | P2 | `incident.md#db-pressure-p2` |

Why sign-in does not call: §9.3 makes only the health and plan page checks P1. To change it, set `sign_in_alert_by_call = true` in `infra/modules/monitoring`.

Sentry's windows are 1m, 5m, 15m, 1h, 1d, 1w, 30d. There is no 10 minute option, so the "20 events in 10 minutes" of §9.3 is 20 events in 15 minutes: a wider window fires at least as often, never less.

### OTP alert (manual, PostHog)

OTP success is `otp_verified` divided by `otp_requested`. In PostHog (production project) create a Trends insight with formula `B / A * 100` (A = `otp_requested`, B = `otp_verified`, totals, last 30 minutes) and an alert "below 70" that emails Abdullah. UNVERIFIED until PostHog exists: if the plan cannot alert on that insight, read the funnel by hand during the 15-minute release watch. At low traffic the ratio is noisy; ignore it under about 10 requests.

## Request ids (for the auth workstream)

`apps/web/lib/log` reads `x-request-id` from the incoming request and makes one when it is missing, so logs are correlated per handler today. There is **no `middleware.ts` from W1.7** (the auth workstream owns it; Next 16 also accepts the file as `proxy.ts`, the same code works in either). To correlate across middleware, set the header there:

```ts
// middleware.ts: add to the existing function, for every response it returns (redirects too)
const incoming = request.headers.get("x-request-id");
const requestId =
  incoming && /^[A-Za-z0-9._-]{8,128}$/.test(incoming) ? incoming : crypto.randomUUID();
const headers = new Headers(request.headers);
headers.set("x-request-id", requestId); // handlers and server actions read it from the request
const response = NextResponse.next({ request: { headers } });
response.headers.set("x-request-id", requestId); // the browser and support can quote it
return response;
```

Ids that do not match the pattern are replaced, so nobody can inject text into a log line. Use the same two `headers.set` calls on a `NextResponse.redirect(...)`.

## Environment variables and secrets

Everything is optional. "If missing" is what the app or pipeline does without it.

### App runtime (Vercel environment variables, set by Terraform from the root variables)

| Name | Secret | Purpose | If missing |
|---|---|---|---|
| `APP_ENV` | no | `staging` or `production`; server side environment tag (already set by Terraform) | environment `development` |
| `NEXT_PUBLIC_APP_ENV` | no | the same value for the browser | environment `development` |
| `NEXT_PUBLIC_SENTRY_DSN` | no, public by design | turns Sentry on (browser, server, edge) | Sentry fully off |
| `NEXT_PUBLIC_SENTRY_SAMPLE_RATE` | no | share of errors sent, 0 to 1 | `1` |
| `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` | no | tracing, 0 to 1. Above 0 ships the tracing code (needs a rebuild) | `0` (errors only, §9.2) |
| `NEXT_PUBLIC_POSTHOG_KEY` | no, public by design | PostHog project key (`phc_...`); one project per environment | analytics and flags off, flags return defaults |
| `NEXT_PUBLIC_POSTHOG_HOST` | no | ingest host, for example `https://eu.i.posthog.com` | `https://us.i.posthog.com` |
| `GIT_COMMIT_SHA`, `VERCEL_GIT_COMMIT_SHA`, `SENTRY_RELEASE` | no | release name (the git SHA). The deploy workflows set the first one | Sentry events carry no release; `/api/health` reports `dev` |
| `LOG_LEVEL` | no | log threshold | `info` |
| `LOG_HASH_SALT` | **yes** (optional) | salt for `user_id_hash` in logs | unsalted hash |
| `ENABLE_DEBUG_ROUTES` | no | `true` enables `/api/debug/*`. Temporary, staging only, see "Verify the wiring". Ignored in production | routes answer 404 |
| `FLAG_OVERRIDES` | no | JSON such as `{"public_signup":true}` for local development, CI and e2e. **Ignored in production** | none |

`NEXT_PUBLIC_*` values are inlined **at build time**: after changing one, redeploy (a new build), a restart is not enough.

### Build and CI (GitHub Environments `staging` and `production`)

| Name | Kind | Purpose | If missing |
|---|---|---|---|
| `SENTRY_AUTH_TOKEN` | **secret** | Sentry organisation auth token (scopes `project:releases`, `org:read`) used only by the build step that uploads source maps | upload skipped with a notice, deploy continues |
| `SENTRY_ORG` | variable | Sentry organisation slug | same |
| `SENTRY_PROJECT` | variable | Sentry project slug | same |

Set them with the `gh` prompt, never by pasting a value into chat: `gh secret set SENTRY_AUTH_TOKEN --env staging`, `gh variable set SENTRY_ORG --env staging`.

### Terraform variables (HCP workspaces `mahol-staging`, `mahol-production`)

`sentry_dsn`, `sentry_organization`, `sentry_project`, `sentry_ci_auth_token` (sensitive, becomes `SENTRY_AUTH_TOKEN`), `posthog_key`, `posthog_host`, `canary_plan_id`, `sign_in_path` (default `/sign-in`), and the existing `betterstack_api_token`. All default to null except `sign_in_path`. The extra workspace `mahol-sentry` (`infra/sentry`) takes `sentry_auth_token` (sensitive), `sentry_organization`, `sentry_project`, `sentry_alert_user_id`.

## Connect the services

Do these once the accounts exist. Use each service's own login prompt; never paste tokens into chat (`docs/ops.md` §16).

1. **Sentry.** Create the organisation and one Next.js project. Copy the DSN (Project Settings, Client Keys). Create an organisation auth token for CI. Set `SENTRY_AUTH_TOKEN` (secret), `SENTRY_ORG`, `SENTRY_PROJECT` in both GitHub Environments. Set `sentry_dsn`, `sentry_organization`, `sentry_project`, `sentry_ci_auth_token` in both HCP workspaces, apply staging then production, then **redeploy** (the DSN is inlined at build). Then the alert rules, below.
2. **PostHog.** Create two projects, `mahol-staging` and `mahol-production`, in the same region. Copy each project key. Set `posthog_key` (and `posthog_host` if not US) per workspace, apply, redeploy. Create the flag `public_signup` in both projects, **off in production** (invite-only, Phase 1 gate). Session replay stays off in code; leave it off in the project settings too.
3. **Better Stack.** Create the account and an API token (`betterstack_api_token`). Create the on-call policy and verify Abdullah's phone. Create the canary plan (next section), set `canary_plan_id`, apply staging, check the three monitors turn green, then production.

### Canary plan

The plan page monitor needs a plan that always exists and is readable **logged out**. Create one plan per environment with a host account: audience `family` (visible to everyone), a start date far in the future (a year ahead), a large capacity, the title "Mahol uptime check, do not join". Put its id in `canary_plan_id`. Set a yearly reminder to move its date. Without `canary_plan_id` the plan page monitor is simply not created.

### Sentry alert rules

The two P1 rules are Terraform in `infra/sentry` (workspace `mahol-sentry`), a root of its own. Reason: the Sentry provider calls the Sentry API the moment it is configured, even with `count = 0` (measured), so it cannot be part of the environment roots that CI plans with dummy credentials. Apply by hand after the project exists:

```bash
cd infra/sentry
terraform init            # needs the HCP login once the cloud block is enabled (versions.tf)
terraform plan            # sentry_auth_token, sentry_organization, sentry_project from the workspace
```

It creates, for each environment, an alert "an issue seen over 20 times in 15 minutes" and a monitor plus alert "hourly errors reach 200% of the same hour last week". UNVERIFIED until applied: after the first apply, open each rule in Sentry and check it reads as described (the 200% change threshold is stored as a percent of the baseline, so 200 means twice). Rules email `sentry_alert_user_id`, or issue owners and then all members when unset.

By hand instead (if you skip Terraform): Alerts, Create Alert, Issues, environment `production`, "The issue is seen more than 20 times in 15 minutes", action "Send a notification to Member". Then Alerts, Create Alert, Number of Errors, "Percent change: higher by 100% than one week ago", time window 1 hour, environment `production`.

**Paging by phone** goes through Better Stack, not Sentry. Better Stack can open an incident from a webhook (Better Stack, Integrations, Incoming Webhooks); give that URL to Sentry's WebHooks integration and add "Send a notification via WebHooks" to the alert. Not in Terraform and UNVERIFIED; do it when the accounts exist.

## Verify the wiring

Acceptance for the W1.7 workstream, run on staging once the accounts are connected. The debug routes exist only for this and answer 404 unless `ENABLE_DEBUG_ROUTES` is exactly `true`; they **never** run in production (they check `APP_ENV` and `VERCEL_ENV`). Leave them off otherwise: anyone who finds the URL could flood Sentry with test errors.

1. Set `ENABLE_DEBUG_ROUTES=true` on the staging environment in Vercel (dashboard or `vercel env add ENABLE_DEBUG_ROUTES`), then redeploy staging (Run workflow on `deploy-staging.yml`).
2. `curl -i https://staging.<DOMAIN>/api/debug/sentry-test` answers 500. In Sentry: a new issue "Sentry test error ...", environment `staging`, release equal to the `commit` of `/api/health`, and a stack trace showing the original TypeScript (source maps). Its `request_id` tag finds the matching `request threw` line in Vercel Logs.
3. `curl https://staging.<DOMAIN>/api/debug/analytics-test` answers `{"sent":"plan_created"}`. In the PostHog staging project, Live events shows `plan_created` for distinct id `debug-observability-check` within a minute.
4. Better Stack: the `health`, `plan page` and `sign-in page` monitors of staging are Up.
5. Remove `ENABLE_DEBUG_ROUTES` and redeploy. Then on production `curl -i https://<DOMAIN>/api/debug/sentry-test` must answer 404.

## For developers (Wave 2 helpers)

| Need | Import | Use |
|---|---|---|
| Event from the browser | `@/lib/analytics` | `track("plan_shared", { channel: "whatsapp" })`, `track("plan_created")` |
| Event from a server action or route | `@/lib/analytics/server` | `after(() => trackServer(user.id, "plan_published", { category, capacity, cost_bucket: costBucket(pkr), audience }))` |
| Tie the browser to the user | `@/lib/analytics` | `identify(user.id)` after sign-in, `resetAnalytics()` on sign-out |
| Feature flag (server only) | `@/lib/flags` | `await isFeatureEnabled("public_signup", userIdOrAnonymousId)` |
| Log | `@/lib/log` | `logger.info("joined", { plan_id })` |
| Request id in logs | `@/lib/log` | `export const GET = withRequestContext("/api/x", handler)`; `withActionContext("createPlan", action)`; `await bindUser(user.id)` |
| Render error in a client component | `@/lib/log-client` | `reportError(error)` inside `error.tsx` |

Rules:

- **No PII, ever.** Event properties are limited to the allow-list per event in `apps/web/lib/analytics/events.ts` and to short token-like values (ids, slugs, small enums). Names with spaces, free text, phone numbers and emails are dropped at runtime, and the type system rejects them first. The distinct id is the Supabase user id; for visitors who are not signed in use an opaque id from a cookie.
- **Adding an event:** add it to `AnalyticsEvents` and `ALLOWED_PROPERTIES` in `events.ts` (the compiler checks they agree), to the §13 list in docs/00-overview.md, and add a test.
- **Adding a flag:** add it with its safe default to `apps/web/lib/flags/defaults.ts`, name an owner and a removal date in `docs/DECISIONS.md` (§10.5), create it in PostHog. A flag that is evaluated for access control must be read on the server.
- **E2E without PostHog:** with no key `public_signup` is false, so new sign-ups are refused. Tests that need sign-up set `FLAG_OVERRIDES='{"public_signup":true}'` for the server under test.
- **Do not import `@sentry/nextjs` or `posthog-js` in client code.** A static import puts about 55 KB gz of Sentry into the initial JavaScript. The browser loads Sentry (and the PII scrubbers) after hydration through `sentry.lazy.config.ts`, and PostHog on first `track`. Measured with `pnpm --filter @mahol/web size` on `/discover` at the merge of W1.3: 141.3 KB gz initial JS with the observability code, 140.8 KB without it (+0.5 KB), against the 150 KB budget; the Sentry chunk is 54.7 KB gz and loads only when a DSN is set.
- **Server errors** need no code: `instrumentation.ts` reports them. A page that wants a custom error UI still reports client render errors with `reportError`.

## Source maps in CI

`deploy-staging.yml` and `release.yml` pass `SENTRY_AUTH_TOKEN` only to the step that runs `vercel build`. The Sentry build plugin (`apps/web/sentry.build.config.ts`) then creates the release named after the commit SHA, records the deploy environment, uploads the maps and **deletes them from the build output** so browsers can never fetch them. With no token, organisation or project the build is unchanged and makes no request to Sentry; a notice in the run summary says so. A Sentry failure during the build is a warning, never a failed deploy. `ci.yml` (pull request builds) never uploads. UNVERIFIED until the first real run: that `vercel build` passes the step's environment to `next build`.

## Testing a change to observability

```bash
pnpm --filter @mahol/web test        # unit tests, including the workflow dry run (sentry.workflows.test.ts)
pnpm typecheck && pnpm lint
cd infra/envs/staging && terraform init -backend=false && terraform validate \
  && terraform plan -lock=false -refresh=false -var-file=ci.example.tfvars     # same for production
cd ../../sentry && terraform init -backend=false && terraform validate           # needs a real token to plan
docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.12                 # Git Bash on Windows: prefix MSYS_NO_PATHCONV=1
```

`sentry.workflows.test.ts` extracts the real `run:` scripts of the Sentry steps from the two workflows and runs them with bash under several environments (no token, token without organisation, fully configured). It skips itself where no POSIX bash exists. General rules for testing a workflow change: `ci-cd.md`.

## Not built yet

- A PostHog annotation on each staging deploy (needs a PostHog personal API key secret; marked `TODO(observability)` in `deploy-staging.yml`).
- The release watch does not read Sentry's error rate or the Better Stack checks (§7.4 step 6); it checks `/api/health` only. `release.yml` also does not page Better Stack on failure.
- A Better Stack status page (§11.1), a Terraform plan job for `infra/sentry` in `infra.yml`, and Sentry/PostHog projects as code (§11.1 "Later").
- Log drains to Better Stack Logs, tracing at 10%, OpenTelemetry (§9.2 "Later"). To turn tracing on, set `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` above 0 and redeploy; expect the initial bundle to grow.
