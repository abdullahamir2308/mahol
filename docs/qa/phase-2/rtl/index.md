# W2.7 RTL and localisation pass: screenshots and results

Every screen below was loaded on the Pixel 5 profile (393 px wide, deviceScaleFactor 1) in English (LTR) and Urdu (RTL) against a local Supabase stack with seeded data. 100 captures ran (32 main screens saved here, 18 state screens checked but not saved to keep this folder small). Result of the final run: **0 findings** in `results.json`.

Reproduce: start the web app against a local stack, then `E2E_SUPABASE=1 CAPTURE_URL=http://localhost:3000 pnpm --filter @mahol/e2e exec playwright test -c capture/playwright.capture.config.ts rtl` (script: `e2e/capture/rtl.capture.ts`). Set `RTL_SCRATCH=<dir>` to also keep every capture, including the state screens. Images are palette PNGs, about 1.9 MB for the folder.

## What each capture checks

- `<html lang>` and `dir` match the locale; no horizontal overflow at 393 px.
- Text spilling out of a fixed-height box (buttons, pills, cards, tabs, chat bubbles, tiles).
- Urdu text with line-height below 1.7 (design.md §2.2).
- Icons squeezed out of shape (a square icon that is not square).
- axe-core with colour contrast on (WCAG 2.2 AA), and console errors.

## Fixes made in this pass

1. **Urdu line-height.** Tailwind's `text-sm`, `text-base`, `text-xl` ... set their own line-height from `--text-*--line-height`, which beat the `:lang(ur)` rule (1.43 to 1.5 in chips, tabs, cards). `packages/ui/base.css` now overrides those variables and `--leading-*` inside `:lang(ur)` (1.7 to 1.75).
2. **Names in RTL.** Latin names such as "Saad H." were reordered next to Urdu text; every place that shows a person name now wraps it in `<bdi>` (requests, attendance, crews, blocked list, admin users and verifications).
3. **Mirrored direction icons.** Sign-out icon (safety) and a story arrow were not mirrored. A new test fails when ArrowLeft/Right, Chevron*, SendHorizontal, LogOut/LogIn, Reply/Forward or Undo/Redo lack an `rtl:` flip.
4. **Physical CSS guard.** `logical-css.test.ts` now also rejects `object-`, `bg-`, `origin-` left/right, gradients to l/r, camelCase `marginLeft` style props, `textAlign: "left"` and `{ left: ... }`, and scans `apps/web/components` as well.
5. **Chat day separator** was `li role="separator"` (axe `list`, serious); now a plain list item.
6. **Attendance toggle divider** missing in RTL (`rtl:divide-x-reverse` is wrong with the already-logical `divide-x`).
7. **DateTile** month and day no longer clip with Urdu text; **offline page** Urdu line-height 1.8.
8. **Notifications settings link** rendered its gear 4px wide; `buttonClassName({ size: "icon" })` is the square 44px target.
9. **Catalog.** One feminine-form fix ("اپنی پروفائل"), 33 dead keys removed (the old `pages.*`, `share.genericMessage` and others), and a test that fails on any key that is missing in `ur`, unused in code, or left in English inside `ur`. Machine-drafted Urdu is tracked in `packages/i18n/messages/ur.review.json` (1381 strings await co-founder review; `pnpm --filter @mahol/i18n review:export` writes the list).

## Bundle (D-13, gzip, production build)

| Route | Before | After | CI ratchet |
|---|---|---|---|
| `/create` | 231.2 | 188.3 | 190 |
| `/verify` | 252.8 | 154.1 | 157 |
| `/settings/safety` | 201.7 | 170.9 | 173 |
| `/plans` | 174.7 | 175.7 | 177 |
| `/profile` | 188.5 | 187.8 | 189 |
| `/p/[id]/chat` | 193.0 | 192.7 | 195 |
| `/notifications` | n/a | 153.9 | 156 |
| `/crews` | n/a | 143.5 | 146 |

How: the plan rules (zod) and the share sheet load when the form needs them; supabase-js loads when verification photos are sent; zod schemas moved out of the cover, plan and safety modules in `@mahol/core` (`cover-schemas.ts`, `plans-validation.ts`, `safety-schemas.ts`, same exports from the package root) because a module with top-level zod calls is kept whole once any export is used. `/plans` and chat were not the target of this work (+1.0 and -0.3 KB, within measurement noise); their ratchets only moved down or stayed. All signed-in routes are under 200 KB.

## Known, intentional or capture-only

- Fixed bars (bottom nav, RSVP bar) appear in the middle of tall full-page shots; they are viewport-fixed.
- Seed titles and some names are English inside Urdu cards (user-written content, not translated).
- The skip link is `sr-only` until focused and is skipped by the checks.
- Admin pages went through the automated checks above and were only spot-checked by eye.

## Screens

### Public

| Screen | Route | en | ur | Result |
|---|---|---|---|---|
| landing | `/` | [en](img/landing-en.png) | [ur](img/landing-ur.png) | pass |
| sign-in | `/sign-in` | [en](img/sign-in-en.png) | [ur](img/sign-in-ur.png) | pass. Phone field is `dir="ltr"` in both locales (D-11), label and hint follow the page direction. |
| sign-in-code | `/sign-in` | [en](img/sign-in-code-en.png) | [ur](img/sign-in-code-ur.png) | pass. "+92 300 0000004" stays left-to-right inside the Urdu sentence; code boxes are LTR digits. |
| plan-public | `/p/:id` | [en](img/plan-public-en.png) | [ur](img/plan-public-ur.png) | fix: DateTile month and day lines no longer clip in Urdu (`leading-none` removed for the month, Latin digits keep the sans face). Facts and badges sit on start/end. |
| share-family | `/share/:token` | [en](img/share-family-en.png) | [ur](img/share-family-ur.png) | pass. |
| offline | `/offline.html` | [en](img/offline-en.png) | [ur](img/offline-ur.png) | fix: the generated page set Urdu line-height 1.8 (was 1.6). Regenerated with `pnpm --filter @mahol/web offline`. |

### Onboarding

| Screen | Route | en | ur | Result |
|---|---|---|---|---|
| onboarding | `/onboarding` | [en](img/onboarding-en.png) | [ur](img/onboarding-ur.png) | pass. |

### Browse

| Screen | Route | en | ur | Result |
|---|---|---|---|---|
| discover | `/discover` | [en](img/discover-en.png) | [ur](img/discover-ur.png) | pass after the global line-height fix (chips, tabs, cards, date pills were 1.43 to 1.5 before). Photo badges on start/end; the fixed bottom nav shows mid-image in tall shots (capture artefact). |

### Plan

| Screen | Route | en | ur | Result |
|---|---|---|---|---|
| plan-member | `/p/:id` | [en](img/plan-member-en.png) | [ur](img/plan-member-ur.png) | pass. Date tile, facepile and names isolated with `<bdi>`; RSVP bar is fixed-position, so it appears mid-image in tall shots. |

### My plans

| Screen | Route | en | ur | Result |
|---|---|---|---|---|
| plans-hosting | `/plans?tab=hosting` | [en](img/plans-hosting-en.png) | [ur](img/plans-hosting-ur.png) | pass after the line-height fix (tabs with counts, cards, status pills). |
| requests | `/plans/:id/requests` | [en](img/requests-en.png) | [ur](img/requests-ur.png) | fix: requester names wrapped in `<bdi>` (a name like "Saad H." rendered as ".Saad H" in RTL). |

### After the plan

| Screen | Route | en | ur | Result |
|---|---|---|---|---|
| after-host | `/plans/:id/after` | [en](img/after-host-en.png) | [ur](img/after-host-ur.png) | fix: names in `<bdi>`; attendance toggle lost its divider in RTL (wrong `rtl:divide-x-reverse`; `divide-x` is already logical). |

### Create

| Screen | Route | en | ur | Result |
|---|---|---|---|---|
| create-what | `/create` | [en](img/create-what-en.png) | [ur](img/create-what-ur.png) | pass. Rules and share sheet now load lazily (no visual change). |

### Chat

| Screen | Route | en | ur | Result |
|---|---|---|---|---|
| chat | `/p/:id/chat` | [en](img/chat-en.png) | [ur](img/chat-ur.png) | fix: day separator was `li role="separator"` (axe `list`, serious); now a plain list item. Back and send arrows point the right way in RTL; own bubbles sit on the end side; long unbroken text wraps. |

### Notifications

| Screen | Route | en | ur | Result |
|---|---|---|---|---|
| notifications | `/notifications` | [en](img/notifications-en.png) | [ur](img/notifications-ur.png) | fix: the settings gear rendered 4px wide (a 44px link with `px-5` that `p-0` did not override). Added `size: "icon"` to `buttonClassName`; the capture now flags squeezed icons. |
| notification-settings | `/settings/notifications` | [en](img/notification-settings-en.png) | [ur](img/notification-settings-ur.png) | pass. |

### Crews

| Screen | Route | en | ur | Result |
|---|---|---|---|---|
| crews | `/crews` | [en](img/crews-en.png) | [ur](img/crews-ur.png) | pass. |
| crew | `/crews/:id` | [en](img/crew-en.png) | [ur](img/crew-ur.png) | fix: member names in `<bdi>`. |

### Profile

| Screen | Route | en | ur | Result |
|---|---|---|---|---|
| profile | `/profile` | [en](img/profile-en.png) | [ur](img/profile-ur.png) | pass. Sign-out and other direction icons mirror (guarded by `logical-css.test.ts`). |
| profile-public | `/u/:id` | [en](img/profile-public-en.png) | [ur](img/profile-public-ur.png) | pass. |

### Safety

| Screen | Route | en | ur | Result |
|---|---|---|---|---|
| safety | `/settings/safety` | [en](img/safety-en.png) | [ur](img/safety-ur.png) | fix: sign-out icon mirrored in RTL; blocked list names in `<bdi>` (dropped `dir="auto"`). |
| verify | `/verify` | [en](img/verify-en.png) | [ur](img/verify-ur.png) | pass. supabase-js now loads when the photos are sent (253 KB to 154 KB first load). |

### Admin

| Screen | Route | en | ur | Result |
|---|---|---|---|---|
| admin | `/admin` | [en](img/admin-en.png) | [ur](img/admin-ur.png) | pass |
| admin-reports | `/admin/reports` | [en](img/admin-reports-en.png) | [ur](img/admin-reports-ur.png) | pass |
| admin-verifications | `/admin/verifications` | [en](img/admin-verifications-en.png) | [ur](img/admin-verifications-ur.png) | fix: applicant names in `<bdi>`. |
| admin-users | `/admin/users` | [en](img/admin-users-en.png) | [ur](img/admin-users-ur.png) | fix: user names in `<bdi>`. |
| admin-plans | `/admin/plans` | [en](img/admin-plans-en.png) | [ur](img/admin-plans-ur.png) | pass |
| admin-ambassador | `/admin/ambassador` | [en](img/admin-ambassador-en.png) | [ur](img/admin-ambassador-ur.png) | pass |
| admin-weekend | `/admin/ambassador/weekend` | [en](img/admin-weekend-en.png) | [ur](img/admin-weekend-ur.png) | pass |
| admin-bulk | `/admin/ambassador/bulk` | [en](img/admin-bulk-en.png) | [ur](img/admin-bulk-ur.png) | pass |
| admin-audit | `/admin/audit` | [en](img/admin-audit-en.png) | [ur](img/admin-audit-ur.png) | pass |
| admin-settings | `/admin/settings` | [en](img/admin-settings-en.png) | [ur](img/admin-settings-ur.png) | pass |

## State screens checked but not saved

`after-member`, `chat-locked`, `chat-message-sheet`, `create-audience`, `create-review`, `create-spots`, `create-when`, `discover-city-sheet`, `discover-filtered`, `plan-host`, `plan-not-found`, `plan-other`, `plan-restricted`, `plans-going`, `plans-past`, `report-sheet`, `share-unavailable`, `sign-in-error`. Each was loaded in both locales with the same checks (zero findings).
