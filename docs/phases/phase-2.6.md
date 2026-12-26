# Mahol Phase 2.6

**Status: draft for Abdullah, 2026-12-26. Not approved: nothing here is built, bought or created yet.** Abdullah approved Phase 2.5 and chose production setup as the next step (docs/DECISIONS.md, 2026-12-26). Still open: the answers to §5B.2, and the accounts in §5B.3.

Read with `docs/orchestration.md`, `docs/runbooks/deploy.md` and `docs/phases/phase-2.5-report.md` ("Known issues and debt"). Other docs only where a workstream names a §.

## How to read this file

Workstreams are called R1…R6 (R for release). Each has: the agent type (`.claude/agents/`), the paths it owns, the § it must read, the task prompt to send, and its acceptance criteria. The Orchestrator may merge or split workstreams using §0.4, but must keep every acceptance criterion. Every task prompt is sent with the standard footer of `docs/orchestration.md` §0.7, branch `p2.6/<workstream>`.

## 5B. Phase 2.6 — Production setup and an invite-only first release

**Goal:** a production Mahol that real, invited people can sign in to with a code on their own phone, that tells Abdullah when it breaks, that can be restored, and that can be rolled back without locking everyone out. Public sign-up stays off.

**Expected agents:** Wave 1 = 2, Wave 2 = 2, Wave 3 = none (the Orchestrator with Abdullah), plus the read-only reviewer. Never more than two code agents at once.

**Out of scope:** public sign-up, the reviewed legal text itself, the Urdu text review, a second message provider, the Android app, load tests, PITR.

**Who does what in production:** a session prepares, checks and reads. Abdullah applies Terraform, types secrets into each service's own prompt and starts `release.yml`. No session does any of these (`CLAUDE.md`).

### 5B.1 What stands in the way today

Checked on `main` at 50b0fd5 by reading the code. Nothing was run against production, which doesn't exist. **(blocker)** means the first release fails or nobody can sign in.

1. **Invited people can't create an account (blocker).** `POST /auth/otp` asks Auth to create an account only when the PostHog flag `public_signup` is on. While it is off, an invited number without an account reads "invite-only", although the database would let it in. `FLAG_OVERRIDES` is ignored in production, and turning the flag on would show sign-up to everybody. There is also no admin screen for invites.
2. **Nobody is the first admin (blocker).** Only an admin can add invites, and no runbook says how the first one is made. Staging's admin comes from the seed, which production never gets.
3. **Turning the Send SMS hook off locks everyone out (blocker with a Pakistani provider).** A failed release and every rollback switch the hook off and rely on Auth's own provider. Supabase Auth has no SendPK or direct Meta provider, so no code would be delivered. The switch-off exists for a web version that writes no allowances; every version from the first release on writes them.
4. **Phone sign-in would stay disabled in Auth (blocker without Twilio).** Terraform sets `external_phone_enabled` only when Twilio or test numbers are given.
5. **Terraform still describes one Vercel project** with a custom environment `staging`, which Hobby doesn't have. Staging has been a separate project, `mahol-staging`, since 2026-12-12. Applied as written, the staging root would create a third project, connect it to Git against the 2026-12-12 decision, and point production at it.
6. **Terraform needs keys that don't exist yet.** The production root creates the Supabase project, but the same apply needs that project's API keys as input.
7. **Production push notifications are off.** `release.yml` never sets the `notify` secrets or their Vault entries, and doesn't pass `NEXT_PUBLIC_VAPID_PUBLIC_KEY` to the build. The run would stay green, because the check accepts `not_configured`.
8. **Monitoring settings assume a paid plan:** a check every 60 seconds and phone calls. Nothing watches cron jobs, code delivery or push (docs/ops.md §9.3), and two steps in `release.yml` are still TODO.
9. **No backup on the free plan.** The "Snapshot point" step would print "no backup found" and carry on.
10. **Parts of `release.yml` have never run:** `--skip-domain` plus `promote`, `rollback` by `meta-release`, the Sentry upload, and the smoke tests against a protected URL (they need `VERCEL_AUTOMATION_BYPASS_SECRET`).

The GitHub environment `production` exists and holds no variables, no secrets and no protection rules.

**Good news:** the repository is public now, and GitHub's docs say that required reviewers on an environment are free for public repositories. The real approval button that §7.4 wanted no longer needs GitHub Pro. R1 checks this, and branch protection too.

### 5B.2 Decisions for Abdullah

| # | Decision | Recommended default |
|---|---|---|
| 1 | Is there a registered business with an NTN? If not, who gets one, and in which name? | Start this first. SendPK's code route needs an NTN, and Meta may ask for business papers. The name on the NTN limits the sender name |
| 2 | First message route for the invited beta | **SendPK Short Code**, if there is an NTN. WhatsApp follows as the permanent main route, as Abdullah said. Without an NTN: see "Message routes" below |
| 3 | Production database: free or Pro | **Free for the rehearsal** (only the team's own phones), **Pro (USD 25 a month) before the first invited outsider**, because of backups and pausing |
| 4 | Which free slot does the rehearsal use? | Pause `linkedos` for the rehearsal, if it isn't in use. If it is, go to Pro straight away. Never pause staging: every release needs a green staging deploy |
| 5 | Vercel: Hobby or Pro | **Hobby for the rehearsal, Pro (USD 20 a month) before the first invited outsider.** The terms allow Hobby only for "personal or non-commercial use". Whether an app without income, run by a registered business, still counts is not defined, so this is a risk to accept or avoid |
| 6 | Address | Free `*.vercel.app` for the rehearsal, a real domain **before** inviting people. Push subscriptions and installed apps belong to one address, so a later move loses them |
| 7 | How Abdullah is alerted | Free e-mail alerts first. Phone calls cost USD 29 to 34 a month at Better Stack; decide before public sign-up |
| 8 | Contact address for appeals, privacy and legal pages | One shared mailbox. **Needed before the first invited outsider** (open since Phase 2.5) |
| 9 | May invited people join while the legal text is a draft? | **Only the team, until a co-founder or lawyer has reviewed it.** Real people's phone numbers, photos and ID photos fall under that text. The code blocks only public sign-up while it is a draft, so for invites this is a promise, not a lock |
| 10 | Use Terraform for the first setup? | **Yes for production**, after R1 corrects it. Staging stays set up as it is and is brought in later |

**Message routes, compared**

| | SendPK Short Code | WhatsApp (Meta Cloud API) | Twilio Verify |
|---|---|---|---|
| Needs | NTN, CNIC of the representative, face photo, stamped letterhead form, OTP authorization form with app and website link | Meta business account, a phone number for the sender, a payment card, an approved template per language | Account, card |
| Business registered in Pakistan? | Yes in practice: no NTN, no Short Code. The cheaper "Semi-Branded" route works without an NTN but not for codes | Not stated by Meta for code messages. Limit starts at 250 people and rises to 2,000 after business verification | Not checked |
| Time | "Up to three business days" for the account | Not stated | Not checked |
| Cost | Rs 4.80 per message; smallest pack Rs 10,000 = 2,083 messages, valid 1 year. Tax not stated | About USD 0.015 per delivered message (from third-party sites; confirm on Meta's rate card, last raised 1 Oct 2026) | Not checked |
| Reach | Jazz, Zong, Telenor, Ufone; also ported and do-not-disturb numbers, by their own claim | Only people with WhatsApp | Not checked |
| Urdu | Yes, Unicode (70 characters per part) | Yes, template language `ur` | Not checked |
| Built today | Adapter needed | Adapter needed | Works as Auth's own provider |

SendPK facts are from its API, price, services, terms, SMS policy and privacy pages, read 2026-12-26. Its claims ("PTA-Approved", "99.9%") were not verified. **The earlier idea that a local SMS provider avoids business papers is wrong for sign-in codes.** Without an NTN the choices are to get one, to try WhatsApp unverified (up to 250 people, not confirmed for code templates), or Twilio after a price check.

What the SendPK API means for the adapter:
- `https://sendpk.com/api/sms.php` takes the key as a normal parameter, not a header. Use POST, so it never lands in a URL log.
- Every message needs an approved `template_id`, one for English and one for Urdu. Only the code, expiry and brand name may vary; free text is refused.
- Success is `OK ID:<n>`; errors are numbers (1 key, 7 recipient, 8 no credit, 9 and 12 rejected).
- No delivery webhook is mentioned, only a status lookup. No spending cap is mentioned either, but credit is prepaid, so the balance is the cap.
- They keep message content up to 90 days ("OTPs typically far sooner") and API logs up to 12 months. The privacy text must name them.

**What it costs**

| | Start free (rehearsal, team only) | Recommended for invited people |
|---|---|---|
| Supabase | 0. Needs a free slot, sleeps after 1 week without activity, 500 MB, **no backups** | USD 25 a month in **a new organization that holds only `mahol-prod`**; its USD 10 credit covers the smallest compute. Daily backups kept 7 days, no sleeping |
| Vercel | 0 (Hobby) | USD 20 a month (Pro, one seat, USD 20 usage credit) |
| Domain | 0 (`*.vercel.app`) | A yearly fee; price depends on the name, not checked |
| Messages | From Rs 10,000 once (SendPK) | The same pack |
| Alerts, errors, analytics, Terraform state | 0 (Better Stack, Sentry, PostHog, HCP free plans) | 0, or USD 29 to 34 a month with phone calls |
| **Fixed total** | **0 a month + Rs 10,000 once** | **USD 45 a month + domain + messages** |

Upgrading the existing Supabase organization instead would cost USD 45 a month, not 25: `linkedos` and staging would be billed too (about USD 10 each). Better Stack describes its free plan as for "personal projects", so the same question as with Vercel applies. Point-in-time recovery (about USD 100 a month) isn't needed now. Taxes and card fees are not included anywhere above.

### 5B.3 Accounts to open, in this order

Abdullah opens them. Secrets go into the service's own prompt, never into chat. "Blocks" says what can't be finished without it.

| # | Account | For | Cost | What Abdullah does | Blocks |
|---|---|---|---|---|---|
| 1 | NTN / registered business | SendPK's code route, Meta verification | Not checked | Confirm that one exists, or start it with the tax office or an accountant | 2, 3 |
| 2 | SendPK (or the route chosen in decision 2) | Sign-in codes | Rs 10,000 | Register, send the papers, ask for Short Code access and two code templates (en, ur), buy the smallest pack | R3's live test, every real sign-in |
| 3 | Meta business account + WhatsApp number | The permanent route, later | Free to open | Start business verification early | Nothing in this phase |
| 4 | Contact mailbox | Legal pages, appeals, notices | Free possible | Pick the address and tell me | First outsider |
| 5 | HCP Terraform | Stores the infrastructure state, which contains secrets | 0 | Create the organization, run `terraform login`, enter the variables in its website | R5 step 1 |
| 6 | Supabase production project | Database and sign-in | 0 or USD 25 a month | Free slot, or a new organization on Pro. Region Mumbai (`ap-south-1`), name `mahol-prod` | R5, everything live |
| 7 | Vercel production project | The website | 0 or USD 20 a month | Accept the plan. Terraform creates the project | R5, everything live |
| 8 | Cloudflare | A second Turnstile widget (bot check) for the production address, later DNS; storage for backups on the free database plan | 0 | Create the widget, store both keys with the prompts I give | First sign-in |
| 9 | Better Stack | Uptime and alerts | 0 | Create the account and a token | Alerts |
| 10 | Sentry, PostHog | Errors; analytics and feature flags | 0 | Create one organization and project each | Error alerts, flags |
| 11 | Domain | The public address | Yearly fee | Buy it | First outsider |

Also needed: four phones or SIMs, one each on Jazz, Zong, Telenor and Ufone, whose owners agree to the test.

### 5B.4 Settings the first release needs

Names only. R1 turns this into a checked list in `docs/runbooks/deploy.md` and a script that reports what is missing, without values.

| Where | Name | State |
|---|---|---|
| GitHub `production`, variables | `SUPABASE_PROJECT_REF`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `PRODUCTION_URL`, `SMS_PROVIDER`, `SEND_SMS_HOOK` = `on`; optional `PRODUCTION_DOMAIN`, `SENTRY_ORG`, `SENTRY_PROJECT` | read by `release.yml` or Terraform today; empty |
| GitHub `production`, variable | `VAPID_SUBJECT` | **missing from `release.yml`** |
| GitHub `production`, secrets | `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_SECRET_KEY`, `VERCEL_TOKEN`, `SEND_SMS_HOOK_SECRET`, `PURGE_SECRET`, `RATE_LIMIT_PEPPER`; `VERCEL_AUTOMATION_BYPASS_SECRET` if deployments are protected; optional `SENTRY_AUTH_TOKEN` | read today; empty |
| GitHub `production`, secrets | `NOTIFY_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, the message provider's key and template ids | **missing from `release.yml`**. New values, never staging's |
| GitHub `production`, secret | `SMS_HOOK_PROBE_PHONE` | **second release only.** It must be a phone that already has a production account. Until then Auth's limit stays at 30 and the run warns |
| Vercel production project | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SITE_URL`, `APP_ENV`, `NEXT_PUBLIC_APP_ENV` | set by Terraform |
| Vercel production project | `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | **missing from Terraform**; `release.yml` refuses to build without them |
| Vercel production project | `LOG_HASH_SALT`, and Sentry and PostHog keys when the accounts exist | salt **missing from Terraform** |
| Never in production | `SMOKE_BYPASS_SECRET`, `FLAG_OVERRIDES`, `ENABLE_DEBUG_ROUTES`, test OTP numbers, the seed | the script checks this |
| Production Auth | phone sign-in on, phone confirmations on, `disable_signup` = true until the hook is on, per-address limits 1000 and 300 | by hand today; R1 puts them in Terraform |
| Production database | `app_settings.sms_sends_per_hour` | **30 during the invited beta.** One address may ask for 30 codes an hour too, so one person could use up everyone's. Before public sign-up raise it well above 30, or lower `otp_ip` |
| Production database | `app_settings.public_signup` | stays `false` |

### 5B.5 What Terraform would create in production

After R1's correction, nothing before Abdullah applies it:

- **Supabase:** takes over the project made by hand in the dashboard (`terraform import`), and sets its Auth and Data API settings. This solves point 6: the keys exist before the first apply.
- **Vercel:** one new project `mahol`, region Mumbai, not connected to Git, with the variables above. The domain only once it exists.
- **Better Stack:** 2 monitors (health, sign-in), a third with a canary plan, and one heartbeat.
- **GitHub:** the variables and secrets of the environment `production`, and the approval rule if R1 confirms that it is free.
- **Not touched:** anything in staging, `linkedos`, DNS.

### Wave 1: can start before any account exists

**R1 Terraform and the release pipeline** · agent `platform-engineer` (opus: it handles sign-in and production) · owns `infra/`, `.github/workflows/release.yml`, `.github/workflows/deploy-staging.yml`, `scripts/supabase/`, `docs/runbooks/deploy.md`, `docs/runbooks/ci-cd.md`, `docs/runbooks/rollback.md` · reads §7.4, §10.3, §10.4, §11.1
> 1. Two Vercel projects: each root creates or attaches to its own. No custom environment, no Git connection. Production creates `mahol`. The staging root describes `mahol-staging` as it is and is only planned, not applied.
> 2. Supabase: import instead of create, and document the order (project by hand, keys, import, plan, apply). Enable phone sign-in without Twilio, keep confirmations on, set the per-address limits. Add the Turnstile and log salt variables.
> 3. `release.yml`: configure `notify` like staging does (function secrets, Vault, shape checks, both or neither) and pass the VAPID public key to the build. Add the provider's settings to "Configure send-sms" in both workflows. Fail, instead of accepting `not_configured`, once the secrets are set.
> 4. **Keep the hook on in a rollback** when the version coming back writes allowances, which every tag from the first release on does. Switch it off only when Auth has a real provider of its own. Prove both paths with tests of the scripts. State in the runbook what happens in the first release, which has no earlier version to return to.
> 5. A read-only script that lists missing, forbidden and staging-equal settings by name, run as the first step of a release. To compare secrets with staging use fingerprints made inside each run, never values in a log.
> 6. Free or Pro is a setting. On the free plan a release needs a fresh backup from R4, else it stops.
> 7. Check with a read-only call or GitHub's docs whether required reviewers and branch protection are free for this public repository. Report it; don't switch it on.
> 8. Drop staging's fallback to `SUPABASE_SERVICE_ROLE_KEY`: the new key works since run 51942414568. Keys themselves are not deleted or disabled.

*Acceptance:*
- `terraform validate` and `plan` with dummy values pass for both roots; the production plan shows exactly §5B.5.
- Tests: a rollback keeps the hook on; a missing `NOTIFY_SECRET` is named before anything changes; a staging value in production is refused.
- Staging deploys stay green, with the server-key check and direct-call refusal as today.

**R2 Invite-only that works, and the first admin** · agent `web-engineer` (opus: auth) · owns `apps/web/app/(auth)/`, `apps/web/lib/auth-*`, `apps/web/app/admin/`, `apps/web/lib/admin/`, `packages/i18n/messages/`, `supabase/migrations/`, `supabase/tests/`, `docs/runbooks/first-admin.md` · reads §3.4, §3.5, §10.3
> 1. While `public_signup` is off, `/auth/otp` allows a new account for a number on the invite list. Ask the database through a service-role-only function, after Turnstile and the limits. The Before User Created hook stays the real gate. If the check fails, treat the number as not invited.
> 2. An admin-only screen to add, list and remove invites, audited, with numbers partly hidden in lists. Admins only, not moderators or ambassadors.
> 3. The first admin: a runbook Abdullah follows in the Supabase SQL editor. It adds Abdullah's own number to the invites; after signing up in the app, one statement makes that account an admin. The statement refuses to run when an admin already exists, and leaves an audit row.
> 4. Say on the sign-in page that Mahol is invite-only for now, in both languages (Urdu marked for review).

*Acceptance:*
- e2e with the flag off: an invited number signs up; an uninvited one gets "invite-only" and no code; a banned but invited one is refused.
- pgTAP allow and deny tests for the new functions. Only admins read or change invites.
- The first-admin steps work on a fresh local database without the seed.

### Wave 2: after R1 and R2 are merged

**R3 First message adapter** · agent `platform-engineer` (opus) · owns `supabase/functions/send-sms/`, `apps/web/tests/send-sms/`, the "Message provider" part of `docs/runbooks/deploy.md` · reads that part and "Message routes" above
> Needs decision 2. For SendPK: POST, approved template per language, the reply mapped to `rejected` or `unavailable`, no retry, `signal` passed on. Never log the number, the code, the key or the reply. Treat an HTTP 200 with an error number as a failure. Log "no credit" (8) and "bad key" (1) as their own errors, because then nobody can sign in. The code can be written and tested with a fake `fetch` before the account exists. The live test on staging, to the team's own phones, needs the account and Abdullah's go-ahead.

*Acceptance:*
- Tests: both languages, each documented error, an unknown reply, a timeout, and nothing secret in the logs.
- Live on staging with one team phone: the code arrives and signs in; a direct call still sends nothing; the time to answer is measured against the 2.5 seconds we allow.

**R4 Alerts and backups** · agent `platform-engineer` (sonnet) · owns `.github/workflows/backup.yml`, `infra/modules/monitoring/`, `docs/runbooks/restore.md`, `docs/runbooks/oncall.md`, one migration for the health job · reads §9.1, §9.3, §10.4
> 1. Free-plan settings: a check every 3 minutes, e-mail, no calls. Phone calls are one variable. Plan limits confirmed in the account.
> 2. One heartbeat for what a web check can't see: a database job every 10 minutes looks at late cron jobs, code sends that fail, our hourly limit nearly used up, and failed pushes. It reports in only when all are fine; silence raises the alert. The message says which check failed, with no personal data.
> 3. Low provider credit raises an alert before it runs out, if the provider's balance call allows it.
> 4. Backups. **Pro:** Supabase's daily ones; check their age daily. **Free:** a nightly encrypted dump to private storage outside GitHub, 7 days kept. **Never a GitHub artifact: this repository is public.** The key to decrypt is held by Abdullah, not in GitHub.
> 5. Files (plan photos, ID photos) are not in Supabase's backups. ID photos are deliberately not backed up. Plan photos: say what is lost.
> 6. Restore drill with made-up data into a scratch project. Measure the time. Check three things: the Vault keys (the ban list depends on one), the cron jobs, and accounts deleted after the backup, which come back and must be deleted again.

*Acceptance:*
- Each alert was made to fire once on staging and reached Abdullah's inbox.
- A restore was done and timed, and the runbook corrected from it.
- The privacy text's author is told that deleted data stays in backups for up to 7 days.

Before Wave 3 the `reviewer` checks R1 to R4 (auth, migrations, workflows, infra): no open High or Critical.

### Wave 3: live, with Abdullah

**R5 First release (invite-only)** · Orchestrator prepares and reads, Abdullah runs
1. Accounts 5 to 10 exist; the settings script reports nothing missing. Abdullah reads the Terraform plan and applies it.
2. **Release v0.1.0** with `SEND_SMS_HOOK=on` and sign-ups disabled. It runs all migrations, builds, tests, promotes, turns the hook on, and watches for 15 minutes.
3. Abdullah turns on the Before User Created hook, and only then allows sign-ups (`infra/MANUAL.md`). Checked by a refused uninvited number.
4. First admin, by R2's runbook. This is the first real code in production.
5. `SMS_HOOK_PROBE_PHONE` is set to that phone. **Release v0.1.1** proves the hook and raises Auth's own limit.
6. **Rollback rehearsal:** roll back to v0.1.0 and sign in again with a real phone. Then return to v0.1.1. If anything fails, fix it before inviting anyone.

**R6 Real-SIM test and invites** · Orchestrator writes the sheet, Abdullah runs it

| Check | On each of Jazz, Zong, Telenor, Ufone |
|---|---|
| New account and later sign-in | the code arrives and works, 5 tries spread over a day |
| Time | seconds from tap to arrival; target: 9 of 10 within 30 seconds |
| Text | English and Urdu readable, sender recognisable |
| Limits | a second request too soon is refused politely |

At least once in total: a number moved between networks, a phone with do-not-disturb registered, one Android and one iPhone, a push notification, account deletion. The sheet records network, time and result, never a phone number. Then invites go out in small groups: the team, then about 10 people, then 50, each step only on Abdullah's word.

### Order and overlap

- R1 and R2 share no files. R3 and R4 follow because R1 owns both workflows and the monitoring root until it merges.
- **Before any account:** all of R1 and R2, R3's code and fake tests (after decision 2), R4's code, the test sheet.
- **Needs accounts:** R3's live test (2), R4's alerts (9) and restore drill (a spare Supabase slot), R5 (5 to 8), R6 (all, plus 4 and 11 for outsiders).
- Every production step stops for Abdullah. Agents run only the tests they touch; full e2e runs in CI. Pause at about 80% of the 5-hour limit on Abdullah's word.

### Phase 2.6 Definition of Done

- [ ] Terraform describes the two Vercel projects as they are; production was applied by Abdullah and a second plan shows no changes.
- [ ] The first release is live, invite-only. An invited number signs up, an uninvited one can't, a direct code request sends nothing.
- [ ] A real code arrived on Jazz, Zong, Telenor and Ufone, with measured times.
- [ ] A rollback was done in production, and people could still sign in.
- [ ] A push notification arrived from production.
- [ ] Every alert in R4 reached Abdullah once. A backup exists and a restore was done and timed.
- [ ] Public sign-up is off and can't be opened while the legal text is a draft.
- [ ] No secret in the repository, logs or chat; the reviewer reports no open High or Critical items.
- [ ] Docs, `phase-2.6-report.md`, tag `phase-2.6-complete`. **Gate (§0.5).**

### Not confirmed yet

Meta's exact rate for Pakistan and whether an unverified business may send code messages. SendPK's tax, delivery speed and real reach. How Vercel and Better Stack see a free app run by a business. Whether the Supabase backup call answers on a free project. Domain and Twilio prices. Prices above are from the vendors' pages on 2026-12-26 unless marked; check them again before paying.

**Sources:** [SendPK API](https://sendpk.com/api.php), [prices](https://sendpk.com/price.php), [services](https://sendpk.com/services.php), [terms](https://sendpk.com/terms-conditions.php), [SMS policy](https://sendpk.com/sms-policy.php), [privacy](https://sendpk.com/privacy-policy.php) · [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing), [message limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits), [code templates](https://developers.facebook.com/docs/whatsapp/business-management-api/authentication-templates) · [Supabase pricing](https://supabase.com/pricing.md), [billing](https://supabase.com/docs/guides/platform/billing-on-supabase), [backups](https://supabase.com/docs/guides/platform/backups), [restore to a new project](https://supabase.com/docs/guides/platform/clone-project) · [Vercel terms](https://vercel.com/legal/terms), [prices](https://vercel.com/pricing) · [Better Stack prices](https://betterstack.com/pricing) · [GitHub environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
