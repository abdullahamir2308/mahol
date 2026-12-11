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
- Reference apps: Luma's event pages and Playo's game cards, for layout only.
- Imagery: activity photos from hosts plus simple line icons in ink. No face-focused imagery.

**Spacing and radius tokens:** `space` on a 4px scale (4, 8, 12, 16, 24, 32, 48); `radius` 10 for inputs, 16 for cards, 999 for chips and pills.

Whatever changes later, these stay fixed: WCAG AA contrast (4.5:1 for text), one stroke icon set (no emoji in the UI), and audience tags that are readable without colour.

### 2.3 Component library (`packages/ui`)

Built on Tailwind + Radix primitives (shadcn/ui pattern) for web; mirrored with React Native primitives in Phase 3. Each component has a Storybook story (or Ladle) with default, loading, empty, error, RTL and long-text states.

`Button`, `IconButton`, `Input`, `PhoneInput` (+92 default), `OtpInput`, `Select`, `Chip`/`ChipGroup` (interests, filters), `Badge` (audience, verified, category), `PlanCard`, `SpotsMeter` ("7 of 10 filled"), `AvatarStack` (initials when no photo), `Sheet` (bottom sheet), `Dialog`, `Tabs`, `BottomNav`, `EmptyState`, `Skeleton`, `Toast`, `DateTimePicker`, `CostSplit`, `ChatBubble`, `ChatComposer`, `ReportDialog`, `LanguageSwitcher`, `SafetyNotice`.

### 2.4 Screens (MVP)

| # | Screen | Key content and states | Phase |
|---|---|---|---|
| S1 | Landing (logged out) | Value prop, 3 live plans preview, "Join with phone" | P1 |
| S2 | Sign-in | Phone (+92), OTP, resend timer, error states | P1 |
| S3 | Onboarding | Name, gender, 18+ confirm, city, interests (≥ 3), language | P1 |
| S4 | Discover (home) | City switcher, category chips, "This weekend" / "Next week", plan cards, empty state with "Host a plan" | P1 |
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
5. **Family share:** member taps "Share with family" → creates tokenized link (expires 24h after plan end) → WhatsApp share.
6. **Report:** any user, message or plan → reason → confirmation → admin queue (target SLA 24h) → actions: warn, hide, suspend, ban.
7. **Cancellation:** member cancels → spot freed → waitlist promoted → late cancellation (< 2h) and no-shows lower reliability.

### 2.6 Accessibility, content and localisation rules

WCAG 2.2 AA contrast; labels on every input; focus states; `aria-label` on icon buttons; no colour-only meaning. All copy in `messages/{en,ur}.json` (next-intl); no strings in components. Dates in Asia/Karachi time zone; currency PKR with no decimals. Tone: friendly, short, respectful (no slang that reads as flirting).
