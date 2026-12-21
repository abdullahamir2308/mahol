# Notification delivery on staging (Phase 2 DoD: delivery >= 95%, quiet hours respected)

**Result: 48 of 48 notifications `sent` (100%) over two full runs, and every one received on each of two real browsers (Chrome through FCM, Edge through WNS). In each run one quiet-hours row stayed `pending` with `deliver_after` = 08:00 Pakistan time. ✅** (A 3-notification trial run gave 3 of 3 as well: 51 of 51.)

| Run | When (Pakistan time) | Staging build | Rows | `sent` | Chrome / Edge received | Enqueue to `sent` |
|---|---|---|---|---|---|---|
| 1 | 2026-12-22 02:55 | 57ba659 | 24 | 24 | 24 / 24 | p50 1.0 s, p95 1.8 s, max 2.2 s |
| 2 | 2026-12-22 03:15, after #76 reached staging | 0cf07cb | 24 | 24 | 24 / 24 | p50 1.4 s, p95 2.2 s, max 2.3 s |

Staging project `hhptefoldwnxcgdwmewy`, script `e2e/scripts/notify-delivery.mjs` (commit `1902f41`). Raw result of run 1 below; run 2 is the same shape.

## What was measured

The real pipeline, end to end (docs/runbooks/notifications.md): `plan_members` trigger, `private.enqueue_notification`, AFTER INSERT trigger, pg_net POST, Edge Function `notify` (staging secrets and VAPID keys), the push service, the browser, and the app's own `apps/web/public/sw.js`.

| | |
|---|---|
| Recipient | seeded test user 5 (host), signed in with the hosted test OTP number, subscribed on two devices |
| Devices | stock headed Chrome (`fcm.googleapis.com`) and stock headed Edge (`wns2-pn1p.notify.windows.com`), each with a fresh profile and notifications granted |
| Trigger | four other test users call `join_plan` then `cancel_membership` on the host's approval plan, six rounds each, so every request is a new `request_received` (no dedupe applies to this type); 24 enqueued in 24 s |
| Measured in the database | read-only SQL through `supabase db query --remote=<ref> --read-only` (the CLI's own login), rows for that user and plan created during the run |
| Measured on the devices | a local collector behind a wrapper around the real `sw.js`: every `push` event is reported with its decrypted payload; the notification tag carries the row id |

| | Count | Share |
|---|---|---|
| Rows enqueued (daytime batch) | 24 | |
| `sent` | 24 | |
| `failed`, `dead`, `pending`, `skipped` | 0, 0, 0, 0 | |
| **Delivery = sent / (sent + failed + dead)** | | **100%** |
| Received by Chrome (FCM), matched to row ids | 24 | 100% |
| Received by Edge (WNS), matched to row ids | 24 | 100% |
| Enqueue to `sent` (database) | p50 1.0 s, p95 1.8 s, max 2.2 s | |

The runbook's failure-rate query (docs/runbooks/notifications.md, "From the table") was run on staging afterwards and read `sent 27, failed 0, failure_pct 0.0` (run 1 plus the trial). That query is no longer "untested against live data".

## Quiet hours (23:00 to 08:00 in the recipient's city time zone)

1. **On staging, a real deferral.** At 02:55 Pakistan time, with the host in a Karachi-zone city, one `request_received` was enqueued. Twenty seconds later the row was `pending`, `attempts 0`, `deliver_after = 2026-12-22 03:00:00+00` (08:00 Pakistan time), nothing sent. Row `c75985ab-7579-4442-814a-823b90824f7f` (the trial run left `262f691b-e961-4936-b2cc-6cd57b4c25a0`, same values). Run 2 left a third (`f1353347-bdbd-4c6d-8dd5-f16a03c609b0`), same values. They are the only `pending` rows on staging; once due, the 5-minute sweep posts them and, as the test subscriptions were removed, they should end `skipped` ("no subscription"). Check after 08:00: `select id, delivery_status, last_error from public.notifications where id in ('c75985ab-7579-4442-814a-823b90824f7f','262f691b-e961-4936-b2cc-6cd57b4c25a0','f1353347-bdbd-4c6d-8dd5-f16a03c609b0');`.
2. **The same user in a daytime zone is not deferred.** The script then moved the host to a throwaway city in `America/New_York` (16:55 local) and the 24 went out within seconds. So the function follows the recipient's city zone, not the server's or the sender's clock.
3. **Unit and pipeline evidence.** `apps/web/tests/notify/quiet-hours.test.ts` (11 tests: the 23:00 to 08:00 window, deferral to the next 08:00 local, month and year rollover, invalid zone falls back to Karachi, New York spring-forward and fall-back, London summer time, a +05:30 zone, and the two exempt types `reminder_2h` and `confirm_request`) and the "quiet hours" cases in `handler.test.ts` (66 tests across the two files, passing today, including "preferences are checked before quiet hours"); `pipeline.integration.test.ts` "quiet hours hold the push until 08:00 local time, then it goes out" runs in CI on a pinned 23:30 clock (it covers the delivery half that was not waited for on staging); pgTAP `145_notifications` pins what the trigger queues and the sweep.
4. **Not run on staging:** the deferred rows being delivered at 08:00 (needs a wait), and the two exempt types (they need a plan that starts within 2 hours, produced by the 5-minute reminder job).

## Why this is a script on a desktop, not a Playwright test

I tried the obvious options first (all on Windows, Playwright 1.66):

| Browser | Result |
|---|---|
| Playwright Chromium (headless shell) | `Notification.permission` stays `denied`; the shell cannot grant it |
| Playwright Chromium, headed | permission granted, `AbortError: Registration failed - permission denied`: this build has no Google API keys, so it cannot register with FCM |
| Playwright Firefox | `AbortError: Error retrieving push subscription`; with the push prefs forced on, `subscribe()` never returns (the build cannot reach Mozilla's push service) |
| Real Chrome or Edge launched by Playwright | same `Registration failed - permission denied`: Playwright's default automation flags disable what push registration needs |
| **Stock Chrome or Edge started by hand with a throwaway profile and driven over CDP (`connectOverCDP`)** | **subscribes: `fcm.googleapis.com` and `wns2-...notify.windows.com`** |

So real-device push can only run on a machine with a desktop browser, not in CI. CI keeps the fake-push-service pipeline test. This is also why the script is not a spec in `e2e/specs/`.

## Honest limits

- The browser subscribes on a `localhost` harness origin with the **staging VAPID public key** and the subscription is stored with the app's own RPC (`claim_push_subscription`, as the signed-in user). The web app's `enablePush` tap and the staging origin were not in the loop (staging is behind Vercel Authentication and the automation-bypass secret is a write-only GitHub secret). Those parts are covered by `day-of.spec.ts` (settings never ask for permission on load), `apps/web/lib/push/*.test.ts` and `sw-push.test.ts`. The key is public by design; it was read from the staging web build (`vercel curl` with the owner's CLI login), the private key was never touched.
- One notification type (`request_received`) in volume. Other types go through the same function, the same template path and the same `sent` rule (unit-tested per type); `plan_updated` and `chat_message` are deduped to one per plan per 10 minutes by design, so they cannot make a 20-row batch from one plan.
- The Supabase Edge Function logs were not read (no log API from here); the database is the source of truth for status, the devices for receipt.
- Clock skew between this PC and the database was not corrected; latency is from database timestamps only.

## Re-run

```bash
# Needs: Supabase CLI logged in (`supabase login`), Chrome (and optionally Edge) installed, Windows paths in
# CHROME_PATH / EDGE_PATH if they differ. Nothing below is secret.
export STAGING_SUPABASE_URL=$(gh variable get NEXT_PUBLIC_SUPABASE_URL --env staging)
export STAGING_SUPABASE_PUBLISHABLE_KEY=$(gh variable get NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY --env staging)
export STAGING_PROJECT_REF=$(gh variable get SUPABASE_PROJECT_REF --env staging) STAGING_CONFIRM=$STAGING_PROJECT_REF
export STAGING_VAPID_PUBLIC_KEY=...   # the public key the staging web build was made with (87 characters, starts with B)
COUNT=24 DEVICES=chrome,edge node e2e/scripts/notify-delivery.mjs
```

The script refuses any project but the one named twice, signs in only the five seeded test numbers, uses a throwaway city and plan, and undoes everything it created (host city, subscriptions, plan, city). It leaves the quiet-hours `pending` rows (users cannot delete notification rows). Run it in the day, or expect the first probe to say "quiet" (that is the point of the probe); the daytime batch always uses a New York city and aborts if that zone is itself in quiet hours.

## Raw result (2026-12-22, trimmed to the fields above)

```json
{ "count": 24, "pushServices": ["chrome:fcm.googleapis.com", "edge:wns2-pn1p.notify.windows.com"],
  "quietProbe": { "karachiHour": 2, "expectedDeferred": true,
    "row": { "delivery_status": "pending", "attempts": 0, "deliver_after": "2026-12-22 03:00:00+00", "sent_at": null } },
  "db": { "rows": 24, "sent": 24, "failed": 0, "dead": 0, "pending": 0, "skipped": 0, "deliveryPct": 100,
          "sentLatencyMs": { "p50": 1002, "p95": 1779, "max": 2196 } },
  "devices": { "chrome": { "received": 24, "receivedPct": 100 }, "edge": { "received": 24, "receivedPct": 100 } },
  "errors": {} }
```
