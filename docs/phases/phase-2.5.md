# Mahol Phase 2.5

**Status: approved by Abdullah on 2026-12-25 with the §5A.2 defaults** (docs/DECISIONS.md). Live status: `docs/phases/phase-2.5-plan.md`.

Read with `docs/orchestration.md` and `docs/phases/phase-2-report.md` ("Known issues and debt"). Other docs only where a workstream names a §.

## How to read this file

Workstreams are called G1…G5 (G for gate), so they don't clash with Phase 2's W2.5. Each has: the agent type (`.claude/agents/`), the paths it owns, the § it must read, the task prompt to send, and its acceptance criteria. The Orchestrator may merge or split workstreams using §0.4, but must keep every acceptance criterion.

Every task prompt is sent with this standard footer (`docs/orchestration.md` §0.7):

> Work only inside the paths you own. Branch `p2.5/<workstream>`; open one PR to `main` using the PR template (G1 opens two); CI must be green. Write tests for everything you add. Don't add dependencies outside §3.2 without saying why in the PR. Return ≤ 25 lines: PR link, what changed, tests added, anything blocked or skipped, follow-ups.

## 5A. Phase 2.5 — Release gate

**Goal:** close the six items that must be done before real people can sign up: the direct sign-in bypass, banned people re-joining, evidence lost when an account is deleted, silent moderation, a content security policy that only reports, and missing legal pages and consent. At the end, public sign-up is blocked only by accounts, money and reviewed legal text, not by code.

**Expected agents:** Wave 1 = 2, Wave 2 = 2, Wave 3 = 1 plus the read-only reviewer. Never more than two code agents at once.

**Out of scope:** the Urdu text review (moved to the beta), production, Better Stack alerts, the Android app, opening any provider account, a real message provider adapter (§5A.2, decision 1).

### 5A.1 What the code looks like today

Checked on `main` at c8ee8b7. Points marked **(scope)** make an item bigger than its one-line description.

1. **Sign-in bypass.** `POST /auth/otp` checks Turnstile and the limits, then calls Supabase Auth. Supabase's own `/auth/v1/otp` can be called directly with the public key and skips both. `private.hook_send_sms` checks the country, but it is a Postgres hook: it can't deliver a message, so it is wired for local and CI only. Hosted projects have no Send SMS hook.
2. **Bans.** A ban is only `profiles.status = 'banned'`. Deleting the account deletes that row, and `hook_before_user_created` checks the country and invites only. **(scope)** The same gap covers suspended people, and people who delete their account while a report about them is still open: afterwards a moderator's "ban" fails with `user_not_found`.
3. **Reported messages.** `delete_my_account` overwrites all of the person's messages at once, reported or not. **(scope)** The web app then deletes the auth user, and `plans.host_id` and `messages.plan_id` cascade. When a **host** deletes their account, their plans and **everyone's** messages in those chats are deleted too, including reported ones. Skipping the anonymise step is therefore not enough; evidence needs its own copy.
4. **Moderation notices (D-2).** `reports_notify` tells only the reporter. Hiding a plan sets it to `cancelled`, so members read "The host cancelled {plan}". **(scope)** `enqueue_notification` drops anyone who isn't active, and the app has no screen for a suspended or banned person, so a notification alone can't reach them.
5. **CSP.** One static policy, report-only, set in `next.config.ts`. **(scope)** Sentry has no account yet, so nothing has been collecting violations from staging. The evidence has to come from browser tests over every screen, not from "a few quiet days".
6. **Legal pages.** None exist. Sign-in shows one sentence about being 18 or older, with no links, and only `is_18_confirmed` is stored: no terms version and no time of acceptance. `/terms` and the others would redirect to sign-in today (`isPublicPath` in `lib/auth-paths.ts`).

### 5A.2 Decisions for Abdullah

Answered 2026-12-25: the defaults below. The contact address (7) is still open, so the placeholder stays.

| # | Decision | Recommended default |
|---|---|---|
| 1 | Message provider | Decide later. This phase builds the provider interface with a test adapter and a disabled adapter. The first real adapter is a small follow-up PR once an account exists. WhatsApp is the main route, as he said; a Pakistani SMS provider can be added as a second adapter |
| 2 | How long a ban blocks the phone number | Until an admin lifts it. An admin can lift it by hand, for example when a SIM has been reissued to someone else |
| 3 | Do suspended people who delete their account also stay blocked? | Yes, for 90 days after deletion. Suspensions have no end date today; a moderator lifts them by hand, and that stays |
| 4 | How long evidence is kept after an account is deleted | Until every report about it is closed, and never more than 30 days after deletion (§3.5), even if a report is still open |
| 5 | Should people be told about warn, hide, suspend and ban, and in what words? | Yes to all four, with the wording in §5A.3. Never say who reported, or that someone did |
| 6 | Must existing accounts accept the terms too? | Yes, once, at their next visit. They are asked again only when the terms change in a way that matters |
| 7 | Contact address for appeals, privacy and legal pages | Needs an answer from Abdullah: one shared mailbox. Until then the pages and notices show a marked placeholder |
| 8 | Who writes the legal text | A co-founder or lawyer (§3.5 already makes the PECA/PTA review a co-founder task). Public sign-up can't be opened while the text is still a placeholder (G1, task 5) |

### 5A.3 Proposed notice wording

The Urdu is a draft and joins the beta review. `{plan}` is the plan title.

| Event | Who | English | Urdu |
|---|---|---|---|
| Warn | The person | **A note from Mahol.** Something you posted or did goes against our community guidelines. Please read them before your next plan. | **ماحول کی طرف سے پیغام۔** آپ کی کوئی پوسٹ یا رویہ ہمارے کمیونٹی اصولوں کے خلاف ہے۔ براہِ کرم اگلے پلان سے پہلے یہ اصول پڑھ لیں۔ |
| Message hidden | Sender | **Your message was removed.** A message you sent in {plan} went against our community guidelines. | **آپ کا پیغام ہٹا دیا گیا۔** {plan} میں آپ کا ایک پیغام ہمارے کمیونٹی اصولوں کے خلاف تھا۔ |
| Plan hidden | Host | **Your plan was removed.** {plan} went against our community guidelines, so we took it down. | **آپ کا پلان ہٹا دیا گیا۔** {plan} ہمارے کمیونٹی اصولوں کے خلاف تھا، اس لیے ہم نے اسے ہٹا دیا۔ |
| Plan hidden | Members | **Plan cancelled.** {plan} is no longer going ahead. Mahol cancelled it. | **پلان منسوخ۔** {plan} اب نہیں ہوگا۔ اسے ماحول نے منسوخ کیا ہے۔ |
| Suspended | Screen after sign-in | **Your account is paused.** You can't use Mahol for now because of activity against our community guidelines. To ask for a review, write to {contact}. | **آپ کا اکاؤنٹ عارضی طور پر بند ہے۔** ہمارے کمیونٹی اصولوں کی خلاف ورزی کی وجہ سے آپ فی الحال ماحول استعمال نہیں کر سکتے۔ نظرِ ثانی کے لیے {contact} پر لکھیں۔ |
| Banned | Screen after sign-in | **Your account is closed.** We closed it because of activity against our community guidelines. To ask for a review, write to {contact}. | **آپ کا اکاؤنٹ بند کر دیا گیا ہے۔** ہم نے اسے کمیونٹی اصولوں کی خلاف ورزی کی وجہ سے بند کیا ہے۔ نظرِ ثانی کے لیے {contact} پر لکھیں۔ |
| Blocked number at sign-up | Sign-in page | This number can't be used to join Mahol. For help, write to {contact}. | یہ نمبر ماحول میں شامل ہونے کے لیے استعمال نہیں ہو سکتا۔ مدد کے لیے {contact} پر لکھیں۔ |

### Before Wave 1

On approval the Orchestrator writes `docs/phases/phase-2.5-plan.md`, records the §5A.2 answers in `docs/DECISIONS.md`, points `docs/STATE.md` at Phase 2.5 and adds this file to the doc map in `CLAUDE.md`. No new service account is needed.

### Wave 1

**G1 Database: gate, bans, evidence, notices, consent** · agent `db-engineer` (opus) · owns `supabase/migrations/`, `supabase/tests/`, `supabase/seed.sql`, `packages/db/` · reads §3.4, §3.5, §10.3
> Two PRs. PR A = tasks 1–2, PR B = tasks 3–5. Forward-only, expand/contract.
> 1. **One-time send allowance.** A private table of allowances keyed by a hashed phone (2-minute life, single use). Service-role-only RPC to write one, and a service-role-only RPC for the hook that, in one transaction, checks the country with `private.phone_is_allowed` and uses up the allowance. Repeating the same webhook id returns the same answer. A pending phone change is refused: the app has no such feature. Keep `private.hook_send_sms` for local and CI. Clean up expired rows by cron.
> 2. **Phone ban list.** Store HMAC-SHA256 of the phone, never the phone. A plain hash is not enough, because Pakistani mobile numbers can all be tried in minutes. The key is generated inside the database into Vault, so nobody handles it; document that losing it empties the ban list. Banning adds the number; suspending adds it when the account is deleted; reinstating removes it. `hook_before_user_created` refuses a listed number with `phone_blocked`, invites included. An admin-only RPC lifts a block from a typed phone number, audited. Backfill people who are already banned.
> 3. **Evidence copy.** When a message, plan or profile with an open report is anonymised or deleted, by any route including the host cascade, first copy what the moderator needs into a private evidence table: message text or plan title and description, first name, times, and the hashed phone of the person reported. Moderators read it through an audited RPC only. `moderate_report` with "ban" works on a deleted account by using the stored hash. An hourly job deletes evidence when its last open report closes or 30 days after deletion, whichever is first.
> 4. **Notices.** New types `moderation_warning`, `moderation_message_hidden`, `moderation_plan_hidden` (host) and `plan_removed` (members, instead of `plan_cancelled`). Cover `moderate_report` and `hide_message`. Payloads never hold the reporter or the moderator's note. A host cancelling their own plan still sends `plan_cancelled`. A caller-only RPC returns the caller's account status, so the web app can show the right screen to suspended and banned people.
> 5. **Consent record.** Table of acceptances (user, document set version, locale, time), append-only, readable by its owner and included in `export_my_data`. The current version and an `is_placeholder` flag live in the database. Accepting is an RPC; `complete_onboarding` gets a new optional version argument (expand step, the old call keeps working until G4 ships). `app_settings.public_signup` can't be set to true while `is_placeholder` is true, except on local, CI and staging, which are marked by an explicit setting that is off by default.

*Acceptance:*
- pgTAP allow and deny tests for every new table, function and policy; the 1,492 existing assertions still pass.
- Two simultaneous sends on one allowance: exactly one passes (real-concurrency test).
- A banned person deletes their account and is refused at sign-up; after an admin lifts the block, they can join.
- A reported message survives deletion of the sender's account and of the host's account, is readable only by moderators, and is gone at 30 days (time-shifted test).
- No table or log holds a plain phone number that didn't before.

**G2 Legal pages and CSP** · agent `web-engineer` (sonnet) · owns `apps/web/app/(legal)/`, `packages/i18n/legal/`, `apps/web/lib/security/`, `apps/web/next.config.ts`, `apps/web/lib/auth-paths.ts`, `e2e/specs/security-headers.spec.ts`, `e2e/specs/legal.spec.ts` · reads §2.2, §3.5 (Legal)
> 1. `/terms`, `/privacy` and `/guidelines`, public, static, en and ur, RTL. Text lives in `packages/i18n/legal/{en,ur}/`, so reviewed text is a file swap. Write only headings and one-line descriptions of what each section must cover; don't invent legal text.
> 2. While text is a placeholder: a visible "Draft, not yet reviewed" banner in both languages, and `noindex`.
> 3. Links from the landing footer, sign-in, and Settings (S18).
> 4. Enforce the CSP: switch the header key to `Content-Security-Policy`, merge the separate `frame-ancestors` header into it, and keep it static with no nonce (DECISIONS 2026-12-22). Keep a build-time switch back to report-only for a fast rollback, documented in `docs/runbooks/rollback.md`.
> 5. Before switching, extend the violation test to every signed-in screen, the admin console, `/verify` uploads, chat (Realtime websocket), Turnstile and the service worker. Fix causes; don't widen the policy without saying why in the PR.

*Acceptance:*
- All three pages open signed out, in both languages, with the draft banner, inside the existing JS budgets.
- Zero CSP violations across the screens above with the policy enforced, in CI and in the staging smoke run.
- An injected script from an unlisted host is blocked (test).

### Wave 2 (after both G1 PRs and G2 are merged)

**G3 Send SMS hook and message providers** · agent `platform-engineer` (opus: auth) · owns `supabase/functions/send-sms/`, `supabase/functions/_shared/`, `apps/web/lib/auth-otp*`, `apps/web/app/(auth)/auth/otp/`, `apps/web/lib/rate-limit-server*`, `scripts/supabase/`, `.github/workflows/deploy-staging.yml`, `.github/workflows/release.yml`, `docs/runbooks/deploy.md` · reads §9.3, §16
> 1. `send-sms` Edge Function: verify the Standard Webhooks signature and timestamp, call G1's RPC, and only then send. Refuse everything on a bad signature, a missing allowance, a blocked country, a missing setting or a database error. Finish inside Supabase's 5-second limit, and never ask Supabase to retry.
> 2. Provider interface: `send({ to, code, locale })` returning a typed result. Pass the code and language, not finished text, because WhatsApp sign-in messages use pre-approved templates. Two adapters: `test` (keeps messages in memory, local and CI only) and `disabled` (always answers "can't send"). The adapter is chosen by one setting; a deployed environment refuses `test`.
> 3. `/auth/otp` writes the allowance right before calling Supabase Auth, after Turnstile, country and limits. If the write fails, no code is sent. Unlike the limiter, this step fails closed.
> 4. Staging: extend `hosted-auth-config.mjs` to point Auth at the hook, and the workflow to set its secret. Deploy the function before switching Auth to it. Put the same steps in `release.yml` without running it.
> 5. Confirm on the local stack and on staging, and write down: test numbers still sign in without reaching the hook; how Auth reports a refused send; and whether refused direct calls use up the project-wide hourly message cap or leave unconfirmed users behind. If they do, attackers could block real sign-ins, so propose a fix before the gate.
> 6. Logs carry the outcome and country only: no phone, no code.

*Acceptance:*
- A direct call to `/auth/v1/otp`, and a phone change by a signed-in user, send nothing (integration test locally; repeated on staging).
- The normal flow delivers exactly one code through the `test` adapter.
- Forged, replayed and expired webhook calls are refused.
- The eight staging test numbers still sign in and the smoke run is green.
- `docs/runbooks/deploy.md` explains how to add a provider adapter.

**G4 Consent, notices and moderation screens** · agent `web-engineer` (sonnet) · owns `apps/web/app/onboarding/`, `apps/web/app/(auth)/sign-in/`, `apps/web/app/(auth)/account-status/`, `apps/web/app/(shell)/layout.tsx`, `apps/web/app/(shell)/notifications/`, `apps/web/app/admin/`, `apps/web/lib/admin/`, `apps/web/lib/auth-errors*`, `apps/web/proxy.ts`, `packages/core/src/`, `packages/i18n/messages/`, `supabase/functions/notify/` · reads §2.5, §5A.3
> 1. Onboarding: a required, unticked checkbox to accept the terms and guidelines, with links to all three pages. Store the version through G1's RPC.
> 2. Existing accounts: a one-time acceptance screen before any signed-in page, keeping the page they were heading to. Sign out, download my data and delete account stay reachable without accepting.
> 3. Account status screen for suspended and banned people, with the §5A.3 wording, sign out, download my data and delete account.
> 4. Notification templates (in-app and push, en and ur) for G1's new types, with the approved wording. Regenerate `messages.generated.ts`. Mark the new Urdu for review in `ur.review.json`.
> 5. Admin: show kept evidence with an "account deleted" label and its deletion date, allow "ban" on it, and add an admin-only "lift number block" form. Before a moderator confirms an action, show what the person will be told.
> 6. The `phone_blocked` message on sign-in.

*Acceptance:*
- Nobody reaches a signed-in page without a stored acceptance of the current version (e2e, new and existing account).
- Warn, hide message, hide plan, suspend and ban each show the right text to the right person, in both languages; members of a hidden plan are never told that the host cancelled it (e2e).
- No notice or API response reveals the reporter or the moderator's note.
- axe finds no serious issues on the new screens; RTL screenshots are saved.

### Wave 3

**G5 QA and security review** · agents `qa-engineer` (sonnet) + `reviewer` · owns `e2e/`, `docs/qa/phase-2.5/`
> Whole-journey specs: ban → delete account → sign up again; report → sender deletes → moderator acts; report → **host** deletes → moderator acts; plan hidden → host and members told; first sign-up with consent; new terms version → asked again. Run the reviewer over the phase diff (`/security-review`): hook signature, allowance races, hashed phones, evidence access, consent gate, CSP. Re-run the direct-call bypass test on staging. Look into the two flaky specs of D-6 only if they block CI.

### Order and overlap

- G1 and G2 share no files. G3 and G4 both need G1. They share none either: G3 owns the `send-sms` and `_shared` functions, G4 owns `notify`.
- `packages/i18n/messages/` belongs to G2 for its link labels in Wave 1 and to G4 in Wave 2.
- The reviewer checks both G1 PRs and the G3 PR before merge (auth, RLS, migrations).
- G1 merges PR A, then PR B. Between G1's merge and G4's, staging stores notices that have no template yet; G1 leaves the new triggers off behind a setting that G4's PR turns on.
- Agents run only the tests they touch; full e2e runs in CI. Pause at about 80% of the 5-hour limit on Abdullah's word.

### Phase 2.5 Definition of Done

- [ ] A direct Supabase OTP call and a phone change send nothing on staging, with evidence. DECISIONS 2026-12-21 (direct OTP bypass) is marked closed in code; the provider account and its Pakistan-only setting stay on the launch list.
- [ ] A banned person can't re-join with the same number after deleting their account; an admin can lift a block; no plain phone numbers are stored for this.
- [ ] Reported content survives sender and host account deletion until its reports close, and never longer than 30 days (time-shifted test).
- [ ] D-2 closed: every moderation action tells the right person, in en and ur.
- [ ] CSP enforced on staging with zero violations across all screens.
- [ ] Terms, privacy and guidelines pages are live on staging as marked drafts. Consent is stored with version and time. Public sign-up can't be opened in production while the text is a placeholder.
- [ ] The reviewer reports no open High or Critical items; pgTAP covers every new policy.
- [ ] Docs, `phase-2.5-report.md`, tag `phase-2.5-complete`. **Gate (§0.5).**

### Still needed before real users, after this phase

A message provider account and its adapter, reviewed legal text (en and ur), the contact mailbox, the production accounts and first release, and Better Stack alerts.
