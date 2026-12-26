# Runbook: purging verification photos (`purge-verifications`)

Host-verification photos (CNIC front and back, selfie) live in the private `host-verifications` bucket. They are personal data, so they are deleted 30 days after a decision. Storage refuses direct SQL deletes, so the deleting is done through the Storage API by an Edge Function that the database wakes once an hour.

## How it works

```
pg_cron, minute 17 of every hour
  -> private.purge_verification_files()
       1. decisions older than 30 days: queue their files, clear the paths on the row
       2. any other object older than 30 days that no live verification uses: queue it
       3. queue rows whose object is already gone: mark done
       4. if rows are due and Vault has purge_url + purge_secret: pg_net POST {} to purge_url
                                                                   header x-purge-secret
  -> Edge Function purge-verifications (deployed with --no-verify-jwt, checks the secret itself)
       claim_storage_deletions('host-verifications', 100)  -> rows, attempts + 1, last_attempt_at = now
       storage.remove(names)                               -> service role, from the function's own environment
       complete_storage_deletions(ids)                     -> done_at = now()   (only after Storage said yes)
       repeat while batches are full, at most 10 batches (1000 objects) per call
```

- The function claims rows itself; the hourly job only nudges it. A nudge that is lost, or a function that is down, costs nothing: the next hour sends another.
- A row is marked done only after Storage removed the object. If Storage fails the batch stays queued, the function stops for this call, and the row is offered again 50 minutes after its last claim (so the next hourly run picks it up).
- A row gets 24 claims. After that it is left alone (it is stuck, see below) and nothing is lost: the file is still in a private bucket.
- Two overlapping runs cannot take the same rows (`for update skip locked`).
- The database no longer reads Vault `project_url` or `service_role_key` for this. They may still exist in Vault from the earlier design; they are unused and can be deleted by hand whenever convenient. Nothing in the repository reads them.
- The function logs counts only (`purge.completed` with `batches`, `claimed`, `removed`, `failed`); object names contain user ids and are never logged.

The same function also empties the queue of a second bucket, `plan-covers`: photos of reported plans that were kept only as evidence. `private.purge_report_snapshots()` (minute 52 of every hour) queues them when the report closes, or 30 days after it was filed, and wakes the function with the same secret. All checks below work for it with `bucket_id = 'plan-covers'`. Until the function is configured those photos stay at their public, unguessable address.

## Secrets and configuration

Names only; values are typed at the service's own prompt, never into chat or a file (docs/ops.md §16).

| Name | What | Where it lives | Set by |
|---|---|---|---|
| `PURGE_SECRET` | shared secret, database to function: 32 to 255 characters of `A-Z a-z 0-9 _ : @ . / + = -` | GitHub env `staging` and `production` secret; function secret; Vault `purge_secret` | `gh secret set PURGE_SECRET --env staging` (and `--env production`); value: `openssl rand -hex 32` |
| Vault `purge_url` | `https://<ref>.supabase.co/functions/v1/purge-verifications` | Supabase Vault | written by the workflow |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected into every function by Supabase; nothing to set.

`deploy-staging.yml` and `release.yml` deploy the function with `--no-verify-jwt`, set the function secret, write both Vault entries (create or update, so rerunning is safe), then call the function with a wrong secret and require its own `{"error":"unauthorized"}` (the gateway answering instead would mean the JWT check is still on). With `PURGE_SECRET` unset the configuration step skips with a notice and the deploy stays green: the function still deploys and answers 503 `not_configured`, the hourly job sends nothing, and queued photos wait in Storage. That is the safe direction (photos stay private) but it is also the state to avoid for long: the 30-day promise only holds once this is configured.

First-time setup: `gh secret set PURGE_SECRET --env staging`, run the Deploy staging workflow, check its summary says "Verification purge configured on staging". For production the same secret name in the `production` environment, then the next release configures it.

Rotating: change the GitHub secret and rerun the workflow; it updates the function secret and Vault together. In between, one hourly nudge may be answered 401, which is harmless.

## Is it working?

```sql
-- queue health: pending rows, the oldest, and anything stuck
select count(*) filter (where done_at is null)                          as pending,
       min(requested_at) filter (where done_at is null)                 as oldest_pending,
       count(*) filter (where done_at is null and attempts >= 24)       as stuck,
       count(*) filter (where done_at is not null and done_at > now() - interval '1 day') as done_last_day
from private.storage_deletions where bucket_id = 'host-verifications';

-- what the database sent to the function and what it answered (pg_net keeps responses for a few days)
select r.id, r.created, r.status_code, left(r.content, 120)
from net._http_response r order by r.id desc limit 10;
```

A healthy hour ends with `{"batches":N,"claimed":X,"removed":X,"failed":0}` as the response content, or no request at all when nothing is due. `pending` should be near zero a little over an hour after rows were queued. `oldest_pending` older than a day means the function is not running: check the secret and Vault below.

## Test-fire

Local stack (all on your machine; see "Run it locally"). On a hosted project use a throwaway object, never a real verification file:

```sql
-- 1. a test object (upload it with the Storage API or the dashboard), then make it look old
update storage.objects set created_at = now() - interval '31 days'
where bucket_id = 'host-verifications' and name like 'purge-test/%';
-- 2. run what pg_cron runs
select private.purge_verification_files();
-- 3. a second later: the object is gone and the row is done
select object_name, attempts, done_at from private.storage_deletions where object_name like 'purge-test/%';
```

## When it is not working

| Symptom | Likely cause | Fix |
|---|---|---|
| `pending` grows, `net._http_response` has no new rows | Vault `purge_url` or `purge_secret` missing (the job sends nothing without both) | `select name from vault.secrets where name like 'purge%';` then rerun the deploy workflow with `PURGE_SECRET` set |
| responses are 401 `unauthorized` | Vault `purge_secret` differs from the function's `PURGE_SECRET` | rerun the deploy workflow: it writes both from the same GitHub secret |
| responses are 503 `not_configured` | function has no `PURGE_SECRET` | same: rerun the deploy workflow (it sets the function secret) |
| responses are 401 with `{"code":401,"message":"..."}` or `Invalid JWT` | the function was deployed with the JWT check on | redeploy with `--no-verify-jwt` (the workflows do; `supabase/config.jsonc` has `verify_jwt = false` for local) |
| responses are 200 with `"failed":N` | Storage refused the removal (outage, or the bucket was renamed) | check Storage status; rows retry on their own for 24 claims |
| `stuck > 0` | a row used all 24 claims (about a day of hourly failures) | fix the cause, then reset: `update private.storage_deletions set attempts = 0, last_attempt_at = null where done_at is null and attempts >= 24;` |
| 200 and `"claimed":0` forever while `pending > 0` | rows are all inside the 50 minute retry window, or exhausted | wait an hour, or reset as above |

Kill switch: remove Vault `purge_secret` (as an admin: `delete from vault.secrets where name = 'purge_secret';`). The hourly job then sends nothing; queueing continues and nothing is deleted until the secret is back (rerun the deploy workflow). Photos stay in the private bucket meanwhile.

## Run it locally

`supabase start` serves the function (`supabase/config.jsonc` has `functions.purge-verifications.verify_jwt = false`). Give it a secret and point the database at it:

```bash
echo 'PURGE_SECRET=local-purge-secret-0123456789abcdef0123' >> supabase/functions/.env   # gitignored
supabase stop && supabase start                                                        # the runtime reads .env at start
```

```sql
select vault.create_secret('http://api.supabase.internal:8000/functions/v1/purge-verifications', 'purge_url');
select vault.create_secret('local-purge-secret-0123456789abcdef0123', 'purge_secret');
```

Then follow "Test-fire". Verified this way on the local stack: three aged objects uploaded, one job run queued three rows (attempts 1), pg_net posted, the function answered `{"batches":1,"claimed":3,"removed":3,"failed":0}`, all objects were gone and all rows done, and a second run sent nothing.

## Tests

- pgTAP: `supabase/tests/200_purge_function.test.sql` (privileges, claim ordering, attempts, retry window, exhaustion, bucket scope, completion) and the purge cases in `supabase/tests/190_jobs.test.sql` (nothing sent without Vault values, one POST with only `x-purge-secret`, not re-announced inside the retry window).
- Vitest: `apps/web/tests/purge/purge-verifications.test.ts` (handler: auth, fail closed, batching, stop on failure, logs without names; adapters). It imports the function code, like the notify tests.
- Workflows: `apps/web/tests/notify/workflow.test.ts` runs the real `run:` scripts of both configure steps and both reachability checks against stubs.
- The integration test `apps/web/tests/notify/pipeline.integration.test.ts` also asks the Edge runtime for both functions without a JWT, which proves `verify_jwt = false` in config.
