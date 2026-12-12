# Phase 1 e2e coverage map (W1.8)

How to run: `pnpm db:start`, export the local Supabase URL and keys (see the `e2e` job in `.github/workflows/ci.yml`),
build `apps/web` against it, then `pnpm --filter @mahol/e2e run e2e`. Set `E2E_WORKERS=2` on a busy machine.
Everything runs against the production build (`next start`), mobile Pixel 5 profile.

## docs/design.md §2.5 flows 1 to 3

| Flow and step | Spec (all in `e2e/specs/`) |
|---|---|
| 1. Discover lists the city's plans as cards | `discover.spec.ts` (signed-in Discover shows cards) |
| 1. Card opens the plan page, then "Request to join" / "Join" | `flows.spec.ts` flow 1, `plan-page.spec.ts` (joining) |
| 1. Open plan: Join puts you straight in | `plan-page.spec.ts` (open plan), `flows.spec.ts` flow 3 |
| 1. Full plan: waitlist | `plan-page.spec.ts` (full plan), `create.my-plans.spec.ts` (waitlist, promotion) |
| 1. Host approves, capacity warning on the last spot | `golden-path.spec.ts`, `create.my-plans.spec.ts`, `flows.spec.ts` flow 1 |
| 1. Member sees the exact meeting point (and nobody else does) | `golden-path.spec.ts`, `plan-page.spec.ts`, `privacy.spec.ts` (requested, waitlisted, declined) |
| 1. Leave a plan, spot frees up | `create.my-plans.spec.ts` (My plans) |
| 1. Chat, 24h/2h reminders, attendance, rating, Crew | Phase 2 (not built in P1) |
| 2. "+" opens the stepper | `flows.spec.ts` flow 2 |
| 2. Stepper validation, audience rules, drafts, cover (library and upload) | `create.spec.ts`, `create.cover.spec.ts` |
| 2. Publish, share sheet with WhatsApp first | `golden-path.spec.ts`, `plan-page.spec.ts` (sharing) |
| 2. Manage requests (approve, decline, waitlist) | `create.my-plans.spec.ts`, `golden-path.spec.ts` |
| 2. Chat, attendance, Crew prompt | Phase 2 |
| 3. Shared link opens the plan page without login | `plan-page.spec.ts` (logged out), `auth.spec.ts`, `flows.spec.ts` flow 3 |
| 3. Join -> phone OTP -> onboarding with the plan as the return URL | `auth.spec.ts` (new user), `flows.spec.ts` flow 3 |
| 3. Back on the same plan, join completes | `flows.spec.ts` flow 3 (new in W1.8) |

## Privacy rules (docs/00-overview.md §3.5)

| Rule | Spec |
|---|---|
| Women-only and men-only plans are invisible to the other gender (page, Discover) | `plan-page.spec.ts` (audience rules), `discover.spec.ts` |
| `hide_from_men` profile: a man gets "This profile isn't available" at `/u/<id>` | `create.profile.spec.ts` |
| `hide_from_men` host card, Discover card, "who's going" faces, request list | `privacy.spec.ts` (new in W1.8) |
| Exact meeting point only for the host and approved members | `privacy.spec.ts` (new in W1.8) |
| Sign-up closed (invite-only) | `auth.signup-closed.spec.ts` |

The privacy specs assert on the whole page HTML (text, aria-labels, alt text, the streamed React payload), so they keep
holding whichever way the data layer reads profiles.
