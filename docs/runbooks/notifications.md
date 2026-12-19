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
| pending/failed | push service answers 401/403: it refused OUR VAPID credentials | `failed`, then `dead` after the 5th attempt | a configuration problem, not a device problem: logged as `notify.config_error`, `last_error` is `VAPID credentials refused (http_401)`. Retried like an outage, and subscriptions are left alone so fixing the keys needs no re-subscribe |
| pending/failed | push service refuses the request itself (400, 413, other 4xx) | `dead` | retrying the same request cannot help. The subscription's `failed_count` goes up (visibility only) |
| any | reminder more than 1-2 h late, anything else more than 24 h late | `skipped` | `skipped: stale`. A 2-hour reminder at the start time is wrong, not late |
| `sent`, `skipped`, `dead` | posted again | unchanged | the function answers `noop` (idempotent). Two overlapping posts cannot double-send: `attempts` is claimed with a compare-and-swap |

**Subscriptions are deleted only when the push service answers 404 or 410, or when a subscription's keys cannot be used to encrypt.** A 401, 403, 400 or 413 never deletes anything: 401/403 say the push service does not accept our credentials, which hits every device alike.

**Delivery is at-least-once.** If the function crashes, or the database write that marks the row `sent` fails (the function then answers 500 and the sweep retries), after a push service has already accepted the message, the device can see the same notification twice. Each notification carries a `tag` and the service worker replaces a notification with the same tag in place, so a duplicate normally shows once; it is not guaranteed. Nothing in the pipeline is exactly-once, and the compare-and-swap on `attempts` only prevents two *concurrent* runs from both sending.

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
| Saving a subscription | `POST/DELETE /api/push/subscription` (`apps/web/app/api/push/subscription/route.ts`), as the signed-in user. Saving calls W2.1's `claim_push_subscription` RPC through `claimPushSubscription` in `@mahol/db` (one atomic upsert; an endpoint another account holds moves to the caller only when it comes with the same `p256dh` and `auth`). Never the service role |
| Allowed push services | `https://` and exactly: `fcm.googleapis.com`, `updates.push.services.mozilla.com`, `*.notify.windows.com`, `push.apple.com` (and `*.push.apple.com`). The database CHECK `push_subscriptions_webpush_shape` is the authority; `apps/web/lib/push/endpoints.ts` and `supabase/functions/_shared/push-endpoints.ts` carry the same pattern, and a unit test (`lib/push/server.test.ts`) reads the pattern out of the migration and fails if either copy differs. Add a service in all three together |
| Service worker | `apps/web/public/sw.js`: `push`, `notificationclick`, `pushsubscriptionchange` |
| Deploy | `.github/workflows/deploy-staging.yml`: functions, secrets, Vault, reachability check |
| Tests | `apps/web/tests/notify/`, `apps/web/tests/sw-push.test.ts`, `apps/web/lib/push/*.test.ts`, `apps/web/app/api/push/` (Vitest; they import the function code, which is why they live in `@mahol/web` and run in CI's `unit` job) |

Nothing in the UI calls `enablePush` yet. The settings toggle belongs to W2.4/W2.5 (S11/S14); until it lands no one is subscribed.

## Secrets and configuration

Names only; values are typed at the service's own prompt, never into chat or a file (docs/ops.md §16).

| Name | What | Where it lives | Set by |
|---|---|---|---|
| `VAPID_PUBLIC_KEY` | Web Push public key: exactly 87 base64url characters, starting with `B` | GitHub env `staging` secret; also the function secret; also built into the web app as `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | `gh secret set VAPID_PUBLIC_KEY --env staging` |
| `VAPID_PRIVATE_KEY` | Web Push private key: exactly 43 base64url characters, and the matching half of the public key | GitHub env `staging` secret; function secret | `gh secret set VAPID_PRIVATE_KEY --env staging` |
| `NOTIFY_SECRET` | shared secret, database to function: 32 to 255 characters of `A-Z a-z 0-9 _ : @ . / + = -` | GitHub env `staging` secret; function secret; Vault `notify_secret` | `gh secret set NOTIFY_SECRET --env staging` (value: `openssl rand -hex 32`) |
| `VAPID_SUBJECT` | contact for push services, `mailto:` or `https:` | GitHub env var (optional, falls back to `STAGING_URL`); function secret | `gh variable set VAPID_SUBJECT --env staging` |
| Vault `notify_url` | `https://<ref>.supabase.co/functions/v1/notify` | Supabase Vault | written by the workflow |

`deploy-staging.yml` (after migrations, before the web deploy) deploys `notify` with `--no-verify-jwt`, runs `supabase secrets set`, writes both Vault entries (create or update, so rerunning is safe), then calls the function with a wrong secret and requires the function's own `{"error":"unauthorized"}` (the Supabase gateway answering instead would mean the JWT check is still on). With any of the three secrets missing the whole configuration step skips with a notice and the deploy stays green; the function still deploys and answers 503 until configured. The database trigger does nothing while either Vault entry is missing, so nothing posts to a half-configured function.

The configuration step checks every value's shape before it changes anything and fails with a named error (`NOTIFY_SECRET must be 32 to 255 characters...`, `VAPID_PUBLIC_KEY must be exactly 87 base64url characters starting with B`, `VAPID_PRIVATE_KEY must be exactly 43...`), so a truncated paste or a swapped key fails the deploy instead of surfacing as 401/403 from every push service. The function repeats the check at start-up and also signs once with the private key and verifies with the public key: a private key that belongs to a different public key makes it answer 503 `not_configured` and log `notify.misconfigured` (nothing is sent).

### First-time setup (staging)

1. Generate keys on a machine you trust. `pnpm --filter @mahol/web vapid:generate` prints `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`; `npx web-push generate-vapid-keys` gives the same format. To keep the private key out of any shared terminal or chat, write it to the gitignored local file instead: `pnpm --filter @mahol/web vapid:generate -- --out supabase/functions/.env`. It prints only the public key, and refuses to overwrite an existing private key or to write to a path git does not ignore.
2. Store them: `gh secret set VAPID_PUBLIC_KEY --env staging`, `gh secret set VAPID_PRIVATE_KEY --env staging`, `gh secret set NOTIFY_SECRET --env staging`, optionally `gh variable set VAPID_SUBJECT --env staging --body "mailto:<an address you read>"`.
3. Run the workflow (Actions, Deploy staging, Run workflow on `main`), or merge any PR.
4. Check the run summary says "Notifications configured on staging". Then `curl -s -X POST -H 'x-notify-secret: x' https://<ref>.supabase.co/functions/v1/notify` must answer `{"error":"unauthorized"}`.
5. `NEXT_PUBLIC_VAPID_PUBLIC_KEY` is passed to the web build by the workflow. UNVERIFIED until the first run: it relies on the Vercel CLI handing the step's environment to `next build`, as the Sentry token does. If the app reports push as unavailable (`no_vapid_key`), set it in the Vercel project instead: `vercel env add NEXT_PUBLIC_VAPID_PUBLIC_KEY production` (it prompts), then redeploy.

**Rotating VAPID keys** invalidates every existing subscription: a subscription is bound to the public key it was created with, and push services answer 401/403 (not 404/410) for the old ones. The function treats 401/403 as a configuration problem (retry, `notify.config_error`) and never deletes subscriptions for it, so a rotation does not clean up after itself.

- Browsers that come back fix themselves: `syncPushSubscription` sees the key changed, removes the old row (`DELETE /api/push/subscription`), unsubscribes and subscribes with the new key.
- Devices that never come back keep a dead row. After the deploy with the new keys has finished, remove everything created before the rotation: `delete from public.push_subscriptions where created_at < '<time the new keys went live>';`.
- Notifications for users who have not returned yet fail with `VAPID credentials refused (http_403)` and end `dead` after 5 attempts. They are stale by the time anyone returns; re-drive only if one still matters.
- Changing both keys at once is required: the function refuses a pair that does not match.

Rotate `NOTIFY_SECRET` freely: change the GitHub secret and rerun the workflow, which updates both sides.

The hourly verification-photo purge is a second database-called function with its own secret (`PURGE_SECRET`, Vault `purge_url` and `purge_secret`), configured by the same workflows in a separate step: `docs/runbooks/purge-verifications.md`.

## Local development

```bash
cp supabase/functions/.env.example supabase/functions/.env     # gitignored; fill in
pnpm --filter @mahol/web vapid:generate -- --out supabase/functions/.env   # keys only
supabase functions serve notify --no-verify-jwt --env-file supabase/functions/.env
```

- The service worker registers only in a production build (`apps/web/app/_pwa/sw-register.tsx`): test push with `pnpm build && pnpm start`, on `localhost` (a secure context). Put `NEXT_PUBLIC_VAPID_PUBLIC_KEY=<public key>` in the shell or `apps/web/.env.local` before building.
- Local database to local function: pg_net runs inside Docker, so the Vault `notify_url` must be reachable from there, for example `http://host.docker.internal:54321/functions/v1/notify` on Docker Desktop. `notify_secret` is the same value as `NOTIFY_SECRET` in `.env`.
- `supabase/config.jsonc` carries `functions.notify.verify_jwt = false` (and the same for `purge-verifications`), so `supabase start` serves both the way the hosted project does. Put `NOTIFY_SECRET` and the VAPID values in `supabase/functions/.env` and restart the stack; the seed's Vault `notify_secret` is `local-notify-secret`, so use that value locally.
- Unit tests: `pnpm --filter @mahol/web test` (everything below `apps/web/tests/notify/`).

### Run it end to end (insert to push)

`apps/web/tests/notify/pipeline.integration.test.ts` runs in CI's `e2e` job (`E2E_SUPABASE=1`, local stack) and locally:

```bash
pnpm db:start
# values come from the stack, none are secrets (local demo keys); the admin key is the stack's own
eval "$(pnpm --silent --filter @mahol/db exec supabase status -o env --workdir ../.. | sed -n 's/^API_URL=/export NEXT_PUBLIC_SUPABASE_URL=/p;s/^ANON_KEY=/export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=/p;s/^SERVICE_ROLE_KEY=/export E2E_SUPABASE_ADMIN_KEY=/p')"
E2E_SUPABASE=1 pnpm --filter @mahol/web exec vitest run tests/notify/pipeline.integration.test.ts
```

What is real: the plan-request trigger and RLS, `claim_push_subscription` and its endpoint CHECK, PostgREST, the notify handler and store, RFC 8291 encryption, the VAPID signature (verified with the public key). What is fake: the push service, which decrypts the body with the subscriber's private key and answers with the status the scenario asks for. Scenarios: delivered and readable (and idempotent), 410 deletes the subscription, 403 retries with `notify.config_error`, 503 retries then succeeds, notifications switched off, quiet hours then delivery, no subscription, wrong secret and unknown id, and the Edge runtime answering both functions without a JWT. The scenarios run on a pinned Pakistan clock (12:00 and 23:30), so the result does not depend on the hour of the run. It runs the handler in the test process on purpose: the Edge runtime would send to real push services.

The one hop it cannot cover in CI is Postgres to HTTP (pg_net posting the trigger's request to a handler). Checked once on the local stack (Docker Desktop): run the handler in a Node server on the host, set Vault `notify_url` to `http://host.docker.internal:<port>/functions/v1/notify` and `notify_secret` to the handler's secret, request a spot on an approval plan, and the row went `pending` to `sent` with the POST carrying `x-notify-secret` and `{"notification_id": ...}`. pgTAP (`145_notifications.test.sql`) pins what the trigger queues.

## Test-fire

**1. Is this device and key pair good? (no database)**

```bash
# In the browser where notifications are on, DevTools console:
copy(JSON.stringify((await (await navigator.serviceWorker.ready).pushManager.getSubscription()).toJSON()))
# paste into a file OUTSIDE the repo, e.g. ~/sub.json, then:
node --env-file=supabase/functions/.env supabase/functions/_scripts/send-test-push.mjs --subscription ~/sub.json
```

It prints the push service host and `OK (HTTP 201)` or the reason (never the endpoint). Node prints a harmless "Reparsing as ES module" notice. `GONE` means that subscription expired. `RETRY ... (HTTP 401)` or `(HTTP 403)` means the push service refused the VAPID credentials: the public key the browser subscribed with differs from `VAPID_PUBLIC_KEY`, or the private key is not its match. `RETRY` with 429 or 5xx is the push service being slow. `REJECTED` is a request-level refusal (400, 413).

**2. The whole pipeline**: enqueue a real notification for a test user and watch the row.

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
| `VAPID credentials refused (http_403)` / `(http_401)` | the push service does not accept our credentials: the device subscribed with a different public key (after a rotation), or the keys in the function secrets are wrong. Subscriptions are kept | compare `VAPID_PUBLIC_KEY` (function secret) with the `NEXT_PUBLIC_VAPID_PUBLIC_KEY` the deployed web app was built with; look for `notify.config_error` in the logs. After fixing, re-drive the notifications that still matter |
| `rejected: http_400` / `http_413` | the push service refused the request itself | run `send-test-push.mjs` against a device; report the host and status |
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

**Kill switch.** `delete from vault.secrets where name = 'notify_url';` stops the trigger posting (rows stay `pending`; the sweep reads the same Vault entries and also sends nothing). Rerunning the workflow puts it back. Unsetting `NOTIFY_SECRET` makes the function answer 503 and leave rows untouched.

## Production

`release.yml` deploys the functions the same way as staging (`--use-api --yes --remote=<ref>`, and `--no-verify-jwt` for `notify` and `purge-verifications` only; the Supabase CLI 3.6 `functions deploy` has no `--project-ref`) and runs the same "answers 401" checks right after, before the web deploy and again after a rollback. It configures the purge (function secret and Vault, skipped with a notice when `PURGE_SECRET` is not in the `production` environment) but not notifications: production has no notification configuration automation yet (production is deferred). Until a Configure step is added to the release job, `notify` answers 503 `not_configured` there and the database trigger does nothing without the Vault entries, which is the safe state.

## Metrics and the §9.3 alert

Every attempt writes one JSON log line (`service: "notify"`, no names, no endpoints, no message text):

| `msg` | Level | Fields |
|---|---|---|
| `notify.sent` | info | `notification_id`, `type`, `attempt`, `devices_ok`, `devices_gone`, `latency_ms` |
| `notify.failed` | warn, or error when `final: true` (dead) | `notification_id`, `type`, `attempt`, `error`, `retry_in_min`, `latency_ms` |
| `notify.skipped` / `notify.deferred` | info | `reason` (`pref_off`, `no_subscription`, `subscriptions_expired`, `stale`, `quiet_hours`, ...) |
| `notify.config_error` | error | `notification_id`, `type`, `attempt`, `status` (401 or 403), `devices_refused`, `devices_ok`: the push service refused our VAPID credentials. Also emitted when another device accepted the push (a rotation leaves old and new subscriptions side by side) |
| `notify.error`, `notify.misconfigured`, `notify.unauthorized` | error / error / warn | what is wrong, never a secret |

**Failure rate, last hour** (what the alert measures): `notify.failed` over `notify.sent + notify.failed`, with at least 20 attempts so a quiet hour does not page anyone. `skipped` and `deferred` are not failures. A credentials refusal (`notify.config_error`) counts: it is `notify.failed` too.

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
3. Test-fire it once for the Phase 2 DoD on **staging**: generate a fresh matching pair (`pnpm --filter @mahol/web vapid:generate`) and set it as the function secrets only (not in GitHub), so existing subscriptions get 403 from their push services. A mismatched pair would not do: the function refuses it (503) and sends nothing. Enqueue 20+ test notifications, watch the alert fire, put the real keys back by rerunning the deploy workflow, and re-drive. Record the date here.
4. Add the Terraform to `infra/modules/monitoring` in the same PR.

Until then the weekly check is the table query above, and the dead-letter query shows trouble within minutes.

## Known limits and follow-ups

- **Shared devices.** `claim_push_subscription` moves an endpoint to the signed-in account only when the request carries the endpoint's own `p256dh` and `auth` (a browser can prove it by being the browser). A mismatch is `endpoint_taken`, which the route answers 409 and the client treats as "subscribe again for a new endpoint". Account A's old row then stays until the push service reports it gone, so call `disablePush` on sign-out (W2.4 wiring) to remove it early.
- **Subscription cap.** The database allows 20 subscriptions per account (`too_many_subscriptions`); the route then removes the account's oldest rows (by `last_seen_at`) once and retries.
- **Urdu copy** is a draft for co-founder review (W2.7).
- **iOS Safari** delivers Web Push only to an installed home-screen app (iOS 16.4+); there `PushManager` is missing in a normal tab and `getPushState` reports `unsupported`. The UI should say "install the app first".
- A device that failed while another succeeded for the same notification is not retried (at least one device is the success rule).
