# Design references: what to borrow (Dec 2026)

Captured 12 Dec 2026 at mobile 390×844 (2x) and desktop 1440×900. These are **internal design references only**: we borrow patterns, never assets, copy, logos or photos. The decisions that came out of this review are in `docs/design.md` §2.7.

| Folder | Pages captured |
|---|---|
| `luma/` | home, discover, city (London), city timeline, event page |
| `airbnb-experiences/` | city page, empty city (Lahore), experience page |
| `meetup/` | home, find, event page (a Peshawar event) |
| `playo/` | home, games list, game page, venues, an empty city (Peshawar) |
| `timeleft/` | home, how it works (dinners), women-only page |
| `before/` | every Mahol P1 screen before the redesign (en + ur where relevant) |

## Luma
- **Photo as the hero, inside the page margin**, rounded ~16px and never full-bleed on desktop. The title sits under the image, not on it. (`mobile-event-full.jpg`, `desktop-event.jpg`)
- **Date tile** (small month label over a big day number) beside a two-line date and time, then a **location row** with an icon square. Readable at a glance. (`mobile-event-full.jpg`)
- **"Register to see address"**: the exact location is hidden until you're in. This is our members-only meeting point, and Luma shows it as a calm, normal state rather than an error. (`mobile-event-full.jpg`)
- **City feed grouped by day on a timeline rail**: "Today · Saturday", "Tomorrow · Sunday". Each card has the time first, then title, host and place, with a square thumbnail at the end and a facepile with "+14". (`mobile-city-events.jpg`)
- A facepile plus "Loric, David and 122 others" turns a number into people. (`mobile-event-full.jpg`)
- Lots of whitespace, one quiet accent and soft surfaces. Close to our cream feel.

## Airbnb Experiences
- **Immersive photo carousel** at the top of the detail page, with pagination dots. (`mobile-experience-full.jpg`)
- **Sticky bottom bar**: the price per guest on one side, the primary action on the other. Always reachable with the thumb. (`mobile-experience-full.jpg`)
- **City landing**: a big photo, then a one-line promise ("Things to do in London"), then horizontal photo carousels by theme. (`mobile-city.jpg`, `desktop-city.jpg`)
- **"Where you'll be"** map block and **"Things to know"**: an icon list for what to bring, who can come and the cancellation policy. (`mobile-experience-full.jpg`)
- Desktop detail: two columns, with the content on the start side and a **sticky booking card** on the end side. (`desktop-experience.jpg`)
- **Empty city** handled with suggestions instead of a dead end. (`mobile-empty-lahore.jpg`)

## Meetup
- **Price and "41 spots left" right next to the Attend button**: scarcity sits where the decision happens. (`mobile-event-full.jpg`)
- Attendee cards with a host label, and "+7 more". (`mobile-event-full.jpg`)
- A "share event flyer" action under the CTA, which is the same idea as our OG image. (`mobile-event-full.jpg`)
- Weak spots to avoid: event images that are flyers covered in text, a cluttered footer, and an ad-like "You may also like".

## Playo
- **"N Going" with a facepile is the headline of each game card**, and the skill level shows as a filled bar. Sport-first and practical. (`mobile-games.jpg`)
- Strong primary **"Join game"** with a secondary "Send query". (`mobile-game-full.jpg`)
- City pill in the header ("📍 Bangalore") that switches city. (`mobile-games.jpg`)
- Weak spots to avoid: no imagery on game cards, heavy borders and shadows, a dense footer.

## Timeleft
- **Warm editorial headline** ("The weekly gatherings turning strangers into friends") over real-life photography. It sells the feeling, not the feature. (`mobile-home-full.jpg`)
- **"How it works" in 3 cards** with a single sentence each. (`mobile-home-full.jpg`)
- A dedicated **women-only page** that frames safety positively. (`mobile-women-only.jpg`)
- Weak spots to avoid: face-first party photos and gradients that would read as nightlife or dating for our audience. These go against §2.1.

## What we don't borrow
- Face-first or group-selfie photos as plan covers (§2.1: activity, not people). Hosts may still upload whatever they like, but our curated library shows activities only.
- Text-heavy flyer images as covers. Our cards carry the text themselves.
- Ratings, reviews and star counts (Phase 2 reliability, and never like-for-like with Airbnb).
- Nightlife gradients, confetti and heavy motion. Dark patterns ("Only 2 left!" countdown pressure). Our spots meter states facts calmly.

## Mahol today: critique of the before shots
- **Landing** (`before/mobile-landing-en-full.jpg`): clean but text-only. Nothing shows that real plans happen. The three preview cards look identical.
- **Discover** (`before/mobile-discover-full.jpg`, `before/desktop-discover.jpg`): the top third is a form (city select, two chip rows and a native date input) before any plan shows. Every card is the same text block, so the eye has nothing to anchor on. Demo titles ("Travel & trips meetup #37") make it feel fake. Desktop is a 540px phone column in an empty cream page.
- **Plan page** (`before/mobile-plan-member-full.jpg`): no hero. Facts are a flat list with equal weight. The spots meter is small. "Who's going" is three bare initials. The CTA scrolls away, and the bottom of the page is taken by two big share buttons that outrank everything.
- **Restricted plans** (`before/mobile-plan-women-only-logged-out.jpg`): a bare message, not a designed state.
- **My plans, create, profile** (`before/mobile-plans.jpg`, `before/mobile-create.jpg`, `before/mobile-profile.jpg`): these were captured before W1.6 merged, so they show placeholders. W1.6's real screens are now on main and get the same treatment.
- **Shell:** the bottom nav is good on mobile, but desktop needs a top bar, not a phone nav stretched across a laptop.

*Licensing note: these screenshots are internal design references only; borrow patterns, not assets.*
