# Runbook: incident

Covers docs/ops.md §9.3 (alerts) and §9.4 (process). Alerts reach Abdullah by email and push from Better Stack; P1 also calls.

## Process (lightweight)

1. **Acknowledge** the alert in Better Stack so the escalation stops.
2. **Check the status page** and `GET /api/health` (`status`, `commit`) to learn what is actually down.
3. **Follow the matching section below.**
4. **Mitigate first**, diagnose second: flag off, or roll back (`rollback.md`).
5. **Communicate**: update the status page for anything user-visible; for P1, say what users should do.
6. **Write the note** within 48 hours in `docs/incidents/YYYY-MM-DD-<slug>.md`, 10 lines (template at the bottom).

Severity: P1 users cannot use the product or data is at risk, act now. P2 degraded, act within hours. P3 digest, act within days.

## Alerts and what to do

Each alert in §9.3 points here.

### site-down (P1)

Health or plan page check failed twice from two regions.

1. `curl -i https://<DOMAIN>/api/health`. If it answers `ok`, the monitor region or DNS is at fault; check Better Stack.
2. Vercel dashboard: latest production deployment status; Supabase dashboard: project status.
3. Did a release just go out? Roll back web (`rollback.md#web-vercel`).
4. Supabase down or paused: check the Supabase status page; if the database is unhealthy see DB pressure.
5. DNS or certificate: check the domain at the registrar and in Cloudflare (`infra/MANUAL.md`).

### error-spike (P1)

Sentry shows a new production issue above 20 events in 10 minutes, or the error rate is above twice the baseline.

1. Open the issue: release (the commit SHA), route, user impact.
2. Same release as the last deploy? Flag off the feature, else roll back.
3. Otherwise check upstream: Supabase, Twilio, Vercel status.

### deploy-watch-failure (P1)

`release.yml` post-deploy check failed. The workflow rolls web back by itself and opens a P1 issue.

1. Confirm production serves the previous commit (`/api/health`).
2. Read the run log. If a migration ran, the database is on the new schema: check the previous app version still works (it must, §10.3). If not, ship a fix-forward migration.
3. Do not retag the same version; fix and cut a new patch.

### otp-failure (P1)

OTP success below 70 percent over 30 minutes (PostHog funnel or Supabase Auth logs).

1. Twilio Verify console: delivery errors, geo permissions for Pakistan, balance.
2. Supabase Auth logs for the phone provider; confirm the Twilio credentials in the project's Auth settings are current.
3. Rate limits or abuse: check for a flood of requests from one IP or number range; tighten limits or enable the captcha (P2 feature).
4. Mitigate: an alternate delivery channel if configured; tell users on the status page.

### db-pressure (P2)

CPU over 80 percent for 10 minutes, connections over 80 percent of the pool, or disk over 80 percent.

1. Supabase, Reports: slow queries (`pg_stat_statements`), connections by role.
2. Recent release adding a query without an index? Add the index (separate manual migration if the table is large, §10.3).
3. Use the pooler for serverless connections; resize compute if sustained (§11.2 triggers).

### notification-failures (P2)

Push failure rate above 5 percent over an hour. Check the push provider credentials and expired subscriptions; failed subscriptions should be pruned. Pipeline, dead letters, re-drive, queries and the alert definition: `notifications.md`.

### cron-missed (P2)

The reminder job did not run in 20 minutes. In SQL: `select * from cron.job_run_details order by start_time desc limit 20;`. Check the job is scheduled and the database was not paused. Rerun the job function manually if safe.

### moderation-backlog (P3, daily digest)

Open reports older than 24 hours. Work the queue in the admin area; if nobody can, post a note in the digest thread.

### cost (P3)

Vercel or Supabase usage over 80 percent of plan or budget. Check for OTP abuse first (largest variable cost), then bandwidth and function invocations.

## Contacts and places

- On-call: Abdullah (Better Stack escalation policy).
- Vercel, Supabase, Twilio, Sentry, Better Stack dashboards: see `infra/MANUAL.md`.
- Rollback: `rollback.md`. Restore: `restore.md`. Deploy: `deploy.md`.

## Post-incident note template (`docs/incidents/YYYY-MM-DD-<slug>.md`)

```markdown
# <short title>
Date/time (PKT): start, detected, mitigated, resolved
Severity: P1/P2/P3
Impact: who was affected, for how long, what they saw
What happened: 2 or 3 sentences
Root cause: the actual cause, not the symptom
How we detected it: alert, user report, manual
What we did: mitigation and fix
What worked / what did not: monitoring, runbook, tooling
Follow-ups: owner and date for each (tests, alerts, runbook edits)
```
