# @mahol/db

Generated Supabase types and typed query helpers for Mahol. The schema lives in
`supabase/migrations` (forward-only, expand/contract; see `docs/ops.md` §10.3).

## Commands (run from `packages/db`, or `pnpm --filter @mahol/db <script>` from the root)

| Script | What it does |
|---|---|
| `db:start` / `db:stop` | Start/stop the local Supabase stack (Docker). Applies migrations + `supabase/seed.sql`. |
| `db:reset` | Recreate the local DB from migrations + seed. |
| `db:test` | pgTAP suite in `supabase/tests` (`supabase test db`). |
| `test` | Unit tests for the helpers (no DB needed). |
| `test:integration` | Needs the local stack: 50-connection `join_plan` concurrency test, a mixed parallel stampede (join/approve/decline/cancel/promote/capacity changes; `STAMPEDE_DEBUG=1` prints outcomes), and audience checks through the real Data API with test OTP sign-in. |
| `gen:types` | Regenerate `src/database.types.ts` from the local DB. Commit the result. |
| `typecheck` | `tsc --noEmit`. |
| `lint` | Migration lint: destructive SQL needs a `-- contract:` header (until the shared ESLint config lands). |

The Supabase CLI is the `supabase` devDependency here (no global install needed).

**Writing migrations (lock safety, docs/ops.md §10.3):** put full-table scrubs (`UPDATE` over a
whole table) and `ADD CONSTRAINT … NOT VALID` before any `ALTER POLICY` / `CREATE OR REPLACE` on
the same table, or in their own migration, and `VALIDATE` in a separate one. Each migration is one
transaction, so a scan that runs after an `ACCESS EXCLUSIVE` lock is taken holds that lock for the
whole scan. New indexes on large tables (messages, notifications, plan_members, audit_log): `CREATE INDEX
CONCURRENTLY` in a migration of its own (it can't run inside a transaction), never mixed with other
statements (W2.8 review, L2).

### CI (wired by W1.1)

```sh
pnpm install --frozen-lockfile
pnpm --filter @mahol/db db:start          # or: npx supabase@3.6.0 start (repo root)
pnpm --filter @mahol/db db:test           # pgTAP
pnpm --filter @mahol/db test:integration  # real concurrency + API audience checks
pnpm --filter @mahol/db gen:types && git diff --exit-code packages/db/src/database.types.ts  # types are current
```

`test:integration` reads `SUPABASE_DB_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY` if set, otherwise
`supabase status`. It opens 51 Postgres connections (local default `max_connections` is 100).

Local phone sign-in: `+923000000001` (male), `…02` (female), `…03` (admin), `…04` (female host),
`…05` (male host); code `123456`. No SMS is sent; other numbers fail locally.

## Data contracts for the web app

**Read paths (RLS-enforced; never use the service-role key in client code):**

Suspended, banned and soft-deleted users get **no rows** from `plans`, `plan_private` and
`plan_members` and cannot write plans; they can still read their own `profiles` row (show an
"account suspended" screen) and leave plans via `cancel_membership`. Their plans disappear for
everyone else too (W1.8): `plans`, `get_public_plan`, `list_public_plan_previews`, the meeting point
and the approved roster hide them, and `join_plan` answers `plan_not_found`. Admins still see them;
a reinstated host's plans come back.

- `plans`: visible to the host, admins, and other signed-in users only if `status <> 'draft'` and
  the audience matches their gender (`men_only` to male, `women_only` to female, `family` to all;
  unknown gender sees family only). Anonymous users get no table access; use the public functions
  below. Plans in the `womens-circles` category must be `women_only` (`category_requires_women_only`).
  `spots_taken`, `waitlist_count` and the `published`/`full` status are maintained by the database.
  `capacity` = spots for joiners (host excluded); `requested` and `approved` hold a spot.
- `plan_private` (exact meeting point, maps link): host, approved members, admins only.
- `plan_members`: your own row; the host sees all rows; approved members see the approved roster.
- `get_public_profiles(p_ids uuid[])` → helper `getPublicProfiles(client, ids)` (batches of 50, the
  RPC's maximum): the only way to read other people's profiles. Returns rows only for people the
  viewer has a relationship with: self; the host of a plan the viewer can see; people approved
  together with the viewer in a visible plan; anyone with a membership row (request, waitlist,
  member) on the viewer's own plans. Admins: everyone. Returns nothing unless the viewer is active
  and onboarded (gender set, 18+ confirmed; admins only need to be active). Rows are only active,
  onboarded profiles: banned, suspended, deleted and half-onboarded users never appear (admins use
  `profiles`). Applies `hide_from_men` (row hidden from non-female viewers) and `photo_visibility`
  (`avatar_path` null when not allowed). No `gender`, `birth_year` or privacy flags. Anything not
  returned renders as "This profile isn't available". The `public_profiles` view holds these
  privacy rules but has no client grants (W1.8: it allowed scraping every profile). `profiles` is
  owner/admin only; `first_name` / `last_initial` have CHECK constraints with the onboarding rules
  (no digits, symbols or markup; a direct UPDATE that breaks them fails with SQLSTATE 23514).
- `plans.crew_id`: only a crew the writer belongs to (`crew_not_found` otherwise; admins exempt).
- Plan covers (design.md §2.7.4): `plans.cover_path` (upload base `<plan_id>/<random>`, the app
  appends `-800.webp` / `-1600.webp`), `plans.cover_preset` (curated id `<category-slug>/<n>`) and
  `plans.cover_color` (`#RRGGBB` placeholder). At most one of path/preset is set; neither means
  the app assigns a library photo deterministically from the plan id. `cover_path` must sit in
  the plan's own folder (check constraint).
- Storage bucket `plan-covers`: public read through the object URL, 2 MB, `image/webp` only.
  `storage.objects` RLS: insert/update/delete only by the active host of the plan named by the
  first path segment while the plan isn't cancelled or completed; names must be
  `<plan_id>/<random>-{800,1600}.webp`. The host (and active admins) can list the folder;
  admins can delete. No public select policy, so folders can't be enumerated. Upload with the
  user's own session; never the service role.
- Realtime: `plans`, `plan_members`, `plan_private` and `profiles` are deliberately in no
  publication (a pgTAP tripwire fails if one is added without audience-safe channels). `messages`
  is in `supabase_realtime`; Realtime applies its RLS per subscriber.

**Logged-out reads (anon + authenticated; never the meeting point, maps link or description):**

- `get_public_plan(p_plan_id)` → helper `getPublicPlan(client, id)` (S5 `/p/[id]`, `/api/og`).
  Published/full plans only (draft, cancelled, completed → `null`). Anon + `family`: public fields
  (title, category, city, area, times, cost, capacity, `spots_left`, host first name only for
  anon, first name + last initial when signed in; host name `null` if the host has
  `hide_from_men`; cover fields `cover_path`, `cover_preset`, `cover_color`, always `null` on
  restricted rows). `men_only`/`women_only` with an
  unknown viewer gender (logged out, or signed in without finishing onboarding): only
  `{ id, audience, restricted: true }`, every other field `null` (no city, category, time, title,
  area or host); render "A plan for women/men. Sign in to see it." Signed in with a gender: normal
  audience rules, a non-matching audience → `null`. Hosts and admins are never restricted.
- `list_public_plans_soon(p_limit = 6)` → `listPublicPlansSoon(client, limit?)`: the landing page's one query,
  the soonest family plans of all open cities. Safe for signed-out visitors.
- `list_plans_elsewhere(p_city_id, p_limit)` → `listPlansElsewhere(client, cityId, limit?)`: signed-in only, with
  the caller's own rights (audience, blocks, `hide_from_men`). Same region first, then focus cities, then the rest.
  Measured with 100,000 plans (50,000 upcoming): 1 to 24 ms. An index on `plans (city_id, starts_at)` changes
  nothing, the planner keeps `plans_upcoming_idx`. If it gets slow: one lookup per city (`lateral`) with a partial
  index `(city_id, starts_at, id)`, 1 to 2 ms with plans in few cities, but slower (13 ms) when all cities have plans.
- `request_city`, `admin_list_city_requests`, `admin_dismiss_city_requests`, `admin_add_city` →
  `packages/db/src/cities.ts`: "My city isn't listed". One request per person; only admins read them.
- `list_public_plan_previews(p_city_id, p_limit = 3)` → `listPublicPlanPreviews(client, cityId, limit?)`
  (S1 landing). Upcoming `published` `family` plans in a live city, soonest first, limit 1..10.
- The `PublicPlan` type is a union narrowed on `restricted`. Generated RPC types mark every column
  non-null, so use the helper types, not `Database['public']['Functions']`.

**Sign-up gate (W1.4):** `app_settings` (one row; `public_signup` defaults to false, seed.sql
opens it locally/CI) and `signup_invites` (phone allowlist) are admin-only. The Auth "Before User
Created" hook `private.hook_before_user_created` rejects any new account whose phone is not from an
enabled country (`invalid_phone`, 400) and, unless sign-up is open or the phone is invited, with
`signup_closed` (403). Clients see the message text in the Auth error. Invites must be E.164 and
from an enabled country (trigger, `invalid_phone` 23514).

**Phone countries (W1.8):** `allowed_phone_countries` is config, not code: one row per country
(`iso_code`, `calling_code` digits, `name_key` = catalog key `auth.countries.<name_key>`,
`national_pattern` anchored regex or null, `national_max_digits`, `enabled`, `sort`). Seeded with
Pakistan enabled (`92`, `^3[0-9]{9}$`, 10). Admin-only (RLS). `list_phone_countries()` →
`listPhoneCountries(client)` (anon + authenticated) returns only enabled rows, in `sort` order;
parse with `parsePhoneCountries` from @mahol/core. `private.phone_is_allowed(phone)` is the one
check used by both Auth hooks and the invites trigger. `private.hook_send_sms` (Send SMS hook,
local/CI only; see docs/runbooks/deploy.md "Auth hooks") refuses SMS to numbers outside the enabled
countries, including phone changes (`new_phone`). Keep patterns to syntax Postgres and JavaScript
share: the web app reuses them for instant validation.

**Writes:** `plans` and `plan_private` by the host (insert/update; delete drafts only). Membership
changes only through RPCs; `plan_members` has no write grants.

**RPCs** (wrappers in `src/rpc.ts`, errors mapped to `MaholDbError.code`):

| RPC | Who | Result |
|---|---|---|
| `join_plan(p_plan_id)` | signed-in, active, gender + 18+ set | membership row: `approved` (open), `requested` (approval) or `waitlisted`. Idempotent. |
| `decide_request(p_member_id, p_approve)` | host or admin | `approved` / `declined`; decline promotes the waitlist. Approving after `starts_at` → `plan_started` |
| `cancel_membership(p_plan_id, p_reason?)` | the member | `cancelled`; frees a spot and promotes the waitlist |
| `promote_waitlist(p_plan_id)` | host or admin | number promoted (use after raising capacity; not automatic) |
| `list_phone_countries()` → `listPhoneCountries(client)` | anyone (anon too) | enabled sign-in countries: `iso_code`, `calling_code`, `name_key`, `national_pattern`, `national_max_digits` |
| `complete_onboarding(p_first_name, p_last_initial, p_gender, p_is_adult, p_city_id, p_interest_ids, p_locale)` → `completeOnboarding(client, args)` | the signed-in user (own row only) | S3 in one transaction: profile + interests (3..20, live categories). `under_18`, `gender_locked`, `invalid_input` (details = field) |

Error codes (`src/errors.ts`): `not_authenticated`, `invalid_input`, `account_inactive`,
`profile_incomplete`, `plan_not_found`, `member_not_found`, `membership_not_found`, `forbidden`,
`already_host`, `plan_not_joinable`, `plan_started`, `join_not_allowed`, `invalid_state`,
`member_not_eligible`, `host_cannot_leave`. A plan the caller may not see always yields
`plan_not_found` (never "forbidden"), so hidden plans are indistinguishable from missing ones.

Guard errors on direct writes: `protected_column`, `gender_locked` (gender can't be changed once
set, except by an admin), `under_18`, `invalid_status`, `invalid_status_transition`,
`starts_in_past`, `audience_locked` (after publishing), `capacity_below_taken`,
`category_requires_women_only`, `host_not_allowed` (publishing a draft, or changing its city,
category or audience, re-runs the host rules: active, 18+, gender matches the audience, live city
and category).

**Helpers:** `discoverPlans(client, { cityId, categoryId?, from?, to?, cursor?, limit? })` returns
`{ items, nextCursor }` ordered by `(starts_at, id)`; `getPlanDetail(client, planId, { viewerId })`
returns `null` if hidden/missing, else plan, host, members (+ public profiles), `meetingPoint`
(null unless allowed) and the viewer's membership.

## Phase 2 contracts (W2.1; rules and limits in docs/DECISIONS.md 2026-12-19)

Wrappers live in `src/phase2-rpc.ts`; errors map to `MaholDbError.code` (`rate_limited` = HTTP 429).
Every read path below applies audience, `hide_from_men` and blocks (both directions) in SQL.

- `messages` (Realtime): read/write by the host and approved members from publish until 14 days
  after the end; insert `{ plan_id, body }` only (sender, kind, timestamps are forced). 10/min.
  `kind = 'system'` rows carry `metadata.event` (`member_joined`, `member_left`,
  `plan_starting_soon`). Hidden messages and messages from blocked people are not returned.
- `notifications`: own rows; update `read_at` only. Payloads carry `plan_id`, `plan_title`,
  `actor_id`, `actor_name`, `crew_id`, `crew_name` where they apply (filled per recipient).
  `push_subscriptions`: own rows; register through `register_push_subscription` (upsert by
  endpoint) or `claim_push_subscription` (shared device; kind inferred). `profiles.notification_prefs`:
  `{ chat, reminders, requests, social }` booleans (missing = on).
- `confirm_plan`, `mark_attendance` (host/admin, after the start, until end + 14 d),
  `create_crew_from_plan` (participants who weren't no-shows; one crew per plan, idempotent).
- `ratings`: insert/update own `{ plan_id, score 1..5, comment? }` after the end, within 14 days,
  if you attended (not a no-show). `get_plan_rating_summary(plan)`: host/moderators only.
- `follows`: insert own `{ follower_id, followee_id }` for people you shared a plan or crew with;
  `crews` / `crew_members`: members read; owner renames/removes; members leave.
- `get_public_profiles` also returns people you follow, who follow you, and crew-mates.
- `block_user` / `unblock_user`; `blocks` lists your own. `list_my_blocks()` (`listMyBlocks`,
  W2.1b) adds `display_name` (first name + last initial) and `avatar_path` under the
  `public_profiles` rules: both null for a `hide_from_men` profile when you aren't a woman and for
  banned/suspended/deleted accounts, but the row is always there so you can unblock.
  `report_content(target, id, reason, details?)` for users, plans and messages you can see (one
  open report per target, 10/day).
- `profiles.hide_from_men` can only be true when `gender = 'female'` (CHECK, W2.1b; 23514).
- `create_family_link(plan)` returns the token once (`/f/<token>`); `resolve_family_link(token)`
  (anon) returns safe fields or nothing; `revoke_family_link(id)`.
- Host verification: upload to `host-verifications/<uid>/<random>-{front,back,selfie}.{jpg,webp}`
  with the user's session, then `submit_host_verification`. Storage reads: owner only
  (`host_verifications_select_own`, contract migration 20261221100300). A moderator calls
  `admin_view_verification(id)` with their own session (role check, pending request, `verification.view`
  audit row); only then does the web server sign the returned paths with the service role (300 s,
  `apps/web/lib/admin/verification-files.ts`).
- Moderation (moderators; admins for roles/staff): `moderate_report`, `hide_message`,
  `decide_host_verification`, `set_user_status`, `set_user_role`; all write `audit_log`.
- Data rights (W2.8): `delete_my_account()` (`deleteMyAccount`) with the user's own session
  leaves plans that haven't ended (normal cancel path, no late-cancel penalty), cancels hosted plans
  that haven't started (members get `plan_cancelled`), revokes family links, deletes push
  subscriptions, anonymises their chat messages (body `[deleted]`, metadata `{"anonymised": true}`;
  render a localised "message deleted") and soft-deletes the profile. Idempotent
  (`alreadyDeleted`). Then the server calls `auth.admin.deleteUser(uid)` with the service role and
  signs the user out; if that fails, retrying both steps is safe. `export_my_data()`
  (`exportMyData`) returns the caller's own profile (with phone), memberships, messages, ratings,
  people they follow (followers as a count), blocks they made and reports they filed;
  `account_inactive` after deletion.
- Chat: messages from banned or suspended senders are hidden from members (moderators still see
  them under review); deleted senders' anonymised rows stay. `create_crew_from_plan` skips
  `hide_from_men` members when the creator isn't a woman. `get_plan_rating_summary` leaves out
  comments across a block between the rater and the viewer or the host.
- Account deletion is `auth.admin.deleteUser` (server-side only). The cascade's AFTER triggers
  run as `supabase_auth_admin`, which can't execute `private.*` helpers: an invoker trigger on any
  table below `profiles` must not call one for non-API roles (see `audit_api_write`). Covered by
  `supabase/tests/220_w21b_fixes.test.sql` and `test/integration/account-deletion.test.ts`.
- Edge Functions (service role): `check_rate_limit(key, limit, window_seconds)` for OTP limits.
  Built-in limits can be overridden by admins in `app_settings.rate_limits`.

## Phase 2.5 contracts (release gate, G1)

### Phone gate (`src/phone-gate.ts`, migration 20261226100000)

Policy refusals come back as `allowed: false` with a `reason`; only bad arguments and database
errors throw. Callers must send nothing on a throw (fail closed). No phone is stored, logged or
audited, only an HMAC.

| RPC | Who | Result |
|---|---|---|
| `create_otp_send_allowance(p_phone text)` → `createOtpSendAllowance` | service role (`/auth/otp`, right before `signInWithOtp`) | `{ allowed, reason, expires_at? }`; `reason`: `ok`, `invalid_phone` (country not enabled), `unavailable` (hash key missing). One open allowance per phone, 2 minutes; asking again replaces it |
| `consume_otp_send_allowance(p_user jsonb, p_webhook_id text)` → `consumeOtpSendAllowance({ user, webhookId })` | service role (Send SMS hook, after checking the signature) | `{ allowed, reason, country, replayed }`; `reason`: `ok`, `no_allowance`, `invalid_phone`, `phone_change_not_supported`, `webhook_mismatch`, `unavailable`, `send_cap_reached`, `send_cap_missing` (see "Hourly limit"). `near_cap: true` is added to a send that brings the last hour to 80% of the limit or more. `p_user` = the event's `user` object, unchanged: SQL reads `phone` and refuses any pending `new_phone` or `phone_change`. `p_webhook_id` = the `webhook-id` header (1..200). Uses up the allowance: of simultaneous sends exactly one is allowed. Ids of sent codes are remembered for a day, of refused calls for an hour |
| `check_phone_signup_block(p_phone text)` → `isPhoneBlockedForSignup` | service role (`POST /auth/otp`, after Turnstile and the limits) | `{ blocked }`. False while the number has an account that isn't deleted. Raises `phone_check_unavailable` without the hash key: the caller may go on, the sign-up hook still refuses |
| `admin_lift_phone_block(p_phone text, p_reason text?)` → `adminLiftPhoneBlock` | admin's own session | `{ lifted }` (false = wasn't blocked). Number with country code, spaces allowed. Audited as `phone_block.lift`, without the phone; `p_reason` is refused when it holds 8 or more digits in a row (spaces, dashes and `+` ignored, so also a date like 2026-12-26) |

- **Replays:** a repeated webhook id gets its first answer with `replayed: true`. The wrapper then returns
  `allowed: false`. The raw RPC does not: it can answer `allowed: true, replayed: true`, so a caller of the
  RPC itself must **send only when `allowed` is true and `replayed` is false**.
- **Hourly limit** (migration 20261226130000): `app_settings.sms_sends_per_hour`, 0 to 500, default 30, for
  the whole project; readable and changeable by admins, audited like the other settings. `consume` counts
  the **allowed** rows of `private.sms_hook_decisions` in the last 60 minutes; refused calls and replays
  never count. Count and record happen under one advisory lock, which only a call that has just used up an
  allowance takes, so refused direct calls never queue on it. A send over the limit is refused with
  `send_cap_reached` and its allowance is gone; a missing or impossible setting refuses with
  `send_cap_missing`; waiting over a second for the lock is an error. A send counts even if the provider
  then fails. **Never delete rows of that table younger than an hour**: that would reopen the limit.
  Operating it: docs/runbooks/deploy.md, "Hourly message limit".
- **Ban list** (`private.phone_blocks`): a ban (`profiles.status`, by any route) adds the number until
  an admin lifts it; leaving the ban removes it. A suspended person who deletes their account is
  blocked for 90 days from the deletion. `hook_before_user_created` refuses the number, even with an
  invite, but **never says why**, because anyone can call `/auth/v1/otp` with the public key: sign-up
  closed gives `signup_closed` (403), sign-up open gives `sms_refused: no_allowance` (403), which is what
  the Send SMS hook answers for every other number called directly. Keep the two equal. The person is
  told by `POST /auth/otp`, which asks `check_phone_signup_block` after Turnstile and the rate limits.
  A banned person whose account still exists can still sign in (to see why).
  Lifting a block doesn't change the status of an account that still exists: use `set_user_status`.
- **Phone hash key:** Vault secret `phone_hash_key`, generated by the migration; nobody handles it.
  Never edit or rotate it: **losing it empties the ban list** (phones, addresses and Google numbers),
  because old hashes no longer match.
  Without it sign-up answers `phone_check_unavailable` (500) and no code is sent. Banning someone, or
  deleting a suspended account, still works then, but the number isn't listed: that leaves a
  `phone_block.failed` audit row (account id, no phone) and a database warning.
- **A new key and kept evidence:** the hashed number in `private.moderation_evidence` is useless under
  another key. Each copy stores a fingerprint of its key (`offender_phone_key`), so this is noticed:
  `admin_view_evidence` then says `can_ban: false`, and `moderate_report(..., 'ban')` on that deleted
  account fails with `phone_hash_outdated` and leaves the report open, instead of reporting success and
  blocking nobody. Such a person can't be banned by number any more; dismiss the report. While the key is
  only missing, a ban still stores the hash, which counts again if the same key is restored. Rows of
  `private.phone_blocks` have no fingerprint: a new key empties the ban list, as above.
- **Recovery, only after the key was lost:** in the SQL editor run
  `select private.ensure_phone_hash_key(); select private.backfill_phone_blocks();`. Never run the
  backfill as routine: it lists **every** account that is still banned, so it blocks again numbers an
  admin had lifted. Afterwards lift those again with `admin_lift_phone_block` (the `phone_block.lift`
  audit rows say when, by whom and why, not which number). Blocks of deleted accounts can't be restored.
  Restoring a backup into another project loses the key too (Vault's root key differs).
- `mahol-phone-gate-cleanup` (every 15 minutes) deletes expired allowances, day-old webhook ids and
  expired blocks. `private.hook_send_sms` stays the Postgres hook for local and CI.

### Accounts without a phone (Phase 2.6, migrations 20261226160000 to 170200)

| RPC | Who | Result |
|---|---|---|
| `reserve_email_signup(p_email text, p_connection text)` → `reserveEmailSignup(service, email, ip)` | service role: the web server, after Turnstile and its request limits, right before `signInWithOtp({ email })` | `{ allowed, new_account, reason }`. `existing_account` (send, nothing counted), `ok` (one new account for this address within 2 minutes), or refused: `invalid_email`, `email_not_accepted` (throw-away), `blocked`, `signup_closed`, `signup_limit`, `email_limit` (this hour, or 3 accounts confirmed today on this mailbox; Google may still work), `connection_limit`, `unavailable` |
| `admin_add_email_invites(p_emails text[])`, `admin_list_email_invites(p_email?, p_limit?, p_before?, p_before_id?)`, `admin_remove_email_invite(p_invite_id)` → `adminAddEmailInvites`, … | admin's own session | Invites by address, for Google and e-mail codes. Listed partly hidden; audited without addresses. Phone invites stay in `signup_invites` |
| `admin_lift_email_block(p_email, p_reason?)` → `adminLiftEmailBlock` | admin's own session | Frees the address and the Google account listed with it. A phone stays blocked |
| `admin_linked_accounts(p_user_id uuid)` → `adminLinkedAccounts` | moderator's own session | The other live accounts on this person's mailbox (at most 50), address partly hidden |
| `admin_ban_with_linked(p_user_id, p_linked_ids uuid[], p_reason?, p_report_id?)` → `adminBanWithLinked` | moderator's own session | `{ banned_linked }`. Bans the person and the chosen accounts on the same mailbox, all or nothing; with a report it closes that report as a ban. `linked_account_gone`: a chosen account isn't on this mailbox any more or was deleted, and nobody was banned. Each one is audited (`user.linked_ban`, source `same_mailbox`) |
| `get_my_hosting_status()` → `getMyHostingStatus` | signed-in | `{ needs_checked_id, checked }` for the create page |

- **Sign-up hook** (`private.hook_before_user_created`), by `app_metadata.provider`. Its messages are public and
  listed in `SIGNUP_HOOK_MESSAGES`; none says that somebody is banned. Google: ban list (number and address),
  invite, limits; the ID token must carry a verified address. E-mail: only with a reservation, else always
  `email_refused: no_allowance`. Phone: unchanged. Everything else, anonymous included: `signup_not_supported`.
- **Google must be called from the browser** (`signInWithIdToken` with the anon client), because the hook counts
  per connection by the IP address Supabase Auth sees. From our server everybody would share one connection.
- **Limits:** `app_settings.signups_per_hour` (100; 0 stops new accounts) and
  `signups_per_connection_per_hour` (20), for Google and e-mail together;
  at most `email_signups_per_hour` (40) of them by e-mail, so Google always keeps places. A check constraint keeps it
  below the total (unless that is 0). One mailbox gets at most 3 new e-mail accounts in 24 hours, whatever the
  spelling (`private.signups_per_mailbox_per_day()`). Only confirmed accounts count, so a stranger who asks for
  codes to `sana+1@`, `sana+2@` ... can't keep Sana out. Kept when an address is confirmed (trigger on `auth.users`,
  one at a time per mailbox); `reserve_email_signup` then answers `email_limit`. Only someone who reserved more
  than three before typing the codes meets the trigger: Auth reports a general database error (`mailbox_limit` in
  the log). A Google sign-in is never counted or refused there. The hourly limits are counted under a lock; the same address
  or Google account counts once an hour. Phone accounts are limited by `sms_sends_per_hour`.
- **Ban list:** `private.phone_blocks` also holds hashed addresses and Google numbers (`kind`), with the same
  periods. Addresses are compared without the "+" part at the big services that ignore it, Gmail also without dots.
  Domains of one mailbox are equal: gmail/googlemail, icloud/me/mac.com, proton.me/protonmail.com/pm.me/protonmail.ch
  (`private.mailbox_domains`). Older hashes are not rewritten: `private.email_blocked(address)` asks for every
  form that may be stored (`private.email_forms`). Always use it, not `phone_hash_blocked`, for an address.
  `private.phone_block_sources` says which accounts need a block, so unbanning one never frees another's. Only proved identities are
  listed. Later links, confirmations and changes of address are checked by triggers on `auth.users` and
  `auth.identities`; Auth reports those refusals as a general database error.
- **No passwords** on accounts with an address: one given at sign-up isn't kept, setting one fails.
- **Unconfirmed accounts** can't get a gender or 18+ (`email_not_confirmed`), so nothing in the app opens. They
  are deleted after a day (`mahol-signup-cleanup`, which also clears the connection hashes).
- **After a deletion** (20261230100000) no plain address or number stays: a trigger on `auth.users` removes the
  person's invites and their rows in Auth's own log (`auth.audit_log_entries`), for every way to delete, the replay
  after a restore included. An unconfirmed account never takes an invite along. `account-traces.test.ts`
  searches every table. Coming back while sign-up is by invite needs a new invite; the sign-in page says so. We
  don't remember that somebody was invited. Bans stay: they are hashes.
- **Periods:** an e-mail invite nobody used goes after 90 days (`expires_at`, shown to the admin; inviting again starts
  anew; `mahol-invite-cleanup`). Auth's log keeps 30 days (`mahol-auth-log-cleanup`). `export_my_data()` lists
  the person's own invites. Phone invites (`signup_invites`) have no period.
- **Pasted addresses** (invites, `make_first_admin`): `private.clean_email` takes off invisible characters, no-break
  spaces and `mailto:`, takes the part inside the brackets of "Ali Khan <ali@x.pk>", and refuses other brackets,
  quotes and any character outside ASCII. `splitEmails` in core does the same.
- **Interests** come from migration 20261226170200 (production never gets the seed). `unseeded.test.ts` walks
  from the first invite to the first published plan on the migrations alone.
- **Throw-away services:** `private.disposable_email_domains`, by migration from a public list (CC0).
- **Hosts need a checked ID:** `app_settings.hosts_need_checked_id`, on by default, off in seed.sql and by
  the migration where the seed's first user exists (staging). Publishing then fails with `host_check_required`.
- **Hash key:** the one below for phones is used for all of this. Without it no Google or e-mail account can be
  made, confirmed or linked (`signup_check_unavailable`, reservation `unavailable`). Existing people still sign in.
  A ban then writes the audit row `phone_block.failed`, reinstating someone `phone_block.release_failed`: their
  blocks stay until the key is back and they are banned and reinstated again, or an admin lifts them.

### Codes by e-mail (Phase 2.6, migration 20261227100000)

| RPC | Who | Result |
|---|---|---|
| `request_email_code(p_email, p_connection, p_permit_hash, p_locale)` → `requestEmailCode` | service role: `POST /auth/email-code`, right before `signInWithOtp({ email })`. It calls `reserve_email_signup` itself | the same answer, plus `daily_limit` and `monthly_limit`, which are checked first |
| `consume_email_send_allowance(p_user, p_action, p_webhook_id, p_sender, p_permit_hash)` → `consumeEmailSendAllowance` | service role: the `send-email` function | whether this one code may go out; the same webhook id gets the same answer again |
| `return_email_send(p_webhook_id, p_reason)` | service role: `send-email`, when the sender refused | gives the place back; at the sender's own limit it also pauses until the next UTC day |
| `get_sign_in_options()` → `getSignInOptions` | anyone | `{ email_codes }` |

`p_permit_hash` is the SHA-256 of a random value that travels with the one request to Auth, so a stranger's call uses nothing up. The sign-up hook no longer ends the reservation of a new account; `consume_email_send_allowance` does.

Every count is made under the lock `email_send_cap`, so parallel calls can't pass the limit. Settings and SQL: docs/runbooks/deploy.md, "Send Email hook".

### Evidence, notices and consent (migrations 20261226110000 to 110300, 20261226150100 to 150300)

| RPC | Who | Result |
|---|---|---|
| `admin_view_evidence(p_report_ids uuid[])` → `adminViewEvidence` | moderator's own session | Kept copies for 1..100 reports (those without one are left out): text, first name, times, `captured_at`, `expires_at`, `account_deleted`, `can_ban`, and for a plan or profile the version that was reported (`reported_at`, `changed_since_report`, area, cost note, cover, bio). Each copy returned writes an `evidence.view` audit row, so call it when a report is opened, not for every row of a list |
| `moderate_report(id, 'ban')` | moderator | Also works when the account is gone: blocks the number from the kept hash (staff accounts still need an admin) and bans the live account that uses it now, see "Linked ban". `suspend` answers `user_not_found` then |
| `get_legal_version()` → `getLegalVersion` | anyone (anon too) | `{ version, is_placeholder }` |
| `accept_legal_terms(p_version text, p_locale text)` → `acceptLegalTerms` | signed-in, account not deleted | Records the acceptance; twice is harmless. `legal_version_outdated` if it isn't the current version |
| `complete_onboarding(..., p_legal_version text default null)` → `completeOnboarding({ ..., legalVersion })` | the signed-in user | Same as before; with a version the acceptance is saved in the same transaction |
| `get_my_account_status()` → `getMyAccountStatus` | the signed-in user, whatever their status | `{ status: active \| suspended \| banned \| deleted, legal_version, legal_accepted }`. No reason or note |

- **Evidence** (`private.moderation_evidence`): triggers copy a message, plan or profile that has an
  open report just before it is anonymised or deleted, whatever the route. `mahol-purge-evidence`
  (hourly) deletes a copy when its last open report closes, and always within 30 days.
- **The reported version** (`private.report_snapshots`, one row per report): plans and profiles can be
  edited while a report is open, so a trigger on `reports` copies them when the report is filed: title,
  description, area name, cost note and cover, or first name and bio. Per report, so an earlier report of
  a harmless version can't hide what a later one saw. `admin_view_evidence` returns it in place of the
  deletion copy's text and says whether it was edited since. Not copied: messages (nobody can edit one),
  the exact meeting point, profile photos (they can't be uploaded; when they can, add them here).
- **How long:** until that report closes, and at most **30 days after it was filed**, also while the
  content is still online. An account deletion doesn't extend it. `mahol-purge-report-snapshots`, hourly.
  If a report stays open longer, the moderator only has the live content (or the deletion copy) left.
- **Cover files of a reported plan:** while a snapshot names a cover, storage RLS stops the host from
  overwriting or deleting its files; admins still can. When the last snapshot goes and no plan uses the
  cover, the files are queued in `private.storage_deletions` for the `purge-verifications` function.
- **Linked ban** (`app_settings.ban_linked_accounts`, on by default; a working default, see
  `docs/DECISIONS.md` 2026-12-26). When a deleted account is banned, the live account that now has the
  same number is banned too. Never moderators, admins or the acting moderator: then only the number is
  blocked. The `report.ban` audit row says what happened in `linked_ban`: `banned`, `already_banned`,
  `none` (no live account), `off`, `skipped_staff`, `skipped_self` or `unavailable` (hash key missing).
  A linked ban also writes its own `user.linked_ban` row (target = the banned account; metadata
  `report_id`, `offender_id`, `from`, `to`, `source`; no phone, no hash).
  Undo: `set_user_status(<linked account>, 'active')`, which also lifts the number.
  Switch off, as a signed-in admin (audited; no migration):
  `client.from("app_settings").update({ ban_linked_accounts: false }).eq("id", true)`, or in the SQL
  editor `update public.app_settings set ban_linked_accounts = false;`.
- **Notices** are off until `app_settings.moderation_notices` is true. G4 turns them on with a
  one-line migration in the PR that adds the templates:
  `update public.app_settings set moderation_notices = true;`. Types and payloads:
  `moderation_warning` `{}`; `moderation_message_hidden`, `moderation_plan_hidden` (host) and
  `plan_removed` (members) `{ plan_id, plan_title }`. A host cancelling still sends `plan_cancelled`.
  Suspended and banned people get no notification; use `get_my_account_status`. `plan_removed` and
  `moderation_message_hidden` are also sent when the plan's host is suspended or banned; every other
  notice about such a plan is dropped.
- **Legal versions:** `legal_document_sets` + `app_settings.legal_version` (`draft-1`, a placeholder).
  Publish reviewed text by migration: `select private.publish_legal_version('2027-01', false);`.
  A new version asks everyone again, so keep the version for a typo fix. A version that starts with
  `draft` can't be published as reviewed text (`legal_draft_version`; also a check on the table).
- **Sign-up lock:** `public_signup` can't be true while the current text is a placeholder
  (`legal_placeholder`, 23514), unless `app_settings.allow_placeholder_legal` is true. That setting is
  for local, CI and staging (seed.sql sets it), is off by default and isn't writable through the API.
  Never set it in production.
