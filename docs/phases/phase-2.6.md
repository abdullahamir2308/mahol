# Mahol Phase 2.6

**Status: approved for building by Abdullah on 2026-12-26 15:20 UTC ("start").** Accounts, production infrastructure, migrations and releases, and anything paid still wait for Abdullah. Progress: `phase-2.6-plan.md`. Open points in §5B.2 go ahead on their defaults.

Read with `docs/orchestration.md`, `docs/runbooks/deploy.md` and `docs/phases/phase-2.5-report.md` ("Known issues and debt"). Other docs only where a workstream names a §.

## How to read this file

Workstreams are called R1…R7 (R for release). Each has: the agent type (`.claude/agents/`), the paths it owns, the § it must read, the task prompt to send, and its acceptance criteria. The Orchestrator may merge or split workstreams using §0.4, but must keep every acceptance criterion. Every task prompt is sent with the standard footer of `docs/orchestration.md` §0.7, branch `p2.6/<workstream>`.

## 5B. Phase 2.6 — Production setup and an invite-only first release

**Goal:** a production Mahol that invited people anywhere in Pakistan can sign in to with Google or a code by e-mail, both on free plans before and after launch, that tells Abdullah when it breaks, that can be restored, and that can be rolled back without locking everyone out. Public sign-up stays off.

**Expected agents:** Wave 1 = 2, Wave 2 = 1 (R8, then R7), Wave 3 = 1, Wave 4 = none (the Orchestrator with Abdullah), plus the read-only reviewer. Never more than two code agents at once.

**Out of scope:** public sign-up, the reviewed legal text itself, the Urdu text review, any paid message provider (WhatsApp, SMS), passwords, other countries (time zones, currencies), the Android app, load tests, PITR.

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

**What the new sign-in changes in this list:** points 3 and 4 stop being blockers, because production no longer sends codes by SMS. New ones:

14. **Only phone numbers are understood (blocker).** The sign-up hook refuses any account without a Pakistani number. Invites, the ban list, admin search and ambassador bulk upload work by phone. Without a change nobody could join, or a banned person could come back through Google.
15. **`amitrixlabs.com` can't receive e-mail.** A public lookup on 2026-12-26 found no mail records (MX); its DNS is at Vercel. Any contact address there needs a mailbox service first. Sending codes from it needs DNS records too, but no mailbox.
16. **Hosting doesn't need a checked ID today.** Any active adult can host; "verified host" only matters for plans an ambassador uploads.

**Good news:** the repository is public now, and GitHub's docs say that required reviewers on an environment are free for public repositories. The real approval button that §7.4 wanted no longer needs GitHub Pro. R1 checks this, and branch protection too.

### 5B.2 Decisions

Answered by Abdullah on 2026-12-26:

| # | Decision | Answer |
|---|---|---|
| 1 | Who can join | **All of Pakistan.** Peshawar stays the focus for ground work only, not a limit in the app |
| 2 | Sign-in | **"Go with free options which is valid after launch also"** (15:12 UTC). Read as: **Google first, a one-time code by e-mail second, no passwords, no paid codes.** This replaces the WhatsApp codes chosen earlier the same day. Paid messages are no condition for public sign-up |
| 3 | Production database | **Supabase free plan**, in the slot freed by pausing `linkedos`. Upgrade when usage grows |
| 4 | Website | **Vercel Hobby.** Abdullah was told that the terms allow it only for "personal or non-commercial use" and accepts that. Upgrade when users grow |
| 5 | Contact address | An `amitrixlabs.com` address until there is a Mahol domain. **Recommended: `hello@amitrixlabs.com`**, not a personal address, because it is printed on public pages. It needs a mailbox service first (point 15). It is one setting already (`CONTACT_ADDRESS` in `packages/i18n/legal/index.ts`) |

Still open:

| # | Decision | Recommended default |
|---|---|---|
| 6 | Must every host have an ID checked by hand before the first plan? | **Yes during the beta**, as a switch in admin. It is the strongest free replacement for the phone check. The price: each new host waits for you, and "host the first plan in your city" takes a day instead of a minute |
| 7 | How do we keep it to Pakistan without +92? | People choose a Pakistani city and confirm that they live there. A soft limit, see below |
| 8 | May outsiders join while the legal text is a draft? | Only the team, until a co-founder or lawyer has reviewed it. The code doesn't enforce this for invites |
| 9 | Address | **Free: `mahol.amitrixlabs.com`**, a subdomain of the domain that exists. Google wants a domain that we can prove is ours, and `*.vercel.app` belongs to Vercel. The DNS is already at Vercel, so this is a small step. Moving to a Mahol domain later means that people install the app and allow notifications again |
| 10 | Alerts | E-mail for now. Phone calls (USD 29 to 34 a month at Better Stack) before public sign-up |
| 11 | Terraform for the first production setup | Yes, after R1 corrects it. Staging stays as it is |
| 12 | When to upgrade Supabase | At the first of: 350 MB of data, 70% of any other free limit, or public sign-up. Until then a crash can lose up to one day |
| 13 | Does the city list include Azad Kashmir and Gilgit-Baltistan? | Yes: Muzaffarabad, Mirpur, Gilgit, Skardu and so on, grouped under those names |

**How sign-in works**

*Google (the first, big button)*

- Google's own button gives our page a signed proof, and Supabase turns it into a session. We use this instead of Supabase's redirect, which would show `<project-id>.supabase.co`, "which does not inspire trust" in Supabase's own words. No paid Supabase domain is needed.
- **What people see on Google's page:** until Google has checked our brand, only our web address; afterwards "Mahol" and the logo. The check takes a few business days, and sign-in works without it. We read only name and e-mail, which needs no larger review. The app must be switched from "Testing" (100 people at most) to "In production".
- **Built-in browsers:** Google forbids sign-in inside other apps' browsers, for example a link opened inside Instagram. The page notices, offers the e-mail code there, and explains how to open the normal browser.
- **Android app later (Phase 3):** one more free client id in the same Google project, tied to the fingerprint of the key that signs the app, and the native Google window. Same accounts, same bans.

*Code by e-mail (the second choice)*

- For people without Google, and for built-in browsers. Eight digits (docs/DECISIONS.md, 2026-12-26), typed into the page. No link, because mail apps open links in the wrong browser.
- **Supabase's own sender is not usable:** 2 e-mails an hour on every plan. We need a sender:

| | Resend free | Brevo free |
|---|---|---|
| Per day | **100** | **300** |
| Per month | 3,000 | about 9,000 (300 a day) |
| Look | ours | always carries a "Sent with Brevo" sticker |
| At the limit | refuses with a clear error, sends nothing | stops until the next day |

- **Recommended: Resend**, because a code with another company's sticker looks less trustworthy. Brevo is the free way up when 100 a day is too little: one setting and other DNS records.
- **The cap is real after launch too: 100 codes a day.** So Google comes first, and people stay signed in. We count ourselves and stop at 90: up to 60 for new accounts, the rest kept for people who already have one. At the cap the page says "No more e-mail codes today. Use Google, or try again tomorrow", never a silent failure.
- Google and e-mail with the same address lead to the same account; Supabase links them by itself.

*Phone codes* stay in the code, on staging and in the automated tests. In production they are off, and one setting brings them back. WhatsApp or SMS is a possible later step, not a condition for anything.

**What replaces the phone check, all free**

- Bans by e-mail address and Google account number (R2).
- Turnstile before every e-mail code; limits per address and per connection, as for phone codes today.
- A limit on new accounts per hour, in total and per connection, inside the database, so that a program that skips our page meets it too. It must be generous per connection, because Pakistani mobile networks put many people behind one address.
- Known throw-away e-mail services are refused.
- Hosts are checked by hand during the beta (decision 6). Host approval, reports, reliability and the women-only rules stay as they are.

**Still weaker than a phone check, honestly**

- A banned person can make a new Google account in minutes. A new SIM needs an ID check.
- One person can hold several accounts, and nothing free stops that.
- Gender is what the person says, as today, but a fake account now costs nothing. **This matters most for women-only plans.** Host approval and reports are the protection.
- We can't give the police or a worried guest a phone number.
- The list of throw-away services is never complete.

This is acceptable for invited people. **Before public sign-up, look at the reports of the beta and decide again,** with ID-checked guests for women-only plans as one free option.

**Pakistan only: a soft limit.** The city list holds only Pakistani cities, sign-up asks for one and for "I live in Pakistan", and visitors from abroad see a friendly note. Nobody is blocked by location, because of VPNs, travellers and wrong guesses. Someone abroad who wants in can say yes and get in. While sign-up is by invite, the invite list is the hard limit.

**What it costs now**

| | Now | When usage grows |
|---|---|---|
| Supabase | 0: 500 MB, 50,000 people a month, sleeps when idle, no backups (R4 makes our own) | USD 25 a month in an organization that holds only `mahol-prod`: daily backups for 7 days, no sleeping |
| Vercel | 0: when a limit is reached the site can be paused; more can't be bought | USD 20 a month |
| Sign-in with Google | 0 | 0; no page names a fee or a limit |
| Codes by e-mail | 0, up to 100 a day | 0 with Brevo up to 300 a day; more is paid |
| Alerts, errors, analytics, Terraform state, backup storage (Cloudflare R2, 10 GB) | 0 | USD 29 to 34 a month with phone calls |
| Address | 0 (`mahol.amitrixlabs.com`) | a yearly fee for a Mahol domain, not checked |

Upgrading the present Supabase organization would bill every active project in it, so a separate one is cheaper. Better Stack calls its free plan "for personal projects". Taxes and card fees are not included.

**Free after launch, honestly:** Google sign-in stays free at any size we plan for, e-mail codes up to the daily cap. Supabase and Vercel stay free only up to their limits, and Vercel's terms exclude commercial use, so the day the app earns money it needs Pro.

### 5B.3 Accounts to open, in this order

Abdullah opens them. Secrets go into the service's own prompt, never into chat. "Blocks" says what can't be finished without it.

| # | Account | For | Cost | What Abdullah does | Blocks |
|---|---|---|---|---|---|
| 1 | Google Cloud project (OAuth client) | Sign-in | 0 | Create it with an account that stays with the project, and enter the names and links I prepare. Later press "Publish" and ask for the brand check | Google sign-in |
| 2 | DNS entries for `amitrixlabs.com` (at Vercel) | Our address; proof to Google; permission to send e-mail | 0 | Add the records I list | 1's brand check, 3, R5 |
| 3 | Resend | Sends the codes | 0 | Create the account, add the domain, make a key that may only send, and type it into the prompt I give | E-mail codes |
| 4 | Mailbox service | `hello@amitrixlabs.com` for legal pages and appeals | Not checked yet; I look for a free one | Choose one, add its records, send a test mail | First outsider |
| 5 | Supabase production project | Database and sign-in | 0 | New project `mahol-prod`, region Mumbai (`ap-south-1`), in the free slot. **Create it only when R1, R2, R4, R7 and R8 are merged**, or it goes to sleep unused | R5 |
| 6 | HCP Terraform | Stores the infrastructure state, which contains secrets | 0 | Create the organization, `terraform login`, enter the variables in its website | R5, step 1 |
| 7 | Vercel | The website | 0 | Nothing new: Terraform adds a project to the present account | R5 |
| 8 | Cloudflare | Bot check for the e-mail code; private storage for backups | 0 | Create the Turnstile widget and a private R2 bucket, store the keys with the prompts I give | E-mail codes, backups |
| 9 | Better Stack | Uptime and alerts | 0 | Create the account and a token | Alerts |
| 10 | Sentry, PostHog | Errors; analytics and feature flags | 0 | One organization and project each | Error alerts, flags |
| 11 | Mahol domain | A better address | Yearly fee | Later, when you like | Nothing |

Also needed: a few people on Android and iPhone who agree to test, some with a Google account and some without. **No longer needed:** a Meta business check, a spare SIM, an NTN, SendPK.

**Nothing here waits for a company check any more.** The longest wait is Google's brand check, and sign-in works without it.

### 5B.4 Settings the first release needs

Names only. R1 turns this into a checked list in `docs/runbooks/deploy.md` and a script that reports what is missing, without values.

| Where | Name | State |
|---|---|---|
| GitHub `production`, variables | `SUPABASE_PROJECT_REF`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `PRODUCTION_URL`, optional `PRODUCTION_DOMAIN`, `SENTRY_ORG`, `SENTRY_PROJECT` | read by `release.yml` or Terraform today; empty |
| GitHub `production`, variables | `VAPID_SUBJECT`, the public key that encrypts backups | **missing from `release.yml`** |
| GitHub `production`, secrets | `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_SECRET_KEY`, `VERCEL_TOKEN`, `PURGE_SECRET`, `RATE_LIMIT_PEPPER`; `VERCEL_AUTOMATION_BYPASS_SECRET` if deployments are protected; optional `SENTRY_AUTH_TOKEN` | read today; empty |
| GitHub `production`, secrets | `NOTIFY_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, the backup storage keys | **missing from `release.yml`**. New values, never staging's |
| GitHub `production`, secrets | `RESEND_API_KEY`, the secret of the Send Email hook | **new** |
| Off in production | `SEND_SMS_HOOK`, `SEND_SMS_HOOK_SECRET`, `SMS_PROVIDER`, `SMS_HOOK_PROBE_PHONE` | production sends no codes by phone. Leaving `SEND_SMS_HOOK` unset keeps those steps off |
| Vercel production project | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SITE_URL`, `APP_ENV`, `NEXT_PUBLIC_APP_ENV` | set by Terraform |
| Vercel production project | the Google client id (public) | **new** |
| Vercel production project | `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | needed for the e-mail code; `release.yml` refuses to build without them; **missing from Terraform** |
| Vercel production project | `LOG_HASH_SALT`, and Sentry and PostHog keys when the accounts exist | salt **missing from Terraform** |
| Never in production | `SMOKE_BYPASS_SECRET`, `FLAG_OVERRIDES`, `ENABLE_DEBUG_ROUTES`, test OTP numbers, the seed | the script checks this |
| Production Auth | Google and e-mail on, **phone off**; Send Email hook on; our own e-mail limit instead of Supabase's 30 an hour; `disable_signup` = true until the hook is on | R1 puts them in Terraform |
| Production database | `app_settings.sms_sends_per_hour` | **0**: a second lock, so no SMS goes out even if phone sign-in is switched on by mistake |
| Production database | `app_settings.public_signup` | stays `false`. **It is one switch for the whole country**: opening it opens every city at once. `docs/ops.md` §10.5 calls the flag per city, which was never built |

### 5B.5 What Terraform would create in production

After R1's correction, nothing before Abdullah applies it:

- **Supabase:** takes over the project made by hand in the dashboard (`terraform import`), and sets its Auth and Data API settings. This solves point 6: the keys exist before the first apply.
- **Vercel:** one new project `mahol`, region Mumbai, not connected to Git, with the variables above. The domain only once it exists.
- **Better Stack:** 3 monitors (health, the landing page because it reads the database, sign-in), a fourth with a canary plan, and one heartbeat.
- **GitHub:** the variables and secrets of the environment `production`, and the approval rule if R1 confirms that it is free.
- **Not touched:** anything in staging, `linkedos`, DNS (Abdullah adds the records by hand).

### Wave 1: can start before any account exists

**R1 Terraform and the release pipeline** · agent `platform-engineer` (opus: it handles sign-in and production) · owns `infra/`, `.github/workflows/release.yml`, `.github/workflows/deploy-staging.yml`, `scripts/supabase/`, `docs/runbooks/deploy.md`, `docs/runbooks/ci-cd.md`, `docs/runbooks/rollback.md` · reads §7.4, §10.3, §10.4, §11.1
> 1. Two Vercel projects: each root creates or attaches to its own. No custom environment, no Git connection. Production creates `mahol`. The staging root describes `mahol-staging` as it is and is only planned, not applied.
> 2. Supabase: import instead of create, and document the order (project by hand, keys, import, plan, apply). Production Auth: Google and e-mail on, phone off, Send Email hook on. Add the Google client id, the Turnstile variables and the log salt.
> 3. `release.yml`: configure `notify` like staging does (function secrets, Vault, shape checks, both or neither) and pass the VAPID public key to the build. Fail, instead of accepting `not_configured`, once the secrets are set.
> 4. A release and a rollback work without phone sign-in and without the Send SMS hook. **The Send Email hook stays on in a failed release and in a rollback**: without it Supabase would send by itself, past our limits. The production check refuses a release when phone sign-in is on, Google or e-mail is off, or the e-mail hook is off. Phone codes stay possible behind one setting; the runbook says how to bring them back.
> 5. A read-only script that lists missing, forbidden and staging-equal settings by name, run as the first step of a release. To compare secrets with staging use fingerprints made inside each run, never values in a log.
> 6. Free or Pro is a setting. On the free plan a release stops unless a backup from the last 24 hours exists (R4). The very first release has nothing to back up and says so.
> 7. Stop a release early, with a clear message, when the Supabase project is paused.
> 8. Check with a read-only call or GitHub's docs whether required reviewers and branch protection are free for this public repository. Report it; don't switch it on.
> 9. Drop staging's fallback to `SUPABASE_SERVICE_ROLE_KEY`: the new key works since run 51942414568. Keys themselves are not deleted or disabled.

*Acceptance:*
- `terraform validate` and `plan` with dummy values pass for both roots; the production plan shows exactly §5B.5.
- Tests: a release passes with phone sign-in off and is refused with it on; the e-mail hook survives a failed release and a rollback; a missing `NOTIFY_SECRET` is named before anything changes; a staging value in production is refused.
- Staging deploys stay green, with the server-key check and direct-call refusal as today.

**R2 Accounts without a phone: gate, bans, invites, first admin** · agent `db-engineer` (opus: auth, migrations, concurrency) · owns `supabase/migrations/`, `supabase/tests/`, `packages/db/`, `packages/core/src/admin/`, `apps/web/app/admin/`, `apps/web/lib/admin/`, `docs/runbooks/first-admin.md` · reads §3.4, §3.5, §10.3
> Two PRs: A = database, B = admin screens and runbook.
> 1. **The gate.** The Before User Created hook accepts Google and e-mail accounts, and phone accounts as today (staging, local). It refuses passwords, throw-away e-mail services (a table, filled by migration from a public list with a suitable licence) and anything else. While `public_signup` is off, the address must be on the invite list. Its answers to direct calls never reveal a ban.
> 2. **New-account limits** per hour, in total and per connection (hashed, kept one day), counted in the hook under a lock. Settings in admin. For e-mail accounts the connection is our own server's, so the web route counts those (R8).
> 3. **Bans.** The ban list also holds keyed hashes of the normalised address and of Google's account number. Normalised: small letters, and for Gmail no dots, no "+" part, `googlemail.com` = `gmail.com`. **All known identities are written before an account is deleted,** also when the person deletes it, with the same periods as for phones today. Adding an identity or changing the address checks the list too. "Lift block", reinstating and evidence copies work without a phone. No plain address in the list.
> 4. **Everything else that assumes a phone:** admin search, bulk upload (host by e-mail), data export, moderation notices. A test looks for database functions that fail when the phone is empty.
> 5. **Invites by e-mail:** an admin-only, audited screen to add, list and remove addresses, partly hidden in lists. Phone invites keep working where phone sign-in is on.
> 6. **Host check.** A setting "hosts need a checked ID", enforced in SQL when a plan is published. On in production (decision 6), off on staging unless a test switches it on. ID photos are deleted as today.
> 7. **First admin.** A runbook for the Supabase SQL editor: add Abdullah's address to the invites, sign in, then one statement makes that account an admin. It refuses to run when an admin exists, and leaves an audit row.

*Acceptance:*
- pgTAP: invited and uninvited, Google and e-mail; password sign-ups, unconfirmed addresses and throw-away services are refused; existing phone tests pass unchanged.
- A banned person who deletes the account is refused with the same Google account, the same address, a dotted or "+" version of it, and e-mail instead of Google.
- 50 sign-ups at the same moment never pass the limit.
- The first-admin steps work on a fresh local database without the seed.

### Wave 2: after R1 and R2 are merged, one after the other

**R8 Sign-in page: Google and e-mail code** · agent `web-engineer` (opus: auth) · owns `apps/web/app/(auth)/`, `apps/web/app/onboarding/`, `apps/web/lib/auth-*`, `apps/web/lib/security/`, `supabase/functions/send-email/`, `packages/i18n/messages/`, `tests` for sign-in, one migration · reads §2.5, §3.5, §10.3
> 1. **Google button** first, with a one-time value against replay. Google's host goes into the security policy, with the reason in the PR. Built-in browsers are noticed.
> 2. **E-mail code** second, built like the phone route: Turnstile, limits per address and connection, then a one-time permission to send in the database, then Supabase Auth.
> 3. **Direct calls can't get around it.** A Send Email hook (`send-email`) sends only when it finds and uses up that permission, exactly like `send-sms` in Phase 2.5. A direct call to Supabase sends nothing and uses none of the daily cap. The same for address changes, password resets and every other kind of e-mail Auth can send. Auth's attempt limit for codes is checked and written down.
> 4. **Daily cap** in the database: 90, with 30 of them kept for existing accounts. Resend's own "limit reached" answer gives the same clear page. The sender is one small adapter, so Brevo is a setting. Tests use a fake; no real mail from CI.
> 5. The code e-mail in English and Urdu, plain, with our name, no link, "ignore this if it wasn't you". The code never reaches a log.
> 6. "Mahol is invite-only for now", "I live in Pakistan" with the city, and the note for visitors from abroad, in both languages. 18+, gender and the consent to the terms are asked as today. Google's photo isn't used. The phone form appears only where phone sign-in is on.
> 7. Smoke tests: staging keeps its phone test accounts and gets e-mail test accounts. Production smoke checks that a direct e-mail call sends nothing, and needs no test account. Set `CONTACT_ADDRESS` once the mailbox works.

*Acceptance:*
- e2e in both languages: an invited person joins by e-mail code; an uninvited one gets a friendly page and no account is left; at the cap the page says so and existing accounts can still sign in.
- Direct calls to every Auth address that can send mail: nothing sent, nothing used up.
- The Google path is tested with a proof signed by a test key, or the reason why that is impossible is in the PR. One real Google sign-in on staging by hand, on Android and iPhone.
- No security-policy violations, no serious axe issues, and the page works right-to-left.


**R7 All of Pakistan** (after R8: both change onboarding, texts and migrations) · agent `web-engineer` (opus: it changes access rules and migrations) · owns `supabase/migrations/`, `supabase/tests/`, `apps/web/app/onboarding/`, `apps/web/app/(shell)/discover/`, `apps/web/app/(shell)/create/`, `apps/web/app/(shell)/profile/`, `apps/web/app/page.tsx`, `apps/web/app/admin/settings/`, `apps/web/app/admin/ambassador/`, `packages/core/src/admin/`, `packages/i18n/messages/` · reads §2.5, §2.6, §3.4, §3.5, §10.3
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

### Wave 3: after R8 and R7 are merged

**R4 Alerts and backups** · agent `platform-engineer` (sonnet) · owns `.github/workflows/backup.yml`, `infra/modules/monitoring/`, `docs/runbooks/restore.md`, `docs/runbooks/oncall.md`, one migration for the health job (after R7's) · reads §9.1, §9.3, §10.4
> 1. Free-plan settings: a check every 3 minutes, e-mail, no calls. Phone calls are one variable. Plan limits confirmed in the account.
> 2. One heartbeat for what a web check can't see: a database job every 10 minutes looks at late cron jobs, failed pushes, e-mail codes that fail, the daily e-mail cap at 70%, new accounts near the hourly limit, and any SMS sent although none should be. It reports in only when all are fine; silence raises the alert. The message says which check failed, with no personal data.
> 3. **Free limits must be seen, not discovered.** The job also checks the database size and alerts at 70% of 500 MB. A paused database can't report in, so the heartbeat goes silent and raises the alert. The landing-page monitor asks the database every few minutes, which should also keep it awake: Supabase says a few requests a day are usually enough, without a promise. It warns by e-mail about a week before pausing; a paused project can be restored for up to a year. Limits we can't read from code (traffic, monthly users, Vercel usage) go on a weekly checklist.
> 4. **Our own nightly backup**, because the free plan has none: a scheduled workflow dumps the database, encrypts it, and stores it in a private Cloudflare R2 bucket for 7 days. **Never a GitHub artifact and never in the log: this repository is public.** GitHub holds only the encrypting key. Abdullah keeps the decrypting key in two safe places; without it the backups are worthless. The connection goes through Supabase's session pooler, since direct connections are IPv6 only. A backup that is missing, too small or older than 26 hours raises an alert. After an upgrade, Supabase's daily backups take over.
> 5. Files (plan photos, ID photos) are not in Supabase's backups. ID photos are deliberately not backed up. Plan photos: say what is lost.
> 6. Restore drill with made-up data into a local stack. Measure the time. Check three things: the Vault keys (the ban list depends on one), the cron jobs, and accounts deleted after the backup, which come back and must be deleted again.

*Acceptance:*
- Each alert was made to fire once on staging and reached Abdullah's inbox.
- A restore was done and timed, and the runbook corrected from it.
- The privacy text's author is told that deleted data stays in backups for up to 7 days.

Before Wave 4 the `reviewer` checks R1, R2, R4, R7 and R8 (auth, migrations, workflows, infra): no open High or Critical.

### Wave 4: live, with Abdullah

**R5 First release (invite-only)** · Orchestrator prepares and reads, Abdullah runs
1. Accounts 1 to 3 and 5 to 10 exist; the settings script reports nothing missing. Abdullah reads the Terraform plan and applies it.
2. **Release v0.1.0** with sign-ups disabled. It runs all migrations, builds, tests, promotes and watches for 15 minutes.
3. Abdullah turns on the Before User Created hook, and only then allows sign-ups (`infra/MANUAL.md`). Checked with an uninvited Google account and an uninvited address; both are refused.
4. First admin, by R2's runbook. This is the first real sign-in in production.
5. **Rollback rehearsal:** release v0.1.1, roll back to v0.1.0, sign in again, return to v0.1.1. If anything fails, fix it before inviting anyone.

**R6 Real-phone test and invites** · Orchestrator writes the sheet, Abdullah runs it

| Check | On Android and on iPhone |
|---|---|
| New account and later sign-in | works in Chrome, in Safari and in the installed app |
| Links | opened from WhatsApp, Instagram and Facebook: offers the e-mail code and explains how to open the browser |
| Two Google accounts on one phone | the person can choose |
| Code by e-mail | arrives in the inbox and not in spam, on Gmail, Outlook and Yahoo; time measured |
| Uninvited account | friendly refusal, nothing left behind |

At least once in total: a city outside the focus list, one Android and one iPhone, a push notification, account deletion. The sheet records device and result, never an e-mail address. Then invites go out in small groups: the team, then about 10 people, then 50, each step only on Abdullah's word.

### Order and overlap

- R1 and R2 share no files. R8 needs both. R7 needs R8's onboarding, texts and migration. R4 needs both workflows, the monitoring root and R7's migration.
- **Size:** six work packages (R1, R2, R8, R7, R4, then R5 and R6 with Abdullah), about eight PRs. The sign-in change adds R8 and makes R2 larger; the WhatsApp adapter is gone.
- **Before any account:** all code of R1, R2, R8, R7 and R4, and the test sheet.
- **Needs accounts:** R8's real Google and e-mail check (1 to 3), R4's alerts and backup (8, 9), R5 (1 to 3, 5 to 10), R6 (4 too, for outsiders). The restore drill runs on a local stack, so it needs no Supabase slot.
- Every production step stops for Abdullah. Agents run only the tests they touch; full e2e runs in CI. Pause at about 80% of the 5-hour limit on Abdullah's word.

### Phase 2.6 Definition of Done

- [ ] Terraform describes the two Vercel projects as they are; production was applied by Abdullah and a second plan shows no changes.
- [ ] The first release is live, invite-only. Invited people sign up with Google and by e-mail code, uninvited ones can't, and direct calls to Supabase send nothing.
- [ ] Google and e-mail codes were tried by hand on Android and iPhone, also from links inside other apps.
- [ ] A banned person can't return with the same Google account or address, also after deleting the account.
- [ ] At the daily e-mail cap people read a clear message, and Google still works.
- [ ] Someone in any Pakistani city can join, host there, and finds something to see when the city is empty.
- [ ] A rollback was done in production, and people could still sign in.
- [ ] A push notification arrived from production.
- [ ] Every alert in R4 reached Abdullah once. An encrypted backup is made every night and a restore from one was done and timed.
- [ ] Public sign-up is off and can't be opened while the legal text is a draft. Opening it needs a look at the beta's reports, not a paid message provider.
- [ ] No secret in the repository, logs or chat; the reviewer reports no open High or Critical items.
- [ ] Docs, `phase-2.6-report.md`, tag `phase-2.6-complete`. **Gate (§0.5).**

### Not confirmed yet

That Google sign-in has no fee at any size (no page mentions one). Whether Resend allows business use on its free plan (its price and limit pages name no restriction). Brevo's numbers come from search results of its own pages, which couldn't be opened directly. Whether Supabase's own bot check covers Google sign-in: the plan doesn't rely on it. A free mailbox service for `amitrixlabs.com`. How Better Stack sees a free app run by a business. Whether the monitor alone keeps a free Supabase project awake. Prices are from the vendors' pages on 2026-12-26 unless marked; check them again before paying.

**Sources:** [Supabase: Google sign-in](https://supabase.com/docs/guides/auth/social-login/auth-google), [sign-up hook](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook) · [Google: review and brand check](https://support.google.com/cloud/answer/13461325) · [Google: sign-in rules](https://developers.google.com/identity/protocols/oauth2/policies), [brand](https://support.google.com/cloud/answer/15549049) · [Supabase: own sender](https://supabase.com/docs/guides/auth/auth-smtp), [limits](https://supabase.com/docs/guides/auth/rate-limits), [Send Email hook](https://supabase.com/docs/guides/auth/auth-hooks/send-email-hook), [same address, same account](https://supabase.com/docs/guides/auth/auth-identity-linking) · [Resend limits](https://resend.com/docs/knowledge-base/account-quotas-and-limits), [prices](https://resend.com/pricing) · [Brevo free plan](https://help.brevo.com/hc/en-us/articles/208580669) · Only for a later paid route: [360dialog on code templates](https://docs.360dialog.com/docs/resources/authentication-messages), [on verification](https://docs.360dialog.com/docs/resources/meta-business-verification), [Vonage on code templates](https://api.support.vonage.com/hc/en-us/articles/30129084631068-Guidelines-and-Eligibility-Criteria-for-Creating-a-WhatsApp-Authentication-Template) · [Supabase pausing](https://supabase.com/docs/guides/platform/free-project-pausing) · [Cloudflare R2 prices](https://developers.cloudflare.com/r2/pricing/) · [SendPK API](https://sendpk.com/api.php), [prices](https://sendpk.com/price.php), [services](https://sendpk.com/services.php), [terms](https://sendpk.com/terms-conditions.php), [SMS policy](https://sendpk.com/sms-policy.php), [privacy](https://sendpk.com/privacy-policy.php) · [Meta pricing](https://developers.facebook.com/docs/whatsapp/pricing), [message limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits), [code templates](https://developers.facebook.com/docs/whatsapp/business-management-api/authentication-templates) · [Supabase pricing](https://supabase.com/pricing.md), [billing](https://supabase.com/docs/guides/platform/billing-on-supabase), [backups](https://supabase.com/docs/guides/platform/backups), [restore to a new project](https://supabase.com/docs/guides/platform/clone-project) · [Vercel terms](https://vercel.com/legal/terms), [prices](https://vercel.com/pricing) · [Better Stack prices](https://betterstack.com/pricing) · [GitHub environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
