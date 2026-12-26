# Runbook: rollback

Covers docs/ops.md §10.4. Principle: the app layer rolls back in minutes; the database moves forward. Every migration is backward compatible (§10.3), so rolling the app back never needs a database rollback.

## Pick the layer

| Layer | How | Time | Section |
|---|---|---|---|
| Feature misbehaving | turn the PostHog flag off | under 1 min | [Feature](#feature-flag) |
| Content-Security-Policy blocks something real | build with `CSP_MODE=report-only` and redeploy (or add the missing host in a PR) | one build, about 5 min | [CSP](#content-security-policy-back-to-report-only) |
| Web (Vercel) | `release.yml` rollback, or `vercel rollback`, or dashboard promote | under 2 min | [Web](#web-vercel) |
| Edge Functions | `release.yml` rollback to the previous tag | under 5 min | [Edge Functions](#edge-functions) |
| Database | fix-forward migration; restore only for data corruption | 30 to 120 min | [Database](#database) |
| Mobile JS (P3) | republish previous EAS Update to the production channel | under 10 min | later |
| Mobile binary (P3) | halt the staged rollout in Play Console, ship a hotfix | hours | later |

First move in any incident: if a flag controls the broken feature, turn it off, then decide whether more is needed.

## Feature flag

PostHog, Feature flags, find the flag (`public_signup`, `category_<slug>`, `chat`, ...), set rollout to 0%. Flags are evaluated server-side for anything access-related (§10.5). Record it in the incident note.

## Web (Vercel)

Automatic: `release.yml` rolls web back by itself when the 15 minute watch fails after promotion, and opens a P1 issue.

Manual, preferred (keeps an audit trail): run

```bash
gh workflow run release.yml --ref main -f mode=rollback -f tag=<previous tag, for example v0.1.0> -f confirm=<same tag>
```

It first switches the Send SMS hook off, which changes nothing while phone codes are off. If Supabase doesn't answer, and phone sign-in is off or can't be read, the web goes back anyway, and annotations say what to check by hand. With phone sign-in on, the rollback stops when the hook can't be switched off. It redeploys that tag's Edge Functions and returns production web to the deployment built for the tag (`--meta release=<tag>`). Gate rules are the same as a release (owner, main, confirm).

**Sign-in during a rollback.** Google and e-mail codes keep working. The Send Email hook stays on, in a rollback and in a failed release, because without it Supabase would send e-mail by itself, past our limits. Both end with a check that it is on; if that check is red, switch it on in the dashboard at once (Authentication, Hooks, Send Email). A tag from before `send-email` leaves the deployed function as it is. Phone codes, if they were switched on, need the next good release: `deploy.md`, "Phone codes in production".

Manual, fastest (when Actions is unavailable): Vercel dashboard, Project, Deployments, open the last good Production deployment, Promote to Production. Or from a shell logged in to the right team: `vercel rollback` (the previous production deployment).

### Forward again, or further back

**On the Hobby plan a rollback only reaches the immediately previous production deployment** ([Vercel's docs](https://vercel.com/docs/instant-rollback), checked 2026-12-27). To any other one, older or newer, `vercel rollback <url>` and the last web step of `mode=rollback` may be refused. The way out is to **promote** that deployment, which works for any of them and builds nothing. Abdullah does it, never a session:

1. Vercel, project `mahol`, Deployments: find the Production deployment of the tag (its commit is on the tag's page at GitHub) and copy its address.
2. In the dashboard: **Promote** in its menu; or, while the project is rolled back, **Manage** on the production tile of the overview, choose it, Confirm. From a shell instead: `npx vercel@69.0.0 promote <address> --scope <team>`.
3. Check `/api/health`: `commit` is the tag's.

Promoting moves the web only. For the tag's Edge Functions run `mode=rollback` with that tag as well; it does them before the web step, so they are done even if that step is refused. After any rollback one promote is needed anyway: until then Vercel doesn't assign the production domain to new deployments (a release promotes by itself).

Verify: `curl -s https://<DOMAIN>/api/health` returns `status: ok` and the `commit` of the version you expect; Better Stack monitor is green.

## Content-Security-Policy back to report-only

The web app sends one enforced, static `Content-Security-Policy` (Phase 2.5, G2; policy in `apps/web/lib/security/headers.ts`, header set in `apps/web/next.config.ts`). If it blocks something people need (a sign-in step, an upload, chat, a map), first look at what is blocked: the browser console says `Refused to ...` with the directive and host, and Sentry receives the same reports once its DSN is set.

Choose:

1. **One known, legitimate host or source is missing.** Add it to `buildCsp` in a PR with the reason, and ship it through the normal deploy. Do not widen `script-src` or `connect-src` without a reason in the PR. This keeps enforcement on.
2. **The cause is unknown, or it blocks sign-in or sign-up.** Switch enforcement off at build time, then fix properly.

The switch is the build variable `CSP_MODE`. Headers are baked into the build, so it is read when `next build` runs, not at request time. Only the exact value `report-only` has an effect; anything else, or no variable, enforces.

1. Set it on the Vercel project that serves the site (staging project for staging, the production project for production), Production target: dashboard, Settings, Environment Variables, add `CSP_MODE` = `report-only` (not a secret), or `vercel env add CSP_MODE production` from a shell logged in to the right team. `vercel pull` in the deploy workflows brings it into `vercel build`.
2. Build again, because deployments are prebuilt. Staging: re-run the latest `deploy-staging.yml` run on `main`. Production: Abdullah runs a release through `release.yml` (never from a session). The old deployments still enforce, so `vercel rollback` does not help here.
3. Verify: `curl -sI https://<DOMAIN>/ | grep -i content-security-policy` shows `Content-Security-Policy-Report-Only` with the full policy and one `Content-Security-Policy: frame-ancestors 'none'` (framing stays blocked either way). Blocked things now load; violations still appear in the console and in Sentry.
4. The staging smoke run (`e2e/specs/security-headers.spec.ts`) accepts that shape on a deployed URL only, and marks the test with a `csp-rollback` annotation, so the rollback deployment is not rolled back again. Local and CI builds must always enforce.

Go back to enforcing: delete `CSP_MODE`, build again, and check that exactly one `Content-Security-Policy` header with the full policy is sent and `Content-Security-Policy-Report-Only` is gone. Write down what was blocked and what fixed it in `docs/STATE.md`.

## Edge Functions

Redeploy the previous tag's functions: `release.yml` with `mode=rollback` (above) does this. By hand: check out the previous tag and run `.github/scripts/supabase.sh functions deploy --project-ref <ref>` with the production credentials.

## Database

There are no down migrations. Choose by situation:

1. **Bad migration, no data damage.** Write a new forward migration that repairs it (expand/contract), ship through the normal PR and release. If the previous app version still works on the new schema (it must), roll the app back first to stop the bleeding.
2. **Bad data change (a buggy job, a bad backfill).** Stop the writer (flag off, disable the pg_cron job: `select cron.unschedule('<job>')`), assess, write a corrective migration or script reviewed by Abdullah.
3. **Corruption or loss.** Follow `restore.md` (restore from backup into a new project and repoint, or PITR once enabled).

Never run ad hoc DDL on production from a session. Migrations reach production only through `release.yml` (CLAUDE.md non-negotiables).

## Staging

`deploy-staging.yml` reverts staging web automatically when its own smoke tests fail and opens an issue. For the staging database, fix forward or reset it: staging holds synthetic data only, so a reset plus seed is acceptable.

### Rehearsal log

| Date | Where | What | Result |
|---|---|---|---|
| 2026-12-18 | staging (`mahol-staging`, its production target) | `vercel rollback <previous deployment>` from c25d875 to b043058, then `vercel promote <c25d875 deployment>` | Rollback live in 9 s (`/api/health` showed b043058); promote live in under 1 s, health back on c25d875. PR #47 |

Learned: after `vercel rollback`, Vercel stops assigning the production domain to new deployments. Run `vercel promote`
on the deployment you want live (or Promote in the dashboard) to undo it, or the next `release.yml`/`deploy-staging.yml`
deploy builds but does not go live. A session's permission rules may refuse `vercel promote`; a person runs it then.

## After any rollback

1. Say what happened in `docs/STATE.md` (Orchestrator) and open the incident note (`incident.md`).
2. Do not re-release the same tag. Fix, then cut a new patch tag. The one exception is a first release that never succeeded: `deploy.md`, "When the first release fails".
3. If a migration shipped in the failed release, check that the next release does not assume it is absent.
