# Mahol Phase 2.6

**Status: draft for Abdullah, 2026-12-26. Not approved: nothing here is built, bought or created yet.** Abdullah approved Phase 2.5 and chose production setup as the next step (docs/DECISIONS.md, 2026-12-26). Updated the same day with Abdullah's answers (§5B.2). **Building is not approved yet.**

Read with `docs/orchestration.md`, `docs/runbooks/deploy.md` and `docs/phases/phase-2.5-report.md` ("Known issues and debt"). Other docs only where a workstream names a §.

## How to read this file

Workstreams are called R1…R7 (R for release). Each has: the agent type (`.claude/agents/`), the paths it owns, the § it must read, the task prompt to send, and its acceptance criteria. The Orchestrator may merge or split workstreams using §0.4, but must keep every acceptance criterion. Every task prompt is sent with the standard footer of `docs/orchestration.md` §0.7, branch `p2.6/<workstream>`.

## 5B. Phase 2.6 — Production setup and an invite-only first release

**Goal:** a production Mahol that invited people anywhere in Pakistan can sign in to with a WhatsApp code, that tells Abdullah when it breaks, that can be restored, and that can be rolled back without locking everyone out. Public sign-up stays off.

**Expected agents:** Wave 1 = 2, Wave 2 = 2, Wave 3 = 1, Wave 4 = none (the Orchestrator with Abdullah), plus the read-only reviewer. Never more than two code agents at once.

**Out of scope:** public sign-up, the reviewed legal text itself, the Urdu text review, a second message provider, other countries (time zones, currencies), the Android app, load tests, PITR.

**Who does what in production:** a session prepares, checks and reads. Abdullah applies Terraform, types secrets into each service's own prompt and starts `release.yml`. No session does any of these (`CLAUDE.md`).

### 5B.1 What stands in the way today

Checked on `main` at 50b0fd5 by reading the code. Nothing was run against production, which doesn't exist. **(blocker)** means the first release fails or nobody can sign in.

1. **Invited people can't create an account (blocker).** `POST /auth/otp` asks Auth to create an account only when the PostHog flag `public_signup` is on. While it is off, an invited number without an account reads "invite-only", although the database would let it in. `FLAG_OVERRIDES` is ignored in production, and turning the flag on would show sign-up to everybody. There is also no admin screen for invites.
2. **Nobody is the first admin (blocker).** Only an admin can add invites, and no runbook says how the first one is made. Staging's admin comes from the seed, which production never gets.
3. **Turning the Send SMS hook off locks everyone out (blocker with WhatsApp or SendPK).** A failed release and every rollback switch the hook off and rely on Auth's own provider. Supabase Auth has no SendPK or direct Meta provider, so no code would be delivered. The switch-off exists for a web version that writes no allowances; every version from the first release on writes them.
4. **Phone sign-in would stay disabled in Auth (blocker without Twilio).** Terraform sets `external_phone_enabled` only when Twilio or test numbers are given.
5. **Terraform still describes one Vercel project** with a custom environment `staging`, which Hobby doesn't have. Staging has been a separate project, `mahol-staging`, since 2026-12-12. Applied as written, the staging root would create a third project, connect it to Git against the 2026-12-12 decision, and point production at it.
6. **Terraform needs keys that don't exist yet.** The production root creates the Supabase project, but the same apply needs that project's API keys as input.
7. **Production push notifications are off.** `release.yml` never sets the `notify` secrets or their Vault entries, and doesn't pass `NEXT_PUBLIC_VAPID_PUBLIC_KEY` to the build. The run would stay green, because the check accepts `not_configured`.
8. **Monitoring settings assume a paid plan:** a check every 60 seconds and phone calls. Nothing watches cron jobs, code delivery or push (docs/ops.md §9.3), and two steps in `release.yml` are still TODO.
9. **No backup on the free plan, and it can go to sleep.** Supabase pauses a free project after a week with too little database activity. `/api/health` never asks the database, so an uptime check on it would stay green while the database is paused. The "Snapshot point" step would print "no backup found" and carry on.
10. **Parts of `release.yml` have never run:** `--skip-domain` plus `promote`, `rollback` by `meta-release`, the Sentry upload, and the smoke tests against a protected URL (they need `VERCEL_AUTOMATION_BYPASS_SECRET`).
11. **Only four cities exist, three of them open** (Peshawar, Lahore, Islamabad; Rawalpindi is off). Someone from Quetta has to pick one of those, and can't host at home. The code isn't ready for a long list: the picker has no search, and the landing page asks the database once per open city, so 150 cities would mean 150 requests per visit.
12. **A city that is switched off loses its name** everywhere, because only open cities can be read. Its plans vanish from Discover without a word to anyone.
13. **The sign-in texts speak of SMS**, and nothing tells a person without WhatsApp why no code arrives.

The GitHub environment `production` exists and holds no variables, no secrets and no protection rules.

**Good news:** the repository is public now, and GitHub's docs say that required reviewers on an environment are free for public repositories. The real approval button that §7.4 wanted no longer needs GitHub Pro. R1 checks this, and branch protection too.

### 5B.2 Decisions

Answered by Abdullah on 2026-12-26:

| # | Decision | Answer |
|---|---|---|
| 1 | Who can join | **All of Pakistan.** Peshawar stays the focus for ground work only, not a limit in the app |
| 2 | Message route | **WhatsApp.** SendPK becomes an optional backup, not a requirement |
| 3 | Production database | **Supabase free plan**, in the slot freed by pausing `linkedos`. Upgrade when usage grows |
| 4 | Website | **Vercel Hobby.** Abdullah was told that the terms allow it only for "personal or non-commercial use" and accepts that. Upgrade when users grow |
| 5 | Contact address | An `amitrixlabs.com` address until there is a Mahol domain. **Recommended: `hello@amitrixlabs.com`**, not a personal address, because it is printed on public pages. It is one setting already (`CONTACT_ADDRESS` in `packages/i18n/legal/index.ts`) |

Still open:

| # | Decision | Recommended default |
|---|---|---|
| 6 | **Which registered business does Meta verify?** | Amitrix Labs, if it is registered: the name on the papers, the Meta account and the website must match. **Without verification there are no WhatsApp codes** (below) |
| 7 | Which number sends the codes? | A new SIM only for this. It can't be in use with WhatsApp |
| 8 | May outsiders join while the legal text is a draft? | Only the team, until a co-founder or lawyer has reviewed it. The code doesn't enforce this for invites |
| 9 | Domain | Buy it before inviting outsiders. Installed apps and push subscriptions belong to one address and don't move |
| 10 | Alerts | E-mail for now. Phone calls (USD 29 to 34 a month at Better Stack) before public sign-up |
| 11 | Terraform for the first production setup | Yes, after R1 corrects it. Staging stays as it is |
| 12 | When to upgrade Supabase | At the first of: 350 MB of data, 70% of any other free limit, or public sign-up. Until then a crash can lose up to one day |
| 13 | Does the city list include Azad Kashmir and Gilgit-Baltistan? | Yes: Muzaffarabad, Mirpur, Gilgit, Skardu and so on, grouped under those names |

**What WhatsApp needs**

- **Verification first.** Two Meta partners (360dialog and Vonage) write that code templates need a verified business, or another of Meta's "scaling paths", and a limit of 2,000 people. Meta's own pages, as far as they could be read, don't say it on the template page. The plan assumes the partners are right. This replaces the earlier note that 250 people might work without verification.
- **Papers:** official documents in English that show the business name and address, matching the Meta profile, and a website that shows the legal name. The Pakistani list wasn't read. Time: not stated.
- **Text is fixed by Meta:** "<code> is your verification code", plus optional security and expiry lines and a copy button. Urdu (`ur`) is a supported language. We can't change the wording.
- **Price:** about USD 0.015 per delivered code in Pakistan, from third-party sites. Meta confirms only that the rate rose on 1 April and 1 October 2026. Each country has its own rate.
- **Who gets nothing:** people without WhatsApp on that number. A backup route (SendPK needs an NTN; Rs 10,000 for 2,083 messages) closes that gap later.
- **Does it solve sign-in worldwide? Only the delivery.** A country must still be switched on in `allowed_phone_countries`, with its price accepted, and the app still shows Pakistan time and rupees only.

**What it costs now**

| | Now | When usage grows |
|---|---|---|
| Supabase | 0: 500 MB, 50,000 people a month, sleeps when idle, no backups (R4 makes our own) | USD 25 a month in an organization that holds only `mahol-prod`: daily backups for 7 days, no sleeping |
| Vercel | 0: when a limit is reached the site can be paused; more can't be bought | USD 20 a month |
| WhatsApp | about USD 15 per 1,000 codes (unconfirmed rate) | the same |
| Alerts, errors, analytics, Terraform state, backup storage (Cloudflare R2, 10 GB) | 0 | USD 29 to 34 a month with phone calls |
| Domain | a yearly fee, not checked | the same |

Upgrading the present Supabase organization would bill every active project in it, so a separate one is cheaper. Better Stack calls its free plan "for personal projects". Taxes and card fees are not included.

**Backup route: SendPK Short Code** (optional, not in this phase). Needs an NTN, CNIC, face photo and signed forms. Facts read 2026-12-26 from its own pages; its claims ("PTA-Approved", "99.9%") were not verified.

What the SendPK API means for the adapter:
- `https://sendpk.com/api/sms.php` takes the key as a normal parameter, not a header. Use POST, so it never lands in a URL log.
- Every message needs an approved `template_id`, one for English and one for Urdu. Only the code, expiry and brand name may vary; free text is refused.
- Success is `OK ID:<n>`; errors are numbers (1 key, 7 recipient, 8 no credit, 9 and 12 rejected).
- No delivery webhook is mentioned, only a status lookup. No spending cap is mentioned either, but credit is prepaid, so the balance is the cap.
- They keep message content up to 90 days ("OTPs typically far sooner") and API logs up to 12 months. The privacy text must name every provider we use, Meta included.

### 5B.3 Accounts to open, in this order

Abdullah opens them. Secrets go into the service's own prompt, never into chat. "Blocks" says what can't be finished without it.

| # | Account | For | Cost | What Abdullah does | Blocks |
|---|---|---|---|---|---|
| 1 | Meta business account, verified | WhatsApp codes | 0 to open | Create it in the registered business's name, upload the papers, wait for approval | Every real sign-in |
| 2 | A phone number for the sender | WhatsApp codes | A SIM | A number not used with WhatsApp; receive the confirmation code | 3 |
| 3 | WhatsApp Business Platform (Meta developer app) | Sending | about USD 0.015 per code | Add a payment card, create a permanent access token at the prompt I give. I prepare the two templates (en, ur) for you to submit | R3's live test |
| 4 | Contact mailbox | Legal pages, appeals | 0 | Create `hello@amitrixlabs.com` and check that it receives mail | First outsider |
| 5 | Supabase production project | Database and sign-in | 0 | New project `mahol-prod`, region Mumbai (`ap-south-1`), in the free slot. **Create it only when R1 to R4 and R7 are merged**, or it goes to sleep unused | R5 |
| 6 | HCP Terraform | Stores the infrastructure state, which contains secrets | 0 | Create the organization, `terraform login`, enter the variables in its website | R5, step 1 |
| 7 | Vercel | The website | 0 | Nothing new: Terraform adds a project to the present account | R5 |
| 8 | Cloudflare | Bot check for the production address; private storage for backups; later DNS | 0 | Create the widget and a private R2 bucket, store the keys with the prompts I give | First sign-in, backups |
| 9 | Better Stack | Uptime and alerts | 0 | Create the account and a token | Alerts |
| 10 | Sentry, PostHog | Errors; analytics and feature flags | 0 | One organization and project each | Error alerts, flags |
| 11 | Domain | The public address | Yearly fee | Buy it | First outsider |
| - | SendPK | Optional backup route | Rs 10,000 | Nothing now | Nothing |

Also needed: a few phones with WhatsApp whose owners agree to the test, with numbers from Jazz, Zong, Telenor and Ufone.

**Start with 1 today.** It is the only step whose length we don't control.

### 5B.4 Settings the first release needs

Names only. R1 turns this into a checked list in `docs/runbooks/deploy.md` and a script that reports what is missing, without values.

| Where | Name | State |
|---|---|---|
| GitHub `production`, variables | `SUPABASE_PROJECT_REF`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `PRODUCTION_URL`, `SMS_PROVIDER` = `whatsapp`, `SEND_SMS_HOOK` = `on`; optional `PRODUCTION_DOMAIN`, `SENTRY_ORG`, `SENTRY_PROJECT` | read by `release.yml` or Terraform today; empty |
| GitHub `production`, variables | `VAPID_SUBJECT`, `WHATSAPP_PHONE_NUMBER_ID`, the two template names, the public key that encrypts backups | **missing from `release.yml`** |
| GitHub `production`, secrets | `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_SECRET_KEY`, `VERCEL_TOKEN`, `SEND_SMS_HOOK_SECRET`, `PURGE_SECRET`, `RATE_LIMIT_PEPPER`; `VERCEL_AUTOMATION_BYPASS_SECRET` if deployments are protected; optional `SENTRY_AUTH_TOKEN` | read today; empty |
| GitHub `production`, secrets | `NOTIFY_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `WHATSAPP_ACCESS_TOKEN`, the backup storage keys | **missing from `release.yml`**. New values, never staging's |
| GitHub `production`, secret | `SMS_HOOK_PROBE_PHONE` | **second release only.** It must be a phone that already has a production account. Until then Auth's limit stays at 30 and the run warns |
| Vercel production project | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SITE_URL`, `APP_ENV`, `NEXT_PUBLIC_APP_ENV` | set by Terraform |
| Vercel production project | `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | **missing from Terraform**; `release.yml` refuses to build without them |
| Vercel production project | `LOG_HASH_SALT`, and Sentry and PostHog keys when the accounts exist | salt **missing from Terraform** |
| Never in production | `SMOKE_BYPASS_SECRET`, `FLAG_OVERRIDES`, `ENABLE_DEBUG_ROUTES`, test OTP numbers, the seed | the script checks this |
| Production Auth | phone sign-in on, phone confirmations on, `disable_signup` = true until the hook is on, per-address limits 1000 and 300 | by hand today; R1 puts them in Terraform |
| Production database | `app_settings.sms_sends_per_hour` | **30 during the invited beta.** One address may ask for 30 codes an hour too, so one person could use up everyone's. Before public sign-up raise it well above 30, or lower `otp_ip` |
| Production database | `app_settings.public_signup` | stays `false`. **It is one switch for the whole country**: opening it opens every city at once. `docs/ops.md` §10.5 calls the flag per city, which was never built |

### 5B.5 What Terraform would create in production

After R1's correction, nothing before Abdullah applies it:

- **Supabase:** takes over the project made by hand in the dashboard (`terraform import`), and sets its Auth and Data API settings. This solves point 6: the keys exist before the first apply.
- **Vercel:** one new project `mahol`, region Mumbai, not connected to Git, with the variables above. The domain only once it exists.
- **Better Stack:** 3 monitors (health, the landing page because it reads the database, sign-in), a fourth with a canary plan, and one heartbeat.
- **GitHub:** the variables and secrets of the environment `production`, and the approval rule if R1 confirms that it is free.
- **Not touched:** anything in staging, `linkedos`, DNS.

### Wave 1: can start before any account exists

**R1 Terraform and the release pipeline** · agent `platform-engineer` (opus: it handles sign-in and production) · owns `infra/`, `.github/workflows/release.yml`, `.github/workflows/deploy-staging.yml`, `scripts/supabase/`, `docs/runbooks/deploy.md`, `docs/runbooks/ci-cd.md`, `docs/runbooks/rollback.md` · reads §7.4, §10.3, §10.4, §11.1
> 1. Two Vercel projects: each root creates or attaches to its own. No custom environment, no Git connection. Production creates `mahol`. The staging root describes `mahol-staging` as it is and is only planned, not applied.
> 2. Supabase: import instead of create, and document the order (project by hand, keys, import, plan, apply). Enable phone sign-in without Twilio, keep confirmations on, set the per-address limits. Add the Turnstile and log salt variables.
> 3. `release.yml`: configure `notify` like staging does (function secrets, Vault, shape checks, both or neither) and pass the VAPID public key to the build. Add the provider's settings to "Configure send-sms" in both workflows. Fail, instead of accepting `not_configured`, once the secrets are set.
> 4. **Keep the hook on in a rollback** when the version coming back writes allowances, which every tag from the first release on does. Switch it off only when Auth has a real provider of its own. Prove both paths with tests of the scripts. State in the runbook what happens in the first release, which has no earlier version to return to.
> 5. A read-only script that lists missing, forbidden and staging-equal settings by name, run as the first step of a release. To compare secrets with staging use fingerprints made inside each run, never values in a log.
> 6. Free or Pro is a setting. On the free plan a release stops unless a backup from the last 24 hours exists (R4). The very first release has nothing to back up and says so.
> 7. Stop a release early, with a clear message, when the Supabase project is paused.
> 8. Check with a read-only call or GitHub's docs whether required reviewers and branch protection are free for this public repository. Report it; don't switch it on.
> 9. Drop staging's fallback to `SUPABASE_SERVICE_ROLE_KEY`: the new key works since run 51942414568. Keys themselves are not deleted or disabled.

*Acceptance:*
- `terraform validate` and `plan` with dummy values pass for both roots; the production plan shows exactly §5B.5.
- Tests: a rollback keeps the hook on; a missing `NOTIFY_SECRET` is named before anything changes; a staging value in production is refused.
- Staging deploys stay green, with the server-key check and direct-call refusal as today.

**R2 Invite-only that works, and the first admin** · agent `web-engineer` (opus: auth) · owns `apps/web/app/(auth)/`, `apps/web/lib/auth-*`, `apps/web/app/admin/`, `apps/web/lib/admin/`, `packages/i18n/messages/`, `supabase/migrations/`, `supabase/tests/`, `docs/runbooks/first-admin.md` · reads §3.4, §3.5, §10.3
> 1. While `public_signup` is off, `/auth/otp` allows a new account for a number on the invite list. Ask the database through a service-role-only function, after Turnstile and the limits. The Before User Created hook stays the real gate. If the check fails, treat the number as not invited.
> 2. An admin-only screen to add, list and remove invites, audited, with numbers partly hidden in lists. Admins only, not moderators or ambassadors.
> 3. The first admin: a runbook Abdullah follows in the Supabase SQL editor. It adds Abdullah's own number to the invites; after signing up in the app, one statement makes that account an admin. The statement refuses to run when an admin already exists, and leaves an audit row.
> 4. Say on the sign-in page that Mahol is invite-only for now. Change "SMS" to WhatsApp wherever a code is mentioned, and say when no code arrives that the number needs WhatsApp. Both languages, Urdu marked for review.
> 5. Set `CONTACT_ADDRESS` once the mailbox receives mail.

*Acceptance:*
- e2e with the flag off: an invited number signs up; an uninvited one gets "invite-only" and no code; a banned but invited one is refused.
- pgTAP allow and deny tests for the new functions. Only admins read or change invites.
- The first-admin steps work on a fresh local database without the seed.

### Wave 2: after R1 and R2 are merged

**R3 WhatsApp adapter** · agent `platform-engineer` (opus) · owns `supabase/functions/send-sms/`, `apps/web/tests/send-sms/`, the "Message provider" part of `docs/runbooks/deploy.md` · reads that part and "What WhatsApp needs" above
> Meta's Cloud API: one template message per code, with the code in the text and in the copy button. Template name per language from settings. Pass on `signal`, don't retry, map the answer to `rejected` or `unavailable`. Never log the number, the code, the token or the reply. Log a dead token, a missing payment method and a reached limit as their own errors, because then nobody can sign in. Meta says "accepted" before it knows whether the number has WhatsApp, so an accepted code can still never arrive; write down how often that shows and whether a delivery webhook is worth building. Built and tested with a fake `fetch` before the account exists. The live test on staging, to the team's own phones, needs accounts 1 to 3 and Abdullah's go-ahead. The interface stays open for SendPK as a second adapter.

*Acceptance:*
- Tests: both languages, the documented error groups, an unknown reply, a timeout, nothing secret in the logs.
- Live on staging with one team phone: the code arrives and signs in; a direct call still sends nothing; the time to answer is measured against the 2.5 seconds we allow.

**R7 All of Pakistan** · agent `web-engineer` (opus: it changes access rules and migrations) · owns `supabase/migrations/`, `supabase/tests/`, `apps/web/app/onboarding/`, `apps/web/app/(shell)/discover/`, `apps/web/app/(shell)/create/`, `apps/web/app/(shell)/profile/`, `apps/web/app/page.tsx`, `apps/web/app/admin/settings/`, `apps/web/app/admin/ambassador/`, `packages/core/src/admin/`, `packages/i18n/messages/` · reads §2.5, §2.6, §3.4, §3.5, §10.3
> 1. **City list.** Seed the main town of every district plus the larger towns, about 150 to 200, from the official census list: English and Urdu name, province or region, and other spellings for search ("Pindi", "D.I. Khan"). By migration, so production gets it too. The Urdu names are drafts for the beta review. All open.
> 2. **Searchable picker**, one component for sign-up, profile, create and Discover: type in English or Urdu, focus cities first, grouped by province, usable by keyboard and screen reader, right-to-left.
> 3. **"My city isn't listed."** The person types its name, picks the nearest listed city and carries on; sign-up never waits. The request goes to a table that only admins read, with one request per person and a length limit. Admins see the names with counts and can add a city.
> 4. **Focus marker.** `cities.is_focus`, separate from open or closed. Peshawar at first; admins change it. The seed-weekend checklist and the ambassador screens show focus cities only. Bulk upload still accepts any open city.
> 5. **Empty city.** Discover shows "No plans in Quetta yet", a button to host the first one, and below it the soonest plans elsewhere: same province first, then focus cities, each with its city name. Audience and blocking rules stay in SQL.
> 6. **Landing page:** one query for all cities instead of one per city.
> 7. **A city that is switched off** keeps its name everywhere. No new sign-ups choose it and no new plans start there. Plans already published stay visible until they end. People who live there keep their account and see the view of point 5 with a short note.

*Acceptance:*
- e2e in both languages: someone from an empty city signs up, sees plans elsewhere, hosts the first plan, and a second person from there finds it. Someone whose city isn't listed signs up without waiting.
- pgTAP: a women-only plan in another city stays hidden from men in the new list; only admins read city requests; a closed city refuses new plans and keeps its old ones.
- The landing page makes the same number of database calls with 4 cities and with 200, and stays inside its speed budget. axe finds no serious issues in the picker.

### Wave 3: after R3 and R7 are merged

**R4 Alerts and backups** · agent `platform-engineer` (sonnet) · owns `.github/workflows/backup.yml`, `infra/modules/monitoring/`, `docs/runbooks/restore.md`, `docs/runbooks/oncall.md`, one migration for the health job (after R7's) · reads §9.1, §9.3, §10.4
> 1. Free-plan settings: a check every 3 minutes, e-mail, no calls. Phone calls are one variable. Plan limits confirmed in the account.
> 2. One heartbeat for what a web check can't see: a database job every 10 minutes looks at late cron jobs, code sends that fail, our hourly limit nearly used up, and failed pushes. It reports in only when all are fine; silence raises the alert. The message says which check failed, with no personal data.
> 3. **Free limits must be seen, not discovered.** The job also checks the database size and alerts at 70% of 500 MB. A paused database can't report in, so the heartbeat goes silent and raises the alert. The landing-page monitor asks the database every few minutes, which should also keep it awake: Supabase says a few requests a day are usually enough, without a promise. It warns by e-mail about a week before pausing; a paused project can be restored for up to a year. Limits we can't read from code (traffic, monthly users, Vercel usage) go on a weekly checklist.
> 4. **Our own nightly backup**, because the free plan has none: a scheduled workflow dumps the database, encrypts it, and stores it in a private Cloudflare R2 bucket for 7 days. **Never a GitHub artifact and never in the log: this repository is public.** GitHub holds only the encrypting key. Abdullah keeps the decrypting key in two safe places; without it the backups are worthless. The connection goes through Supabase's session pooler, since direct connections are IPv6 only. A backup that is missing, too small or older than 26 hours raises an alert. After an upgrade, Supabase's daily backups take over.
> 5. Files (plan photos, ID photos) are not in Supabase's backups. ID photos are deliberately not backed up. Plan photos: say what is lost.
> 6. Restore drill with made-up data into a local stack. Measure the time. Check three things: the Vault keys (the ban list depends on one), the cron jobs, and accounts deleted after the backup, which come back and must be deleted again.

*Acceptance:*
- Each alert was made to fire once on staging and reached Abdullah's inbox.
- A restore was done and timed, and the runbook corrected from it.
- The privacy text's author is told that deleted data stays in backups for up to 7 days.

Before Wave 4 the `reviewer` checks R1 to R4 and R7 (auth, migrations, workflows, infra): no open High or Critical.

### Wave 4: live, with Abdullah

**R5 First release (invite-only)** · Orchestrator prepares and reads, Abdullah runs
1. Accounts 1 to 10 exist; the settings script reports nothing missing. Abdullah reads the Terraform plan and applies it.
2. **Release v0.1.0** with `SEND_SMS_HOOK=on` and sign-ups disabled. It runs all migrations, builds, tests, promotes, turns the hook on, and watches for 15 minutes.
3. Abdullah turns on the Before User Created hook, and only then allows sign-ups (`infra/MANUAL.md`). Checked by a refused uninvited number.
4. First admin, by R2's runbook. This is the first real code in production.
5. `SMS_HOOK_PROBE_PHONE` is set to that phone. **Release v0.1.1** proves the hook and raises Auth's own limit.
6. **Rollback rehearsal:** roll back to v0.1.0 and sign in again with a real phone. Then return to v0.1.1. If anything fails, fix it before inviting anyone.

**R6 Real-phone test and invites** · Orchestrator writes the sheet, Abdullah runs it

| Check | On a number from each of Jazz, Zong, Telenor, Ufone |
|---|---|
| New account and later sign-in | the code arrives and works, 5 tries spread over a day |
| Time | seconds from tap to arrival; target: 9 of 10 within 30 seconds |
| Text | English and Urdu readable, sender recognisable |
| Limits | a second request too soon is refused politely |

At least once in total: a number without WhatsApp (the page must explain why nothing comes), WhatsApp on a second device, a city outside the focus list, one Android and one iPhone, a push notification, account deletion. The sheet records network, time and result, never a phone number. Then invites go out in small groups: the team, then about 10 people, then 50, each step only on Abdullah's word.

### Order and overlap

- R1 and R2 share no files. R3 and R7 follow: R3 needs R1's workflow changes, and R7 needs R2's migration and texts merged. R4 comes last because it needs both workflows, the monitoring root and R7's migration.
- **Before any account:** all of R1, R2 and R7, R3's code and fake tests, R4's code, the test sheet.
- **Needs accounts:** R3's live test (1 to 3), R4's alerts and backup (8, 9), R5 (1 to 10), R6 (4 and 11 too, for outsiders). The restore drill runs on a local stack, so it needs no Supabase slot.
- Every production step stops for Abdullah. Agents run only the tests they touch; full e2e runs in CI. Pause at about 80% of the 5-hour limit on Abdullah's word.

### Phase 2.6 Definition of Done

- [ ] Terraform describes the two Vercel projects as they are; production was applied by Abdullah and a second plan shows no changes.
- [ ] The first release is live, invite-only. An invited number signs up, an uninvited one can't, a direct code request sends nothing.
- [ ] A real WhatsApp code arrived on numbers from Jazz, Zong, Telenor and Ufone, with measured times.
- [ ] Someone in any Pakistani city can join, host there, and finds something to see when the city is empty.
- [ ] A rollback was done in production, and people could still sign in.
- [ ] A push notification arrived from production.
- [ ] Every alert in R4 reached Abdullah once. An encrypted backup is made every night and a restore from one was done and timed.
- [ ] Public sign-up is off and can't be opened while the legal text is a draft.
- [ ] No secret in the repository, logs or chat; the reviewer reports no open High or Critical items.
- [ ] Docs, `phase-2.6-report.md`, tag `phase-2.6-complete`. **Gate (§0.5).**

### Not confirmed yet

Meta's exact rate for Pakistan, its list of accepted Pakistani papers, how long verification takes, and whether a sender may be called Mahol when the verified business is Amitrix Labs. How Better Stack sees a free app run by a business. Whether the monitor alone keeps a free Supabase project awake. Domain prices. Prices are from the vendors' pages on 2026-12-26 unless marked; check them again before paying.

**Sources:** [360dialog on code templates](https://docs.360dialog.com/docs/resources/authentication-messages), [on verification](https://docs.360dialog.com/docs/resources/meta-business-verification), [Vonage on code templates](https://api.support.vonage.com/hc/en-us/articles/30129084631068-Guidelines-and-Eligibility-Criteria-for-Creating-a-WhatsApp-Authentication-Template) · [Supabase pausing](https://supabase.com/docs/guides/platform/free-project-pausing) · [Cloudflare R2 prices](https://developers.cloudflare.com/r2/pricing/) · [SendPK API](https://sendpk.com/api.php), [prices](https://sendpk.com/price.php), [services](https://sendpk.com/services.php), [terms](https://sendpk.com/terms-conditions.php), [SMS policy](https://sendpk.com/sms-policy.php), [privacy](https://sendpk.com/privacy-policy.php) · [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing), [message limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits), [code templates](https://developers.facebook.com/docs/whatsapp/business-management-api/authentication-templates) · [Supabase pricing](https://supabase.com/pricing.md), [billing](https://supabase.com/docs/guides/platform/billing-on-supabase), [backups](https://supabase.com/docs/guides/platform/backups), [restore to a new project](https://supabase.com/docs/guides/platform/clone-project) · [Vercel terms](https://vercel.com/legal/terms), [prices](https://vercel.com/pricing) · [Better Stack prices](https://betterstack.com/pricing) · [GitHub environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
