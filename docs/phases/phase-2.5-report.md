# Phase 2.5 report

Written 2026-12-26 by the Orchestrator. Spec: `docs/phases/phase-2.5.md` §5A. Staging only; nothing in this phase touched production. **Approved by Abdullah on 2026-12-26.** The staging key (Known issues, Needs 2) was replaced the same day and works (run 51942414568).

## Outcome

The six items that had to be done before real people can sign up are built, reviewed and live on staging. The code no longer blocks public sign-up. What does is accounts and money (a message provider, production), reviewed legal text and a contact address.

Staging deploys failed three times on the way, and each time the previous web version stayed or came back. Those failures uncovered older problems: the server key stored for staging doesn't work, and so the sign-in limits had not been counting there.

## Definition of Done

| Item | Status | Evidence |
|---|---|---|
| A direct Supabase OTP call and a phone change send nothing on staging | ✅ | Checked on every staging deploy: `403 sms_refused: no_allowance` and `403 sms_refused: phone_change_not_supported` ([run 51876816273](https://github.com/abdullahamir2308/mahol/actions/runs/51876816273), 26 of 26 smoke tests, step "Check that direct OTP calls are refused"). The provider account and its Pakistan-only setting stay on the launch list |
| A banned person can't re-join with the same number after deleting their account; an admin can lift a block; no plain numbers stored | ✅ | `e2e/specs/release-journeys.spec.ts` journey 1; pgTAP `240_phone_gate` |
| Reported content survives sender and host deletion until its reports close, never longer than 30 days | ✅ | Journeys 2 and 3, time-shifted; pgTAP. Since #94 also when the content is edited |
| D-2: every moderation action tells the right person, in en and ur | ✅ | `moderation-notices` and `account-status` specs, pgTAP `260`. One exception by choice: when a reported plan is gone because its host deleted the account, nobody is told (#94) |
| CSP enforced on staging with zero violations across all screens | ✅ with a limit | Public and signed-in screens: on staging, every deploy (`security-headers.spec.ts`). Admin console, uploads and live chat: only on the local stack in CI, because staging has no admin test account |
| Legal pages live on staging as marked drafts; consent stored with version and time; public sign-up locked in production while the text is a draft | ✅ | `legal.spec.ts` on staging in both languages; journey 5; pgTAP `270`; a release stops if production Auth could accept sign-ups past the lock (#92) |
| No open High or Critical; pgTAP covers every new policy | ✅ | Whole-phase review plus a review of each PR that touches auth, access rules, admin or workflows. pgTAP 1,977 assertions pass |
| Docs, report, tag, gate | ✅ | This file, `docs/STATE.md`, tag `phase-2.5-complete` |

## What was built

- **G1 Database** (#80, #81): one-time send allowances, hashed-phone ban list, kept copies of reported content, moderation notices, consent record.
- **G2 Legal pages and CSP** (#82): `/terms`, `/privacy`, `/guidelines` as marked drafts in en and ur; the security policy is enforced.
- **G3 Sign-in message lock** (#83, #85, #89): Auth asks our `send-sms` function before any code goes out; provider interface with a test and a disabled adapter; a server-key check before each staging deploy.
- **G3b Message limit** (#86, #91): we count real sends ourselves (30 an hour, at most 500), so nobody can block everyone's sign-in by using up Auth's own limit.
- **G4 Consent, notices, admin screens** (#87).
- **G5 Tests and review** (#92, #93, #94): whole-journey tests, right-to-left fixes, the review's findings.

## Decisions made

All in `docs/DECISIONS.md`. Abdullah approved the plan with its defaults on 2026-12-25. These were made by Claude where the plan was silent, **have not been decided by Abdullah and can be changed**:

1. Banning a deleted account also bans the account that uses the number now. One setting switches it off (`ban_linked_accounts`).
2. Our own hourly message limit, and Auth's raised only while the lock is proven to work.
3. Smoke sign-ins on staging have a limit of their own.
4. The consent check covers the web app, not direct calls to the database API.
5. A moderator sees the name of a deleted plan only after opening the kept copy, because opening is logged.
6. If a reported plan is gone because its host deleted the account, nobody gets a "hidden" notice.
7. Every report on a plan or a person keeps a copy of what was reported, also while it is still online, until the report closes and for 30 days at most.

## Known issues and debt

| Severity | Issue |
|---|---|
| Medium, before launch | One address may ask for 30 codes an hour, and 30 is also the limit for everyone. Raise `sms_sends_per_hour` to what the provider's spending limit allows before public sign-up (`docs/runbooks/deploy.md`, "Hourly message limit") |
| Medium, before launch | In production, Auth's message limit stays at 30 until `SMS_HOOK_PROBE_PHONE` is set, so direct calls could still block sign-ins |
| Low | Staging uses the older service-role key until `SUPABASE_SECRET_KEY` is replaced; then remove the fallback |
| Low | Nothing alerts if someone switches the hook off by hand and leaves Auth's limit high |
| Low | A person who signs in at the hourly limit reads "wait a few minutes"; it can be up to an hour |
| Low | Suspending an account that is already deleted fails with "not found"; use ban |
| Low | Consent records are deleted with the account |
| Low | Staging's web functions log region `pdx1`, although `bom1` is configured. Not looked into; it would make staging slower |
| Low | `e2e/fixtures/db.ts` uses the default local database port unless `SUPABASE_DB_URL` is set. One local test run therefore reached another local stack; every statement failed there and nothing changed |
| Low | The Phase 2 queue that deletes ID photos skips a file whose name was already purged once. If someone could upload again under the same name, that photo would stay (in a private bucket). Fixed for cover photos in #94; not checked for ID photos |
| Info | All new Urdu text is an unreviewed draft (beta review, by Abdullah's choice) |

## Needs from Abdullah

1. **Approve this phase**, or say what to change.
2. Replace the staging key: Supabase dashboard, staging project, Project Settings, API Keys, copy the secret key, then `gh secret set SUPABASE_SECRET_KEY --env staging` and paste it at the prompt.
3. Before real users: a contact address, legal text reviewed by a co-founder or lawyer, a message provider account (WhatsApp first), the production accounts, Better Stack for alerts.
4. Say if any of the seven choices above should be different.

## Cost and usage

No new paid resource. Staging stays on the free Supabase and Vercel plans; one Edge Function (`send-sms`) and one GitHub secret (`SEND_SMS_HOOK_SECRET`) were added. No message was sent to a real number. The 5-hour usage limit stopped the agents once.

## Proposed plan for next phase

Two directions, and they can run one after the other. **Launch preparation** (small, mostly accounts): the first real provider adapter, the reviewed legal text, production infrastructure and the first release, alerts; one or two agents once the accounts exist. **Phase 3** (`docs/phases/phase-3.md`, Android app and beta) as planned, two agents at a time. Recommended: launch preparation first, because the beta needs working sign-in messages. Neither starts without Abdullah's approval.
