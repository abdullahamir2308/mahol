# Phase 1 QA defects (W1.8)

Found while hardening the e2e suite, running the browser walkthrough ([walkthrough.md](walkthrough.md)), measuring bundles and
Lighthouse. Severity: High = data leak, broken core flow or release blocker. Med = a gate or flow is unreliable or misses its budget.
Low = polish or a minor deviation. Info = needs a decision, not a code change.

**Totals: High 0, Med 5 (3 fixed, 1 partly fixed, 1 open), Low 7 (3 fixed, 4 open), Info 1.** No auth, RLS or migration defect was found.

| ID | Sev | Defect | Status |
|---|---|---|---|
| D-1 | Med | Shared local stack rejects OTPs for the fresh-signup numbers 91-93 | **Open** (Orchestrator action) |
| D-2 | Med | e2e session cache keyed by phone only replays sessions from another stack | Fixed in PR #29 |
| D-3 | Low | Golden-path test asserts text that matches two elements | Fixed in PR #29 |
| D-4 | Med | e2e tests time out under CPU load (5 s expect timeout) | Fixed in PR #29 |
| D-5 | Med | `/sign-in` first-load JS was 266.8 KB gzip (budget 150) | Fixed in PR #33 (now 156.8) |
| D-6 | Med | Discover 159.7 and plan page 156.6 KB gzip are above the 150 KB target (within ops.md 170); My plans 174.5, Profile 187.5, Create 231.0 are above both | **Partly fixed** in PR #33, rest open |
| D-7 | Low | Discover LCP about 3.0 s on simulated slow 4G (goal 2.5 s) | **Open** |
| D-8 | Low | `measure-bundle.mjs` crashed on Windows and silently measured a redirect target | Fixed in PR #33 |
| D-9 | Low | Next 16.5 writes `apps/web/AGENTS.md` and rewrites tracked `next-env.d.ts` | Fixed in PR #34 |
| D-10 | Low | Urdu plan page: the full stop after the host name shows before the name | **Open** |
| D-11 | Low | Urdu sign-in: the `+92` prefix sits to the right of the digits | **Open** (design call) |
| D-12 | Low | Back-to-back local e2e runs hit the Auth OTP rate limits (30 SMS per hour) and slow down | **Open** (local config, Orchestrator) |
| D-13 | Info | Docs disagree on the first-load JS budget (150 KB vs 170 KB) | **Open** (decision) |

## Details

### D-1 (Med, open): OTP for +923000000091..93 fails on a stack started before those numbers were added
- Repro: on a local Supabase started before `+923000000091..93` were added to `[auth.sms.test_otp]`, run
  `pnpm --filter @mahol/e2e exec playwright test auth.spec.ts` (the new-user sign-up test), or open `/sign-in` and enter `3000000091`.
- Expected: the code step appears (test OTP `123456`). Actual: "Send code" hangs; the auth container answers 422 `sms_send_failed`
  because its `GOTRUE_SMS_TEST_OTP` only lists 01-05. The container env is fixed at creation, so editing `config.toml` does nothing until restart.
- Cause: environment drift, not a code defect. CI starts a fresh stack and passes.
- Action (Orchestrator): `supabase stop && supabase start` on the shared stack (no data reset needed). I avoided it by running my own isolated stack (`mahol-qa`, ports 563xx).

### D-2 (Med, fixed in #29): e2e session cache replays sessions from another stack
- Repro: run the suite against stack A, then against stack B (or after `db reset`), without deleting `%TEMP%/mahol-w15-e2e-sessions.json`.
- Expected: tests sign in. Actual: every signed-in page redirects to `/sign-in` (4 specs failed: create.cover, discover, golden-path, plan-page audience),
  because cached tokens were keyed by phone only. Fix: the key is now `<supabase url>#<phone>`.

### D-3 (Low, fixed in #29): strict-mode violation in `golden-path.spec.ts`
- Repro: join as a guest on a plan with approval. "Request sent" is in both the toast and the inline join state, so `getByText` matches two elements.
- Fix: assert on `[data-join-state="requested"]`. Observation (no change): the same text appears twice on screen, which is redundant for screen readers.

### D-4 (Med, fixed in #29): flaky timeouts when the machine is busy
- Repro: run the full suite with the CPU near 100% (default workers). "declining waitlist", "draft saved toast" and "Discover clear filters" failed
  because a server action took more than the 5 s expect timeout. Fix: 10 s expect timeout and an `E2E_WORKERS` override. Suite is 70 passed.

### D-5 (Med, fixed in #33): sign-in page shipped supabase-js, zod and the ICU message parser
- Repro: `node apps/web/scripts/measure-bundle.mjs --base http://localhost:<port> --route /sign-in` on a production build.
- Expected: at most 150 KB gzip. Actual: 266.8 KB. Fix: lazy-load the Supabase client, a zod-free phone/OTP check in `@mahol/core`, and precompiled
  messages. Now 156.8 KB (7 KB over the 150 target, inside ops.md's 170; see D-6).

### D-6 (Med, partly fixed in #33): routes still above the budget
- Against the 150 KB in the task brief and `design.md` 2.7.4 (that line is about the shell), Discover and the plan page are 7-10 KB over. Against
  `ops.md` 8.6 (170 KB for Discover and the plan page) they pass; My plans, Profile and Create fail both.
- Gzip KiB before to after: `/` 144.3 to 144.3, `/sign-in` 266.8 to 156.1, `/p/[id]` 165.5 to 156.6, `/discover` 168.1 to 159.7, `/plans` 183.0 to 174.5,
  `/profile` 198.3 to 187.5, `/create` 239.3 to 231.0.
- The framework floor is about 118 KB (react-dom 71, Next client 47), so 150 KB on Discover and the plan page needs more than app-level trims.
  Follow-ups (each a small PR): move zod off the client for `/create`, `/profile` and `/onboarding` (about 27 KB each, needs async validation);
  stop client `useTranslations` in `packages/ui` (category rail, select, error state, toast; about 8 KB); then re-measure.
  `e2e/specs/bundle-budget.spec.ts` ratchets the current numbers so they cannot grow.

### D-7 (Low, open): Discover is slower than the 2.5 s LCP goal
- Repro: `pnpm --filter @mahol/e2e lighthouse` (signed in as user 01). Median performance 89 locally (87, 89, 94) and 86 on the CI runner; LCP 2.9-3.0 s,
  TBT 249-393 ms. Above the 85 target, but LCP exceeds `design.md` 2.7.4. Not root-caused; first suspects are the first card image and Discover's client JS (D-6).

### D-8 (Low, fixed in #33): measure script problems on Windows
- Repro: point `measure-bundle.mjs` at a signed-in route without a cookie. It followed the redirect and reported the sign-in page as if it were the route;
  and it died with a libuv `UV_HANDLE_CLOSING` assertion because of `process.exit()`. Now it throws on redirects, accepts `--cookie`, and sets `process.exitCode`.

### D-9 (Low, fixed in #34): Next 16.5 generated-file churn
- Repro: run `pnpm dev` or `pnpm build`. A new `apps/web/AGENTS.md` appears and `next-env.d.ts` shows as modified. Fix: `agentRules: false`,
  `experimental.agentUpgrade: false`, `next-env.d.ts` untracked and ignored, typecheck runs `next typegen` first. A unit test pins it.

### D-10 (Low, open): bidi problem in the Urdu host card
- Repro: set the language to Urdu, sign in as any member and open a plan that shows a host (`/p/<id>`). Evidence: `img/37-urdu-host-card.jpg`.
- Expected: "میزبان: Fahad F." with the full stop at the end of the name. Actual: the full stop is drawn before "Fahad" (".Fahad F") because the Latin name
  is a left-to-right run inside right-to-left text and the trailing "." takes the paragraph direction.
- Fix idea: render names inside `<bdi>` (or add Unicode isolates) in `apps/web/app/p/[id]/page.tsx` where `planCard.hostedBy` is interpolated; check the other
  `{name}` messages ("Plans hosted by", requests list) the same way. Names are not translated, so Latin names in Urdu strings will hit this wherever they end a sentence.

### D-11 (Low, open, design call): `+92` prefix position in Urdu
- Repro: open `/sign-in` with the language set to Urdu (`img/38-urdu-signin.jpg`). The prefix is at the start edge, which is the right in RTL, so the number
  reads "3001234567 +92". `packages/ui/src/components/phone-input.tsx` says this is on purpose ("prefix sits at the start edge"). Digits are correctly left-to-right.
  Ask design whether the prefix should stay left of the digits in both languages.

### D-12 (Low, open, Orchestrator): local OTP rate limits make repeated e2e runs slow and flaky
- Repro: run `pnpm e2e` twice, or the suite and the walkthrough, within an hour on the same local stack. Each worker signs in through the real OTP API
  (`signInWithApi`), and `supabase/config.jsonc` caps `sms_sent` at 30 per hour (and `sign_in_sign_ups` / `token_verifications` at 30 per 5 minutes per IP).
- Expected: the second run is as fast as the first. Actual: the API answers 429 and the fixture waits 5.5 s per retry (up to 6), so single tests take
  12-31 s and one timed out at 30 s (`create.profile.spec.ts`, "a verified host's profile shows the badge"; it passed in 2.5 s when rerun later). Not a product bug,
  and CI starts a fresh stack.
- Fix idea (auth config, so not done by me): raise `sms_sent`, `sign_in_sign_ups` and `token_verifications` in the local `supabase/config.jsonc`
  (these keys are local-only), or have the fixtures sign test users in with a password instead of an OTP.

### D-13 (Info, open): conflicting budget figures
- `docs/design.md` 2.7.4 says the shell's initial JS stays at or under 150 KB gz; `docs/ops.md` 8.6 says 170 KB for Discover and the plan page. The task brief used 150 KB
  for both. Pick one number and scope so the ratchet in `bundle-budget.spec.ts` can become a hard budget.

## Checks that held (no defect)
- A man cannot see a women-only plan: not in Discover, and `/p/<id>` says "This plan isn't available" (walkthrough 6.1, plus `privacy.spec.ts` in PR #29, and `plan-page.spec.ts`).
- A `hide_from_men` profile is "not available" to a man with no name in the page source; visible to a woman (6.3, 6.4). Her name also stays out of host cards, the facepile and the Discover card.
- The exact meeting point is hidden for requested, waitlisted and declined members and strangers; only approved members see it (4.1, 4.4, `privacy.spec.ts`).
- Every mobile step: no sideways scroll, no console error, no page error, no 5xx. Landing and plan page Lighthouse medians are 96-99.

## Not covered (risk left)
Real SMS delivery (test OTP only), real devices and Safari/iOS (Chromium only, Pixel 5 profile in the suite), PWA install and offline, push, an axe/screen-reader
accessibility audit, load or concurrency tests beyond `join_plan` in pgTAP, and anything on staging or production (no web deploy exists yet).
The walkthrough ran on a local production build with the bundle trims from #33 applied.
