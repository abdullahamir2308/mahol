# Mahol design (§2)

Screens, flows and rules come from the product research. The visual style (§2.2) comes from Abdullah's brand assets in `brand/`.

## 2. Design

### 2.1 Principles

1. **Activity first, faces second.** Plan cards lead with the activity, time, place and spots. Photos are of the activity, not people. Profile photos are optional and can be hidden from men.
2. **Respectable by default.** Calm colours, no dating cues, clear audience tags ("Women only", "Family"). A parent should be comfortable looking at any screen.
3. **Fast on a cheap Android on 4G.** Lightweight pages, at most two font families plus Urdu, no heavy animation, images lazy-loaded and resized.
4. **Thumb-first mobile layout.** Primary actions in the bottom 40% of the screen, ≥ 44px targets.
5. **Bilingual and RTL-ready from day one.** Logical CSS properties (`ms-`, `me-`, `start`, `end`) everywhere; no hard-coded left/right.
6. **Empty states sell.** Cold start is the biggest risk; every empty list offers "Host the first plan" or shows seeded ambassador plans.

### 2.2 Brand and visual style · STATUS: CONFIRMED from Abdullah's brand assets (11 Dec 2026)

Source files live in `brand/` (primary logo, lockups, app icon, two 7-second logo intro videos, and stills taken from the videos). Colours below were sampled from the PNGs. The name is **Mahol** (wordmark: lowercase "mahol"; Urdu: ماحول). Keep it in one i18n key (`brand.name`).

**Brand feel:** warm, calm and minimal. Cream paper, near-black ink, one orange-red accent used sparingly. The mark is six dots in a circle with one open orange ring: *there's a spot for you*. Tagline: **"find your people, find your plan"** (lowercase, as in the logo).

**Colour tokens** (`packages/ui/tokens.ts`):

| Token | Value | Use | Contrast notes |
|---|---|---|---|
| `color.canvas` | `#FBF6EE` | App background (cream) | — |
| `color.sand` | `#EFE9DF` | Secondary background, grouped sections, skeletons | — |
| `color.line` | `#DDD3C4` | Borders, dividers, card outlines | — |
| `color.surface` | `#FFFFFF` (or `#FBF6EE` with a `line` border, as in the lockup cards) | Cards, sheets | — |
| `color.ink` | `#17141F` | Text, primary buttons (ink fill + cream text), icons, dark surfaces | ~17:1 on canvas |
| `color.muted` | `#5A5566` | Secondary text, captions (the tagline colour) | ~6.7:1 on canvas, passes AA |
| `color.accent` | `#F04A22` | The open ring, "spots left" dots, active indicators, focus ring, large numbers, icons | ~3.4:1 on canvas: **not for body text or small labels**; never white text on it (fails AA). Ink text on accent passes (~5:1) |
| `color.accent-text` | `#C2381B` (darkened accent) | Links and small accent text on cream | ~5:1 on canvas, passes AA |
| `color.accent-tint` | `#FDE6DE` | Accent badge background with `accent-text` | — |
| `color.dark.canvas` / `dark.text` | `#17141F` / `#FBF6EE` | Splash, intro, dark lockup; future dark mode | — |

Audience tags (Women only, Family, Men only) use ink or muted text on `sand`/`accent-tint` with an icon, never colour alone. Category tints: derive soft tints that sit on cream (to be drawn in the UI workstream and shown to Abdullah once); keep the accent reserved for "open spot" meaning.

**Light or dark:** the UI is **light (cream) at launch**. The splash screen and logo intro use the dark version (`dark.canvas`), as in the videos and the dark app icon. A full dark mode comes later; define dark tokens now so it is a theme switch, not a rewrite.

**Typography:** the wordmark and tagline are a geometric, rounded, lowercase sans. Ask the designer for the exact font files and licence and use those. Until then, the closest open font to try is **Outfit** (Google Fonts) for headings and the UI, at weights 400/500/700. Headings are sentence case, and the wordmark alone is lowercase. **Urdu:** the lockup uses a Naskh style (ماحول), so use **Noto Naskh Arabic** (not Nastaliq) with line-height ≥ 1.7 for UI.

**Logo usage:**
- The primary lockup (mark + wordmark) goes in the header on the landing page. The app top bar uses the mark alone at 24–28px.
- The Urdu lockup is for the `ur` locale and for marketing.
- Keep clear space of at least one dot-diameter around the logo. Don't recolour the dots. Only the ring is orange.
- The app icon has dark (default) and light versions, and is designed to read at 28px. Use it for the PWA manifest (192/512, maskable), favicon and Android adaptive icon (Phase 3). Export the sizes from the source files; ask Abdullah for SVGs.

**Motion:** the intro draws the mark and wordmark as thin outlines on black, then fills them white with a soft glow, and the ring turns orange last (stills in `brand/stills/`; the videos have audio, which I didn't check). In the app:
- Splash/first launch can play a short version (≤ 1.5s, skippable, respects `prefers-reduced-motion`).
- Loading states use the six-dot mark with dots fading in sequence, as a spinner that matches the brand.
- Don't autoplay the 4K files in the web app; make a light WebM/Lottie version for web use.

**Shapes and layout:** generous rounding (cards ~16–20px, as in the lockup cards; icon squircle), thin `line` borders instead of heavy shadows, lots of cream space, dots as a recurring motif (spots meter = filled dots for taken spots, open orange rings for free spots).

**Still open (defaults applied until Abdullah says otherwise):**
- Reference apps: Luma, Airbnb Experiences, Meetup, Playo and Timeleft, for patterns only (reviewed 12 Dec 2026, see `docs/design-refs/NOTES.md`). The target is to be better than all of them, inside our own brand.
- Imagery: **photo-led** since 12 Dec 2026. Every plan has a cover photo (host upload, or the curated activity library, or the brand fallback). Simple line icons stay in ink. No face-focused imagery in anything we supply. See §2.7.

**Spacing and radius tokens:** `space` on a 4px scale (4, 8, 12, 16, 24, 32, 48); `radius` 10 for inputs, 16 for cards, 999 for chips and pills.

Whatever changes later, these stay fixed: WCAG AA contrast (4.5:1 for text), one stroke icon set (no emoji in the UI), and audience tags that are readable without colour.

### 2.3 Component library (`packages/ui`)

Built on Tailwind + Radix primitives (shadcn/ui pattern) for web; mirrored with React Native primitives in Phase 3. Each component has a Storybook story (or Ladle) with default, loading, empty, error, RTL and long-text states.

`Button`, `IconButton`, `Input`, `PhoneInput` (+92 default), `OtpInput`, `Select`, `Chip`/`ChipGroup` (interests, filters), `Badge` (audience, verified, category), `PlanCard`, `SpotsMeter` ("7 of 10 filled"), `AvatarStack` (initials when no photo), `Sheet` (bottom sheet), `Dialog`, `Tabs`, `BottomNav`, `EmptyState`, `Skeleton`, `Toast`, `DateTimePicker`, `CostSplit`, `ChatBubble`, `ChatComposer`, `ReportDialog`, `LanguageSwitcher`, `SafetyNotice`.

### 2.4 Screens (MVP)

| # | Screen | Key content and states | Phase |
|---|---|---|---|
| S1 | Landing (logged out) | Value prop, 3 live plans preview, "Join Mahol" | P1 |
| S2 | Sign-in | Google, code by email, phone (+92) where it is on; invite-only and "not on the list" states, note inside other apps, resend timer, error states | P1, P2.6 |
| S3 | Onboarding | Name, gender, 18+ confirm, city, interests (≥ 3), language | P1 |
| S4 | Discover (home) | City picker (search in English or Urdu, grouped by province, the same one as in sign-up, profile and create), category chips, "This weekend" / "Next week", plan cards. A city without plans: "No plans in Quetta yet", "Host the first plan", then the soonest plans in other cities with their city name | P1 |
| S5 | Plan page | Activity, time, area, spots meter, cost per person, audience, host card (+verified badge P2), who's going (first names), Join/Request button, Share; exact meeting point only for members | P1 |
| S6 | Create/Edit plan | Stepper: What → When/Where → Spots & cost → Who can join → Review & publish | P1 |
| S7 | Join requests (host) | Pending list, approve/decline, capacity warnings | P1 |
| S8 | My plans | Hosting / Going / Past tabs | P1 |
| S9 | Profile (self + others) | First name + initial, city, interests, plans attended, reliability, crews; privacy-aware | P1 basic, P2 full |
| S10 | Plan chat | Members-only realtime chat, system messages (joined, reminder), report message | P2 |
| S11 | Notifications | Requests, approvals, reminders, "confirm you're coming" | P2 |
| S12 | Post-plan | Mark attendance (host), rate plan, follow people, "Play again with this group?" | P2 |
| S13 | Crew page | Members, upcoming plans, "Create next plan" | P2 |
| S14 | Safety & privacy settings | Hide profile from men, photo visibility, blocked users, family share defaults | P2 |
| S15 | Family share page (public, tokenized) | Plan, venue area, time, host first name + verified badge, member count, expiry | P2 |
| S16 | Host verification | CNIC front/back + selfie upload, status | P2 |
| S17 | Admin console | Reports queue, verification queue, users, plans, cities/categories, ambassadors, feature flags link | P2 |
| S18 | Settings | Language, notifications, delete account, legal pages | P1 basic, P2 full |

### 2.5 Core UX flows

1. **Join flow:** Discover → Plan page → "Request to join" (or "Join" for open plans) → host approves → member sees exact meeting point + chat → reminder 24h and 2h before with "Confirm / Can't make it" → day of: host marks attendance → rating + "Play again?" → Crew.
2. **Host flow:** "+" → stepper → publish → share sheet (WhatsApp first) → manage requests → chat → after plan: attendance → crew prompt.
3. **Share-in from WhatsApp:** link opens plan page without login; join button → phone OTP → onboarding (short) → back to the same plan with the join request pre-filled. Preserve the deep link through auth.
4. **Women's safety flow:** a woman sets "hide my profile from men" → her profile, name and avatar never appear to male accounts (enforced in RLS and views); women-only plans are invisible to men in every API.
5. **Family share:** member taps "Share with family" → creates tokenized link (expires 12h after plan end, 7 days at most; DECISIONS 2026-12-19) → WhatsApp share.
6. **Report:** any user, message or plan → reason → confirmation → admin queue (target SLA 24h) → actions: warn, hide, suspend, ban.
7. **Cancellation:** member cancels → spot freed → waitlist promoted → late cancellation (< 2h) and no-shows lower reliability.

### 2.6 Accessibility, content and localisation rules

WCAG 2.2 AA contrast; labels on every input; focus states; `aria-label` on icon buttons; no colour-only meaning. All copy in `messages/{en,ur}.json` (next-intl); no strings in components. Dates in Asia/Karachi time zone; currency PKR with no decimals. Tone: friendly, short, respectful (no slang that reads as flirting).

### 2.7 Visual direction v2: photo-led · STATUS: approved by Abdullah (12 Dec 2026, PR #26)

Abdullah asked for a more visual, polished UI with a photo for every plan, better than Luma, Airbnb Experiences, Meetup, Playo and Timeleft (see `docs/design-refs/NOTES.md`). The theme, colours, fonts and logo in §2.2 don't change. What changes is layout, hierarchy, imagery and interaction.

#### 2.7.1 What "better than the references" means for Mahol
1. **The photo sells the plan; the dots close it.** Every card and plan page leads with an activity photo, and the **spots meter** (filled ink dots for taken spots, open orange rings for free ones) is our signature, shown big wherever a decision is made. None of the reference apps has a mark that says "there's a spot for you" at a glance.
2. **One reading order everywhere:** photo → title → *when* → *where* → *who's going* → *cost* → action. Cards, the plan page and previews never shuffle it.
3. **Privacy is designed, not an error message.** A locked meeting point, a restricted women-only plan or a hidden profile get calm, finished states with an icon, one sentence and the next step, as Luma does for "register to see address".
4. **What you make is what they see.** The create flow ends with a live preview of the exact card that will appear in Discover and in the WhatsApp preview. No reference app does this.
5. **Fast on a cheap Android.** Every image has a sized variant and a colour placeholder, and nothing shifts while loading (§2.7.4 budgets).
6. **Urdu is first-class.** Every layout is checked in RTL, and photos and overlays mirror correctly (badges move with `start`/`end`).

#### 2.7.2 Layout system
- **Mobile (default):** 16px side gutter; content max width 560px; bottom nav (existing) with the raised ink "+" button.
- **Tablet ≥ 640px:** Discover becomes a 2-column grid.
- **Desktop ≥ 1024px:** the shell switches to a **top bar** (mark + wordmark on the start side; Discover, My plans, a "Host a plan" button, Profile on the end side), and the bottom nav is hidden. Content max width 1200px with 32px gutters. Discover becomes a 3-column grid. The plan page uses **two columns**: content (≈ 7/12) plus a **sticky action card** (≈ 5/12) holding spots, cost and the CTA, like Airbnb's booking card. No screen may look like a phone column in an empty page.
- **Spacing:** keep the 4px scale. Section gap 32px on mobile, 48px on desktop. Card inner padding 16px.
- **Radius:** photos and cards 20px; tiles 16px; inputs 12px; pills 999px. The plan hero on mobile is 24px, and it sits inside the 16px gutter, not full-bleed (Luma), so the cream frame stays.
- **Elevation:** keep thin `line` borders. One soft shadow token is allowed only for floating elements (sticky action bar, sheets, the "+" button): `0 8px 24px rgb(23 20 31 / 0.10)`.

#### 2.7.3 Type scale (Outfit; Noto Naskh Arabic for `ur` with line-height ≥ 1.7)
| Token | Mobile | Desktop | Use |
|---|---|---|---|
| `display` | 32/38, 700 | 44/52, 700 | Landing headline, plan title on desktop |
| `title` | 26/32, 700 | 32/40, 700 | Plan title (mobile), page titles |
| `heading` | 20/26, 600 | 22/28, 600 | Section headings |
| `card-title` | 17/22, 600 | 18/24, 600 | Card titles (2 lines max, then ellipsis) |
| `body` | 16/24, 400 | same | Paragraphs |
| `meta` | 14/20, 500 | same | Time, place, host lines |
| `caption` | 13/18, 500 | same | Pills, helper text |
Numbers (times, prices, spots) use `font-variant-numeric: tabular-nums`. Headings are sentence case.

#### 2.7.4 Imagery
**Cover sources, in priority order**
1. **Host upload** (create/edit step 1). The client resizes with `createImageBitmap` + canvas to WebP (quality 0.82) in two variants: 1600px and 800px on the long edge. Re-encoding strips EXIF, including GPS. Max 2 MB per variant; JPEG, PNG, WebP and HEIC input where the browser can decode it. Simple crop control: 4:3 framing with drag to reposition (no zoom needed at MVP).
2. **Curated activity library:** 4–6 photos per category (24–36 total), chosen in the create flow or assigned automatically and deterministically from the plan id when the host picks none. Activities, places and objects only, with no identifiable faces. Warm, natural light that sits well on cream. Sourced under the **Unsplash License** (free for commercial use, no attribution required). We still keep `apps/web/public/covers/CREDITS.md` with each photo's source URL and photographer. Stored pre-sized (1600w and 800w WebP) plus a dominant colour, in a typed manifest (`packages/core` or `apps/web/lib/covers`). *This adds imagery beyond `brand/` and needs Abdullah's approval in the PR.*
3. **Brand fallback** (an image fails, or a restricted plan): the category tint (below) with the category's line icon at 48px in ink and the six-dot ring motif in the corner. Built only from brand elements, so it never looks broken.

**Ratios and treatment**
- Discover / landing card: **4:3** photo, radius 20 on the top corners (or on all corners when the card has no border).
- Plan hero: **4:3 mobile**, **16:9 desktop**, radius 24 mobile / 20 desktop.
- Compact rows (My plans, requests, search-like lists): **1:1** thumbnail, 64px, radius 14.
- OG image (`/api/og`): the cover photo on the start ~55% with the text block on cream on the end side, plus the spots meter. Restricted or unknown plans keep the generic brand card.
- Overlays on photos are limited to: the **audience pill** (top-start, cream surface + ink text + icon) and, on cards only, a **date tile** (top-end: month caption over day number, cream surface). Never put body text on a photo. Where text must sit on a photo, use a bottom scrim (ink at 0 → 55%) and check contrast ≥ 4.5:1.

**Category tints** (soft, sit on cream, never the accent; ink text on all of them passes AA; for Abdullah's review)
| Category | Tint | Line icon (lucide) |
|---|---|---|
| Sports | `#E3ECDF` sage | `volleyball` |
| Travel & trips | `#DCE8EC` mist | `mountain` |
| Tech & startups | `#E6E3F0` lilac | `rocket` |
| Gaming & esports | `#ECE0E6` mauve | `gamepad-2` |
| Bikes & cars | `#EDE5D6` ochre-sand | `bike` |
| Women's circles | `#F2E4D8` apricot | `coffee` |
Add them as tokens (`color.cat.*`) in `packages/ui/tokens.ts`. They also back the category chips' icon circles.

**Storage and privacy**
- Supabase Storage bucket `plan-covers`, **public read**, unguessable paths `<plan_id>/<random>-{800,1600}.webp`. Bucket limits: 2 MB, `image/webp` only (the client always re-encodes).
- Writes go through RLS on `storage.objects`: insert, update and delete only when `auth.uid()` is the host of the plan named by the first path segment, the caller is active, and the plan is not cancelled or completed. Admins can delete.
- `plans` gains `cover_preset text null` (curated id, checked against a known pattern) and `cover_color text null` (`#RRGGBB` placeholder). `cover_path` holds the upload base path. At most one of `cover_path`/`cover_preset` is set (check constraint), and none set means automatic library assignment. Forward-only migration plus pgTAP for the storage policies (host allowed; other user, anon and suspended user denied).
- `get_public_plan` keeps returning **no cover** for restricted gendered plans (the brand fallback is shown). `list_public_plan_previews` and family plans return the cover fields.
- Deleting or replacing a cover removes the old objects (on the server, through the action).

**Performance budgets**
- Use `next/image` with explicit `sizes`. Supabase image transformations need the Pro plan, so we don't depend on them: uploads are served from their pre-sized variants via `srcSet` (800w and 1600w), and static library covers go through Next's optimiser.
- Card photo ≤ 70 KB at 800w; hero ≤ 180 KB at 1600w. Every image has `width`/`height` (no layout shift) and a `cover_color` placeholder that fades to the photo in 200ms.
- The plan hero is `priority` (LCP). Everything below the fold is lazy. Plan page LCP stays < 2.5s on slow 4G (W1.5's test must still pass).
- **Initial JS (gzip)**, the same numbers as `docs/ops.md` §8.6 and enforced by `e2e/specs/bundle-budget.spec.ts`: the landing shell `/` ≤ **150 KB**; `/sign-in`, `/discover` and `/p/[id]` ≤ **170 KB** (hard budgets). The signed-in routes (`/plans`, `/profile`, `/create`, `/p/[id]/chat`, `/notifications`, `/crews`, `/settings/safety`, `/verify`; `/onboarding` once measured) may not grow past their measured size (a ratchet); all are under the 200 KB Phase 2 target since W2.7 (`/create` 188 KB, `/profile` 188 KB, chat 193 KB).

#### 2.7.5 Components (new or changed, in `packages/ui`)
- `CoverImage`: source resolution (upload → preset → fallback), placeholder colour, fade-in, `sizes`, error → fallback; RTL-safe overlays slot.
- `CategoryFallbackCover`: the tint + icon + dot-ring tile.
- `PlanCard` v2: 4:3 photo with audience pill + date tile, then title, a `meta` line (time · area), a facepile + "N going", and a footer row with the spots meter + "N spots left" (accent-text) on the start side and the price on the end side. Variants: `feature` (grid/carousel) and `row` (1:1 thumb for lists). Press state: scale 0.98, 120ms.
- `DateTile` (month caption + day number), `FactRow` (icon square + two lines, as in Luma), `StatTiles` (3-up: Spots left · Per person · Level, from the mockup), `Facepile` (initials, max 5 + "+N", first names line: "Sara, Hina and 4 others").
- `StickyActionBar` (mobile): price + spots on the start side, primary CTA on the end side, share as an icon button; safe-area padding. `ActionCard` (desktop) with the same content in the side column.
- `LockedCard`: lock icon + one sentence + next step (used for the meeting point and restricted plans).
- `CategoryRail`: horizontally scrolling chips with tinted icon circles; scroll-snap; selected = ink fill + cream text.
- `CoverPicker` (create): Upload tab (crop/reposition, progress, retry) + Library tab (grid of the category's curated photos).
- `ProgressDots` for steppers, using the six-dot motif (filled = done, ring = current).
- Skeletons mirror the new shapes, including the photo block.

#### 2.7.6 Screens
- **S1 Landing:** editorial headline (display) + the tagline; a **photo mosaic** of 3–5 live family-plan covers (horizontal carousel on mobile, 2×2 collage on desktop next to the headline); "Join Mahol" CTA (Google, e-mail or phone: the button names none of them). Then "Happening soon in <city>" as a carousel of `PlanCard` feature cards. Then **How it works** in 3 tiles (find a plan → request a spot → show up), each with a dot-motif illustration built from the brand mark. Then a respect/safety strip ("Women-only, men-only or family. First names only."), and a final CTA.
- **S2 Sign-in / S3 Onboarding:** calm single column. On desktop a split layout with a photo collage panel on the end side. Onboarding uses `ProgressDots`, one question per step, and interests as tinted icon chips grouped by category.
- **S4 Discover:** header "This weekend in **Lahore**" with a chevron (the city opens a bottom sheet / popover). `CategoryRail` below it. A compact segmented time filter (Any time · This weekend · Next week · 📅 date, with the date in a sheet, not a native input inline). Then a **"Filling fast"** carousel (plans with ≤ 2 spots left), then the feed **grouped by day** with sticky day headers ("Today · Saturday", "Tomorrow · Sunday", "Fri 18 Dec"). Grid on tablet/desktop. Empty state: the dot-ring illustration + "No plans here yet, host the first one" + CTA. Filters stay in the URL (existing behaviour).
- **S5 Plan page:** hero photo with floating back and share icon buttons (cream circles); audience pill + category pill; title; `FactRow`s: date tile + time range; area + "Exact spot shared once you're in"; `StatTiles`; big spots meter; host card (initial avatar, first name + initial, "Hosting since …" if data exists); "Who's going" `Facepile` with first names; About; **Things to know** (who can join, how the cost is split, skill level, what to bring if given); **Meeting point**: `LockedCard` for non-members, a revealed card with "Open in Maps" for members. Mobile: `StickyActionBar`. Desktop: two columns with the `ActionCard` sticky. Share moves into the icon button and a secondary "Share on WhatsApp" link inside the action card; the two big share buttons at the bottom go away. Restricted and unavailable states use `LockedCard` with the brand fallback cover.
- **S6 Create/Edit:** step 1 becomes **"Cover & title"** with the `CoverPicker`. `ProgressDots` across the steps. Review step = **live preview** (`PlanCard` feature + the OG preview) above the publish button. The share sheet after publishing shows the card preview too.
- **S7 Requests:** header with the plan thumbnail + title + big spots meter; request rows (initial avatar, first name, requested time, Approve (ink) / Decline (outline)); waitlist as a separate section; last-spot confirmation as a sheet.
- **S8 My plans:** tabs; `PlanCard` `row` variant (1:1 thumb, date tile, status pill: Hosting / Requested / Going / Waitlisted / Past); empty states per tab with a CTA.
- **S9 Profile:** large initial avatar (or photo when allowed), name + initial, city, interests as tinted icon chips, plans hosted as a carousel of feature cards. Hidden profile → `LockedCard`.
- **Notifications (placeholder):** designed empty state ("Requests and reminders will show up here"), still in the nav.

#### 2.7.7 Motion and interaction
150–200ms ease-out. Card press scales to 0.98. Images fade in from their colour. Sheets slide up (mobile) or pop over (desktop). The join button gets an optimistic state, then the confirmed state (with a dots animation reusing the six-dot loader). Everything respects `prefers-reduced-motion`. No parallax, no autoplaying video, no confetti.

#### 2.7.8 Demo data
Seed plans get **realistic titles, descriptions and areas** per category and city (for example "Saturday night futsal, need 2 players", "Peshawar to Kumrat by bike, 4 days", "Founders' chai and demo night", "Tekken and Street Fighter night", "Sunday sketch walk, Lahore Fort", "Morning ride to Margalla Hills"), plus a curated cover per plan. Some get `cover_path = null` to exercise the automatic assignment. A few are in Urdu to test RTL cards. Use no real venue brand names; generic places only ("futsal arena, Hayatabad").
