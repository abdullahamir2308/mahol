# Runbook: notifications (Web Push)

Phase 2, W2.2. Covers docs/ops.md §9.3 "Notification failures" and the delivery pipeline built for `docs/phases/phase-2.md` W2.2. The table and trigger side is W2.1 (`docs/phases/phase-2-plan.md`, "Wave 1 contract"); this page is the delivery side.

## How a notification reaches a phone

```
private.enqueue_notification()   inserts a row into public.notifications (pending)
  -> AFTER INSERT trigger         pg_net POST { "notification_id": ... } to Vault notify_url, header x-notify-secret
  -> Edge Function `notify`       supabase/functions/notify (service role, Deno)
       loads row + profile + city timezone + subscriptions
       preferences off?           -> skipped
       quiet hours?               -> stays pending, deliver_after = next 08:00 local
       renders en/ur text         -> Web Push (VAPID, aes128gcm) to each device
       writes status, attempts, last_error, sent_at
  -> push service (FCM, Mozilla, WNS, Apple) -> browser -> public/sw.js `push` -> notification
  -> tap                          sw.js `notificationclick` opens the url
pg_cron sweep, every 5 min        re-posts pending/failed rows that are due and have attempts < 5
```

### Row lifecycle (`notifications.delivery_status`)

| From | Event | To | Notes |
|---|---|---|---|
| pending/failed | category switched off in `profiles.notification_prefs` | `skipped` | `last_error = "skipped: <category> notifications are off"`. Plan changes, verification and report outcomes cannot be switched off |
| pending/failed | no subscription, or all answered 404/410 | `skipped` | `last_error` says which. Not a failure: the in-app list still has the row |
| pending/failed | 23:00-08:00 in the city's timezone (default `Asia/Karachi`) | pending | only `deliver_after` moves. `reminder_2h` and `confirm_request` are exempt |
| pending/failed | at least one device accepted (201) | `sent` | `sent_at` set, `last_error` cleared. A device that failed while another succeeded is not retried |
| pending/failed | 429, 5xx, timeout, network error | `failed` | `attempts` +1, `deliver_after` = now + 1, 5, 15, 30 min (the sweep runs every 5 min, so these are floors) |
| failed | 5th attempt fails | `dead` | the dead letter. `last_error` keeps the final reason |
| pending/failed | push service refuses the request itself (400, 401, 403, 413) | `dead` | retrying the same request cannot help. Usually a VAPID key mismatch |
| any | reminder more than 1-2 h late, anything else more than 24 h late | `skipped` | `skipped: stale`. A 2-hour reminder at the start time is wrong, not late |
| `sent`, `skipped`, `dead` | posted again | unchanged | the function answers `noop` (idempotent). Two overlapping posts cannot double-send: `attempts` is claimed with a compare-and-swap |

### What the database must put in `payload`

The templates read these keys; any can be missing (the text then says "a plan", "Someone", "a crew"):

| Key | Used by |
|---|---|
| `plan_id` (uuid), `plan_title` | every plan type; builds the click URL |
| `actor_id` (uuid), `actor_name` | `request_received`, `crew_invite`, `new_follower` (the person who did it, first name + initial, never a full name) |
| `crew_name` | `crew_invite` |

Chat messages never put message text in a notification (lock screens). Click targets are built from ids only, never from a URL in the payload: `request_received` opens `/plans/<id>/requests`, `chat_message` `/p/<id>/chat`, `rate_plan` `/plans/<id>/after`, `new_follower` `/u/<actor_id>`, `verification_decided` `/verify`, `crew_invite` and `report_actioned` `/notifications`, everything else `/p/<id>`. One table in `supabase/functions/notify/templates.ts` (`notificationUrl`); change it there if W2.3/W2.4 use other routes.

The in-app list (S11) needs no extra API: a signed-in user selects their own rows (RLS) and updates `read_at`. Render with the same copy, `t("notify.<type>.title")` and `.body`, passing `plan`, `actor`, `crew` from the payload.

## Where things live

| Thing | Where |
|---|---|
| Function | `supabase/functions/notify/` (`index.ts` Deno entry, `handler.ts` logic, `store.ts` DB, `templates.ts`, `quiet-hours.ts`, `prefs.ts`) |
| Web Push + VAPID (Web Crypto, no dependency) | `supabase/functions/_shared/webpush.ts` |
| Copy (en, ur) | `packages/i18n/messages/{en,ur}.json`, namespace `notify`. The function bundles a snapshot, `notify/messages.generated.ts`. After editing copy run `pnpm --filter @mahol/web notify:sync`; a unit test fails while the snapshot is stale |
| Browser: permission, subscribe, unsubscribe, upkeep | `apps/web/lib/push/client.ts` (`enablePush` must be called from a tap; `syncPushSubscription` on app start; `disablePush` on switch-off and sign-out) |
| Saving a subscription | `POST/DELETE /api/push/subscription` (`apps/web/app/api/push/subscription/route.ts`), as the signed-in user through RLS. Never the service role |
| Service worker | `apps/web/public/sw.js`: `push`, `notificationclick`, `pushsubscriptionchange` |
| Deploy | `.github/workflows/deploy-staging.yml`: functions, secrets, Vault, reachability check |
| Tests | `apps/web/tests/notify/`, `apps/web/tests/sw-push.test.ts`, `apps/web/lib/push/*.test.ts`, `apps/web/app/api/push/` (Vitest; they import the function code, which is why they live in `@mahol/web` and run in CI's `unit` job) |

Nothing in the UI calls `enablePush` yet. The settings toggle belongs to W2.4/W2.5 (S11/S14); until it lands no one is subscribed.

## Secrets and configuration

Names only; values are typed at the service's own prompt, never into chat or a file (docs/ops.md §16).

| Name | What | Where it lives | Set by |
|---|---|---|---|
| `VAPID_PUBLIC_KEY` | Web Push public key (87 chars) | GitHub env `staging` secret; also the function secret; also built into the web app as `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | `gh secret set VAPID_PUBLIC_KEY --env staging` |
| `VAPID_PRIVATE_KEY` | Web Push private key (43 chars) | GitHub env `staging` secret; function secret | `gh secret set VAPID_PRIVATE_KEY --env staging` |
| `NOTIFY_SECRET` | shared secret, database to function | GitHub env `staging` secret; function secret; Vault `notify_secret` | `gh secret set NOTIFY_SECRET --env staging` (value: `openssl rand -hex 32`) |
| `VAPID_SUBJECT` | contact for push services, `mailto:` or `https:` | GitHub env var (optional, falls back to `STAGING_URL`); function secret | `gh variable set VAPID_SUBJECT --env staging` |
| Vault `notify_url` | `https://<ref>.supabase.co/functions/v1/notify` | Supabase Vault | written by the workflow |

`deploy-staging.yml` (after migrations, before the web deploy) deploys `notify` with `--no-verify-jwt`, runs `supabase secrets set`, writes both Vault entries (create or update, so rerunning is safe), then calls the function with a wrong secret and requires the function's own `{"error":"unauthorized"}` (the Supabase gateway answering instead would mean the JWT check is still on). With any of the three secrets missing the whole configuration step skips with a notice and the deploy stays green; the function still deploys and answers 503 until configured. The database trigger does nothing while either Vault entry is missing, so nothing posts to a half-configured function.

### First-time setup (staging)

1. Generate keys on a machine you trust. `pnpm --filter @mahol/web vapid:generate` prints `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`; `npx web-push generate-vapid-keys` gives the same format. To keep the private key out of any shared terminal or chat, write it to the gitignored local file instead: `pnpm --filter @mahol/web vapid:generate -- --out supabase/functions/.env`. It prints only the public key, and refuses to overwrite an existing private key or to write to a path git does not ignore.
2. Store them: `gh secret set VAPID_PUBLIC_KEY --env staging`, `gh secret set VAPID_PRIVATE_KEY --env staging`, `gh secret set NOTIFY_SECRET --env staging`, optionally `gh variable set VAPID_SUBJECT --env staging --body "mailto:<an address you read>"`.
3. Run the workflow (Actions, Deploy staging, Run workflow on `main`), or merge any PR.
4. Check the run summary says "Notifications configured on staging". Then `curl -s -X POST -H 'x-notify-secret: x' https://<ref>.supabase.co/functions/v1/notify` must answer `{"error":"unauthorized"}`.
5. `NEXT_PUBLIC_VAPID_PUBLIC_KEY` is passed to the web build by the workflow. UNVERIFIED until the first run: it relies on the Vercel CLI handing the step's environment to `next build`, as the Sentry token does. If the app reports push as unavailable (`no_vapid_key`), set it in the Vercel project instead: `vercel env add NEXT_PUBLIC_VAPID_PUBLIC_KEY production` (it prompts), then redeploy.

**Rotating VAPID keys** invalidates every subscription. Browsers re-subscribe on their next visit (`syncPushSubscription` notices the key changed), and expired rows are deleted when a push service answers 404/410. Rotate `NOTIFY_SECRET` freely: change the GitHub secret and rerun the workflow, which updates both sides.

## Local development

```bash
cp supabase/functions/.env.example supabase/functions/.env     # gitignored; fill in
pnpm --filter @mahol/web vapid:generate -- --out supabase/functions/.env   # keys only
supabase functions serve notify --no-verify-jwt --env-file supabase/functions/.env
```

- The service worker registers only in a production build (`apps/web/app/_pwa/sw-register.tsx`): test push with `pnpm build && pnpm start`, on `localhost` (a secure context). Put `NEXT_PUBLIC_VAPID_PUBLIC_KEY=<public key>` in the shell or `apps/web/.env.local` before building.
- Local database to local function: pg_net runs inside Docker, so the Vault `notify_url` must be reachable from there, for example `http://host.docker.internal:54321/functions/v1/notify` on Docker Desktop. `notify_secret` is the same value as `NOTIFY_SECRET` in `.env`.
- `supabase/config.jsonc` should carry `functions.notify.verify_jwt = false` so `supabase start` serves it the same way (W2.1 owns that file; until then pass `--no-verify-jwt` as above).
- Unit tests: `pnpm --filter @mahol/web test` (everything below `apps/web/tests/notify/`).

End-to-end delivery against the local stack (insert a row, see the push on a real device) is pending W2.1's merge: it needs the tables, the trigger and the sweep. Nothing in the function depends on guesses about them beyond the column names in the Wave 1 contract; `store.test.ts` pins every query.

## Test-fire

**1. Is this device and key pair good? (no database)**

```bash
# In the browser where notifications are on, DevTools console:
copy(JSON.stringify((await (await navigator.serviceWorker.ready).pushManager.getSubscription()).toJSON()))
# paste into a file OUTSIDE the repo, e.g. ~/sub.json, then:
node --env-file=supabase/functions/.env supabase/functions/_scripts/send-test-push.mjs --subscription ~/sub.json
```

It prints the push service host and `OK (HTTP 201)` or the reason (never the endpoint). Node prints a harmless "Reparsing as ES module" notice. `GONE` means that subscription expired; `REJECTED (403)` almost always means the public key the browser subscribed with differs from `VAPID_PUBLIC_KEY`.

**2. The whole pipeline (needs W2.1)**: enqueue a real notification for a test user and watch the row.

```sql
select private.enqueue_notification('<user uuid>', 'plan_updated',
  jsonb_build_object('plan_id', '<plan uuid>', 'plan_title', 'Test plan'));
select id, type, delivery_status, attempts, last_error, sent_at, deliver_after
from public.notifications where user_id = '<user uuid>' order by created_at desc limit 5;
```

Within a few seconds `delivery_status` is `sent` and the phone shows "Plan updated". Run it between 23:00 and 08:00 local with `chat_message` to see the deferral (`deliver_after` moves to 08:00, status stays `pending`).

**3. The function alone**: with the wrong secret it must answer 401; with the right one and a row id it answers `{"status":...}`. Do not paste the real secret into a terminal history: read it from Vault in SQL (below, re-drive).

## Dead letters and re-drive

```sql
-- what is stuck or dead, newest first
select id, type, delivery_status, attempts, last_error, deliver_after
from public.notifications
where delivery_status in ('failed', 'dead')
order by deliver_after desc limit 50;

-- by reason
select delivery_status, last_error, count(*) from public.notifications
where delivery_status in ('failed', 'dead') group by 1, 2 order by 3 desc;
```

Reading `last_error`:

| `last_error` | Meaning | Do |
|---|---|---|
| `http_429`, `http_5xx`, `TimeoutError...`, `TypeError: fetch failed` | push service outage or throttling | wait; the sweep retries. If it persists for hours check the provider's status page |
| `rejected: http_403` / `http_401` | VAPID mismatch: the device subscribed with a different public key, or the private key is wrong | compare `VAPID_PUBLIC_KEY` (function secret) with the `NEXT_PUBLIC_VAPID_PUBLIC_KEY` the deployed web app was built with |
| `rejected: http_400` | the push service refused the request | run `send-test-push.mjs` against a device; report the host and status |
| `unknown notification type: X` / `no template for type: X` | the database enqueues a type the deployed function does not know (deployed out of order) | deploy the function (rerun the workflow); then re-drive |
| `skipped: ...` | not an error, see the lifecycle table | nothing |
| `max attempts reached` | a row was re-posted after it already used 5 attempts | re-drive if still relevant |

Re-drive after fixing the cause (a stale reminder is skipped on its own; do not re-drive old ones):

```sql
update public.notifications
set delivery_status = 'pending', attempts = 0, last_error = null, deliver_after = now()
where delivery_status = 'dead' and id = any ('{<uuid>,<uuid>}');   -- or a narrow created_at window
```

The sweep posts them within 5 minutes. To post one right now without the secret ever leaving the database:

```sql
select net.http_post(
  url     := (select decrypted_secret from vault.decrypted_secrets where name = 'notify_url'),
  headers := jsonb_build_object('content-type', 'application/json',
             'x-notify-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'notify_secret')),
  body    := jsonb_build_object('notification_id', '<notification uuid>'));
```

`select * from net._http_response order by created desc limit 5;` shows what the function answered.

**Kill switch.** `delete from vault.secrets where name = 'notify_url';` stops the trigger posting (rows stay `pending`; confirm with W2.1 that the sweep also reads it). Rerunning the workflow puts it back. Unsetting `NOTIFY_SECRET` makes the function answer 503 and leave rows untouched.

## Metrics and the §9.3 alert

Every attempt writes one JSON log line (`service: "notify"`, no names, no endpoints, no message text):

| `msg` | Level | Fields |
|---|---|---|
| `notify.sent` | info | `notification_id`, `type`, `attempt`, `devices_ok`, `devices_gone`, `latency_ms` |
| `notify.failed` | warn, or error when `final: true` (dead) | `notification_id`, `type`, `attempt`, `error`, `retry_in_min`, `latency_ms` |
| `notify.skipped` / `notify.deferred` | info | `reason` (`pref_off`, `no_subscription`, `subscriptions_expired`, `stale`, `quiet_hours`, ...) |
| `notify.error`, `notify.misconfigured`, `notify.unauthorized` | error / error / warn | what is wrong, never a secret |

**Failure rate, last hour** (what the alert measures): `notify.failed` over `notify.sent + notify.failed`, with at least 20 attempts so a quiet hour does not page anyone. `skipped` and `deferred` are not failures.

- Now, in Supabase Dashboard, Logs Explorer (staging project), UNTESTED against live logs because no push has been sent yet:

  ```sql
  select
    countif(event_message like '%"msg":"notify.sent"%')   as sent,
    countif(event_message like '%"msg":"notify.failed"%') as failed
  from function_logs
  where timestamp > timestamp_sub(current_timestamp(), interval 1 hour);
  ```

- From the table, with no log access (rows due in the last hour; there is no failure timestamp column, so this is approximate):

  ```sql
  select
    count(*) filter (where delivery_status = 'sent')                  as sent,
    count(*) filter (where delivery_status in ('failed', 'dead'))     as failed,
    round(100.0 * count(*) filter (where delivery_status in ('failed', 'dead'))
          / nullif(count(*) filter (where delivery_status in ('sent', 'failed', 'dead')), 0), 1) as failure_pct
  from public.notifications
  where deliver_after > now() - interval '1 hour' and deliver_after <= now();
  ```

**Alert (docs/ops.md §9.3, P2): push failure rate above 5% over 1 hour, minimum 20 attempts.** Not wired. It needs Better Stack Logs and a log drain from the Supabase project, and as of 2026-12-19 there is no Better Stack account and Supabase log drains are a Pro feature. `infra/modules/monitoring` only has uptime monitors (it manages `betteruptime_monitor`), so there is no honest Terraform to add yet and nothing was applied. When both exist:

1. Better Stack, Logs: add a source for the Supabase project's Edge Function logs (drain).
2. Alert on the ratio above over a 1 hour window with the 20-attempt floor, severity P2 (email and push, no call), link `docs/runbooks/incident.md#notification-failures-p2`.
3. Test-fire it once for the Phase 2 DoD: temporarily set `VAPID_PRIVATE_KEY` on **staging** to a wrong value of the right shape, enqueue 20+ test notifications, watch the alert, restore the key, re-drive. Record the date here.
4. Add the Terraform to `infra/modules/monitoring` in the same PR.

Until then the weekly check is the table query above, and the dead-letter query shows trouble within minutes.

## Known limits and follow-ups

- **Shared devices.** `push_subscriptions.endpoint` is unique and RLS hides other users' rows, so account B signing in on a browser that account A subscribed cannot insert the same endpoint (the route answers 409). The client then throws that subscription away and subscribes again for a new endpoint, but account A's row keeps pointing at the old one until the push service reports it gone, so A's pushes can still reach that browser. Call `disablePush` on sign-out (W2.1/W2.4 wiring), or give W2.1 a definer RPC that takes over an endpoint.
- **Types and the web client.** `push_subscriptions` is not in `@mahol/db` types until W2.1 regenerates them; `lib/push/server.ts` uses a small local interface (`TODO(W2.1 types)`).
- **Urdu copy** is a draft for co-founder review (W2.7).
- **iOS Safari** delivers Web Push only to an installed home-screen app (iOS 16.4+); there `PushManager` is missing in a normal tab and `getPushState` reports `unsupported`. The UI should say "install the app first".
- A device that failed while another succeeded for the same notification is not retried (at least one device is the success rule).
