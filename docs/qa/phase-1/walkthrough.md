# Phase 1 browser walkthrough (W1.8)

Run 2026-12-12T18:44Z on build 673e992: 44 steps, **44 PASS, 0 FAIL**.

Every step is done in a real Chromium browser against a production build (`next start`) and the local Supabase stack with the demo seed,
as the named user: 01 man, 02 woman, 04 woman and verified host, 05 man and verified host, 08 woman with `hide_from_men`, and a fresh
sign-up number (+923000000091, deleted afterwards). Mobile steps use a 390 x 844 viewport, desktop steps 1440 x 900. A mobile step also
fails if the page scrolls sideways or the browser logs a console error, a page error or an HTTP 5xx. Plans are created by the run itself
("QA Walk ...") and deleted at the end. Defects found are in [defects.md](defects.md).

Re-run: `E2E_SUPABASE=1 CAPTURE_URL=http://localhost:3132 pnpm --filter @mahol/e2e exec playwright test -c capture/playwright.capture.config.ts walkthrough`
(source: `e2e/capture/walkthrough.capture.ts`; it rewrites this file and `img/`).

| # | Area | Step | View | User | Result | Evidence | Notes |
|---|---|---|---|---|---|---|---|
| 1.1 | Landing | Logged-out landing explains the app and offers the next step | mobile 390 | visitor | PASS | [01-landing-mobile.jpg](img/01-landing-mobile.jpg) |  |
| 1.2 | Landing | Landing at 1440 px: nothing stretches, nothing overlaps | desktop 1440 | visitor | PASS | [02-landing-desktop.jpg](img/02-landing-desktop.jpg) |  |
| 1.3 | Sign-up | A new number asks for a code (test OTP) and reaches the code step | mobile 390 | visitor | PASS | [03-signin-otp.jpg](img/03-signin-otp.jpg) |  |
| 1.4 | Sign-up | The code signs her in and starts onboarding (18+, name, gender, city, interests) | mobile 390 | visitor | PASS | [04-onboarding.jpg](img/04-onboarding.jpg) |  |
| 1.5 | Sign-up | Completing onboarding lands on Discover | mobile 390 | visitor | PASS | [05-after-onboarding.jpg](img/05-after-onboarding.jpg) |  |
| 2.1 | Discover | Discover lists plans as photo cards with spots and a date tile | mobile 390 | user 01 (man) | PASS | [06-discover-mobile.jpg](img/06-discover-mobile.jpg) |  |
| 2.2 | Discover | Category chip filters the list and the URL; tapping again clears it | mobile 390 | user 01 (man) | PASS | [07-discover-category.jpg](img/07-discover-category.jpg) |  |
| 2.3 | Discover | This weekend and Next week windows (one replaces the other) | mobile 390 | user 01 (man) | PASS | [08-discover-time.jpg](img/08-discover-time.jpg) |  |
| 2.4 | Discover | Pick a day: the sheet filters to that Karachi day | mobile 390 | user 01 (man) | PASS | [09-discover-day.jpg](img/09-discover-day.jpg) |  |
| 2.5 | Discover | City switcher: Lahore changes the heading, URL and list | mobile 390 | user 01 (man) | PASS | [10-discover-city.jpg](img/10-discover-city.jpg) |  |
| 2.6 | Discover | Discover at 1440 px: grid, filters and header sit well | desktop 1440 | user 01 (man) | PASS | [11-discover-desktop.jpg](img/11-discover-desktop.jpg) |  |
| 2.7 | Discover | Tapping a card opens that plan's page | mobile 390 | user 01 (man) | PASS |  |  |
| 3.1 | Create | Stepper step 1: pick a library photo (Photo 3) and a title | mobile 390 | user 05 (verified host) | PASS | [13-create-cover-library.jpg](img/13-create-cover-library.jpg) |  |
| 3.2 | Create | Steps 2-4 (when/where, spots and cost, audience) then the review with a live preview | mobile 390 | user 05 (verified host) | PASS | [14-create-review.jpg](img/14-create-review.jpg) |  |
| 3.3 | Create | Publish shows the share sheet with WhatsApp first and a link to the plan | mobile 390 | user 05 (verified host) | PASS | [15-share-sheet.jpg](img/15-share-sheet.jpg) |  |
| 3.4 | Create | Upload a cover photo: it is decoded in the browser and shown in the 4:3 crop frame | mobile 390 | user 05 (verified host) | PASS | [16-create-upload-crop.jpg](img/16-create-upload-crop.jpg) |  |
| 3.5 | Create | Finish the stepper for an open plan with the uploaded cover and publish | mobile 390 | user 05 (verified host) | PASS | [17-create-upload.jpg](img/17-create-upload.jpg) |  |
| 3.6 | Plan page | Host sees their own plan, the roster and the exact meeting point | mobile 390 | user 05 (verified host) | PASS | [18-plan-host.jpg](img/18-plan-host.jpg) |  |
| 4.1 | Plan page | A man opens the shared link: details visible, exact meeting point locked | mobile 390 | user 01 (man) | PASS | [19-plan-man-locked.jpg](img/19-plan-man-locked.jpg) |  |
| 4.2 | Join | Request to join: the page shows 'Request sent' and survives a reload | mobile 390 | user 01 (man) | PASS | [20-join-requested.jpg](img/20-join-requested.jpg) |  |
| 4.3 | Requests | Host sees the request under My plans and approves it in S7 | mobile 390 | user 05 (verified host) | PASS | [21-requests-approved.jpg](img/21-requests-approved.jpg) |  |
| 4.4 | Join | The member now sees the exact meeting point and who is going | mobile 390 | user 01 (man) | PASS | [22-member-meeting-point.jpg](img/22-member-meeting-point.jpg) |  |
| 4.5 | Join | Open plan: Join puts her straight in and unlocks the meeting point | mobile 390 | user 02 (woman) | PASS | [23-join-open.jpg](img/23-join-open.jpg) |  |
| 4.6 | Leave | Leave a plan from My plans > Going, with a reason; the spot frees up | mobile 390 | user 01 (man) | PASS | [24-leave-plan.jpg](img/24-leave-plan.jpg) |  |
| 4.7 | Waitlist | A full plan offers the waitlist; she joins and sees 'You're on the waitlist' | mobile 390 | user 02 (woman) | PASS | [25-waitlist.jpg](img/25-waitlist.jpg) |  |
| 4.8 | Waitlist | Host's request screen shows the waitlist | mobile 390 | user 05 (verified host) | PASS | [26-waitlist-host.jpg](img/26-waitlist-host.jpg) |  |
| 4.9 | Waitlist | When the member leaves, the first person on the waitlist moves up | mobile 390 | user 01 (man) | PASS |  |  |
| 5.1 | Edit | Host edits a live plan (title), audience is locked, and saving returns to the plan page | mobile 390 | user 05 (verified host) | PASS | [28-edit-saved.jpg](img/28-edit-saved.jpg) |  |
| 5.2 | Profile | Edit own profile: bio saved, gender shown locked | mobile 390 | user 02 (woman) | PASS | [29-profile-edit.jpg](img/29-profile-edit.jpg) |  |
| 5.3 | Profile | Another member's public profile shows name, verified badge and their plans | mobile 390 | user 01 (man) | PASS | [30-profile-public.jpg](img/30-profile-public.jpg) |  |
| 6.1 | Audience | A man cannot see a women-only plan: not in Discover, and its link says 'isn't available' | mobile 390 | user 01 (man) | PASS | [31-women-only-man.jpg](img/31-women-only-man.jpg) |  |
| 6.2 | Audience | A woman sees the same plan in Discover and on its page | mobile 390 | user 02 (woman) | PASS | [32-women-only-woman.jpg](img/32-women-only-woman.jpg) |  |
| 6.3 | Privacy | A hide_from_men profile is 'not available' to a man (no name leaks) | mobile 390 | user 01 (man) | PASS | [33-hidden-profile-man.jpg](img/33-hidden-profile-man.jpg) |  |
| 6.4 | Privacy | The same profile is visible to a woman | mobile 390 | user 02 (woman) | PASS |  |  |
| 7.1 | Urdu | Discover in Urdu: dir=rtl, Urdu heading, no sideways scroll | mobile 390 | user 01, Urdu | PASS | [35-urdu-discover.jpg](img/35-urdu-discover.jpg) |  |
| 7.2 | Urdu | Plan page in Urdu (RTL), meeting point still locked for a non-member | mobile 390 | user 01, Urdu | PASS | [36-urdu-plan.jpg](img/36-urdu-plan.jpg) |  |
| 7.3 | Urdu | Host card in Urdu: the Latin name sits inside Urdu text (see defect D-10 for the stray full stop) | mobile 390 | user 01, Urdu | PASS | [37-urdu-host-card.jpg](img/37-urdu-host-card.jpg) |  |
| 7.4 | Urdu | Sign-in in Urdu (RTL), the number field stays left-to-right | mobile 390 | visitor | PASS | [38-urdu-signin.jpg](img/38-urdu-signin.jpg) |  |
| 7.5 | Urdu | Host stepper in Urdu (RTL) | mobile 390 | user 05, Urdu | PASS | [39-urdu-create.jpg](img/39-urdu-create.jpg) |  |
| 8.1 | Plan page | Plan page at 1440 px: 16:9 hero, sticky action card | desktop 1440 | user 01 (man) | PASS | [40-plan-desktop.jpg](img/40-plan-desktop.jpg) |  |
| 8.2 | Create | Host stepper at 1440 px | desktop 1440 | user 05 (host) | PASS | [41-create-desktop.jpg](img/41-create-desktop.jpg) |  |
| 8.3 | Requests | Request management at 1440 px | desktop 1440 | user 05 (host) | PASS | [42-requests-desktop.jpg](img/42-requests-desktop.jpg) |  |
| 9.1 | Routes | Every signed-in route renders (no page errors, no 5xx) | mobile 390 | user 01 (man) | PASS |  |  |
| 9.2 | Routes | A missing plan and a missing profile show the friendly not-found pages | mobile 390 | user 01 (man) | PASS |  |  |
