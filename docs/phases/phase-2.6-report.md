# Phase 2.6 report

Written 2026-12-27 by the Orchestrator. Spec: `docs/phases/phase-2.6.md` §5B. **Built and tested on the test site. The phase is not complete:** most of its Definition of Done needs production, which doesn't exist yet. So there is no `phase-2.6-complete` tag.

## Outcome

Everything that could be built without production accounts is merged, reviewed and live on staging: sign-in with Google or an eight-digit code by e-mail, invites, bans that work without a phone number, all of Pakistan, alerts, encrypted backups, and a release pipeline for production. Abdullah tried Google, a real e-mail code and the admin side on staging on 2026-12-27 and wrote "All done and ok."

The first release and the phone tests remain. They need Abdullah: accounts, Terraform, the release button and real phones.

## Definition of Done

✅ done · 🟡 done as far as staging allows · ❌ needs the live site

| Item | Status | Evidence, and what is missing |
|---|---|---|
| Terraform describes both Vercel projects; production applied, second plan empty | 🟡 | Both roots validate and plan with dummy values (#97, #112). No real plan or apply yet |
| First release live, invite-only; invited people join by Google and by code, others can't; direct calls send nothing | 🟡 | On staging: a real Google account at 04:47 UTC and a real e-mail code at 14:32 UTC on 2026-12-27. Both opened **the same account**; no second one exists. Direct calls are refused on every deploy ([run 52120070786](https://github.com/abdullahamir2308/mahol/actions/runs/52120070786), 31 of 31 smoke tests). Invited and uninvited people: `auth.email.settings.spec.ts`, pgTAP `320`. No release yet |
| Google and codes tried by hand on Android and iPhone, also from links inside other apps | 🟡 | Google by hand on an iPhone. The e-mail code by hand, device not recorded. Not tried: Android, the installed app, links opened inside WhatsApp, Instagram or Facebook (played by a test in `auth.google.spec.ts`) |
| A banned person can't return with the same Google account or address, also after deletion | 🟡 | pgTAP `310` and `350_mailboxes`; the page in `auth.email.settings.spec.ts`. Not tried with a real Google account |
| At the daily e-mail cap people read a clear message, and Google still works | 🟡 | `auth.email.settings.spec.ts`: the message, and members still sign in. The cap itself: pgTAP `350_email_codes` and a parallel test. Not reached with the real sender |
| Anyone in any Pakistani city can join, host, and finds something when the city is empty | ✅ | 208 cities. `cities.spec.ts` in en and ur, pgTAP `360_cities` |
| A rollback in production, and people could still sign in | ❌ | Steps are written (`infra/MANUAL.md`, step 16). Staging's automatic return to the previous version ran for real on 2026-12-27 |
| A push notification arrived from production | ❌ | |
| Every alert reached Abdullah once; nightly encrypted backup; a restore done and timed | 🟡 | A restore from an encrypted backup was done and timed locally with made-up data (`docs/runbooks/restore.md`, "Restore drill"). No alert has reached anyone, and no backup has been stored: both need accounts |
| Public sign-up is off and can't be opened while the legal text is a draft | ✅ | pgTAP `270`; `release.yml` and Terraform refuse it |
| No secret in the repository, logs or chat; no open High or Critical | 🟡 | Whole-phase review and a review of every PR on auth, access, admin, migrations and workflows: none open. **But one secret was public on staging**, see "Known issues", first line |
| Docs, report, tag, gate | 🟡 | This file. The tag waits for the first release |

Tests on main at a5f759b: 2,611 pgTAP, 253 e2e, all green ([run 52118913678](https://github.com/abdullahamir2308/mahol/actions/runs/52118913678)).

## What was built

- **R1 Production setup and release checks** (#97, #101): Terraform for a separate production project, release and rollback without phone sign-in, a script that names missing or forbidden settings.
- **R2 Accounts without a phone** (#98, #99): sign-up gate, limits on new accounts, bans by address and Google account, invites, host ID check, first-admin runbook.
- **R8 Sign-in page** (#100): Google first, the e-mail code second. Phone codes stay in the code and on staging.
- **R7 All of Pakistan** (#103, #104): city list, one picker, plans in other cities, city requests, chat filter words.
- **R4 Alerts and backups** (#102).
- **Review of the whole phase** (#112, #113), then #115 (staff code), #116 (unfinished accounts), #117 (e-mail sender on staging).
- **After Abdullah's test on 2026-12-27** (#118, #119, #121, #122): gaps between picture cards, a home button that isn't about phones, the robot check, and a rare CI failure.

## Decisions made

By Abdullah: all of Pakistan, free sign-in, free plans; on 2026-12-27 also that host ID checks stay on and that unfinished accounts are deleted after 30 days.

By Claude, where the plan was silent. **Abdullah hasn't decided these and can change them** (details in `docs/DECISIONS.md`):

1. E-mail codes have eight digits, because Supabase doesn't count wrong tries per code.
2. 90 codes a day, 30 of them kept for people who have an account.
3. New accounts per hour: 100 in total, at most 40 by e-mail, 20 per connection.
4. "I live in Pakistan" is asked, not checked and not stored.
5. All 208 cities are open from the start, Azad Kashmir and Gilgit-Baltistan included.
6. A closed city keeps its people and published plans, but takes no new ones.
7. The chat filter starts with six words.
8. The home button reads "Join Mahol", because it leads to every way of signing in.

## Known issues and debt

| Severity | Issue |
|---|---|
| Low, staging | The secret key of staging's robot check was stored as its public key from 2026-12-19 to 2026-12-27, so it was in the page, for anyone who could open staging. Abdullah rotated it on 2026-12-27. Cloudflare should drop the old key two hours later, but at 15:58 UTC, 2 hours 42 minutes after, it still didn't call it invalid. To be tested again; if it stays so, staging gets a new widget. The key can only check answers, it lets nobody past the robot check. Production gets a widget and keys of its own |
| Medium, before public sign-up | A new Google account costs nothing, so a banned person can come back with one. Gender is what people say, which matters most for women-only plans |
| Medium, before outsiders | The first admin can't check their own ID, and hosts need a checked one. Either a second moderator does it, or the setting is off for a while |
| Medium | `main` isn't protected on GitHub. Steps: `docs/runbooks/deploy.md`, "GitHub protection" |
| Low | `amitrixlabs.com` has no DMARC record, so codes are more likely to land in spam. It has no mailbox either |
| Low | The deploy's robot-check test sees a wrong site key or address, not a wrong secret key. After a key change ask for one real code by hand |
| Low | Playwright sends staging's Vercel bypass header to every address a page calls (Cloudflare, Supabase), not only to ours |
| Info | All Urdu text is an unreviewed draft (beta review, by Abdullah's choice) |

**Not tested, because it needs accounts:** a real Terraform apply, the release itself, alerts, the upload of backups to R2, the backup's connection to a hosted database, Google's brand check, push from production, code delivery to Outlook and Yahoo.

## Needs from Abdullah

**Decisions**

1. **Address:** `mahol.amitrixlabs.com` (free, recommended) or a Mahol domain (yearly fee). Changing it later means that people install the app and allow notifications again.
2. **Contact mailbox:** which one. `hello@amitrixlabs.com` needs a mailbox service first.
3. **Legal text:** who reviews it. Until then only the team should join.
4. **Second moderator:** who, or switch the ID check off until there is one.
5. **When to start** the first release. See the list below: from the day the database is created, it should go quickly.

**First release, in order.** Every click is in `infra/MANUAL.md`, "Production, step by step".

| # | Who | What | Cost |
|---|---|---|---|
| 1 | Abdullah | The decisions above | 0, or the domain |
| 2 | Abdullah | Accounts and keys: Google (production's address), Resend (a new key), Cloudflare (new widget without `localhost`, storage for backups), Better Stack, HCP Terraform; optional Sentry and PostHog | 0 on free plans |
| 3 | Claude | Prepares names, links and DNS records to paste; puts the contact address and the reviewed text into the app | 0 |
| 4 | Abdullah | **Creates the production database** and switches sign-ups off in it at once | 0 |
| 5 | Abdullah, Claude checks | Enters the settings, then Terraform plan and apply | 0 |
| 6 | Abdullah | Starts release v0.1.0. Claude follows it and reads the logs | 0 |
| 7 | Abdullah | Opens the door for invited people, becomes the first admin | 0 |
| 8 | Abdullah, Claude checks | Backups with a test restore, alerts, protection of `main`, rollback rehearsal | 0 |
| 9 | Abdullah and the team | Phone tests on Android and iPhone (R6) | 0 |
| 10 | Abdullah | Invites: the team, then about 10 people, then 50 | 0 |

**When to create the database (step 4):** only when steps 1 to 3 are done and the release can follow within a few days. Supabase pauses a free project after about a week with little use. After the release, the monitor's visits should keep it awake; Supabase doesn't promise that. A paused project can be restored.

**Before anybody outside the team joins:** reviewed legal text (it must also name the 30 days for unfinished accounts, and backups kept 7 days, at most 35), a contact mailbox that works, the final address, a second moderator or the ID check off, a backup that was restored once, and alerts that arrive.

**Small things:** may I delete the other old local test data (Docker volumes `mahol-qa`, `-qa2`, `-qa28`, `-g4`, `-r7`, `-fixsmoke`, `-w23`, `-w27`, `-unfin`)?

## Cost and usage

Nothing paid. Staging stays on the free Supabase and Vercel plans. New on staging, all free: a Google client, a Resend key (staging may send 10 codes a day), a new Cloudflare secret. Accounts were opened by Abdullah. Production will be free too, until usage grows: then Supabase USD 25 a month, Vercel USD 20 a month, phone-call alerts USD 29 to 34 a month (prices of 2026-12-26, check before paying). Vercel's free plan excludes commercial use, so the day Mahol earns money it needs Pro.

## Proposed plan for next phase

First finish this one: the first release (R5) and the phone tests (R6), the Orchestrator with Abdullah and no code agents, about one session once the accounts exist. Then the tag, and Phase 3 (`docs/phases/phase-3.md`, Android app and beta) with two agents at a time. Neither starts without Abdullah's approval.
