-- Queue access for the purge-verifications Edge Function (20261219110000): claim_storage_deletions
-- and complete_storage_deletions. Only service_role may call them; claiming counts the attempt and
-- never hands the same row to two callers or back within 50 minutes; completing is idempotent.
begin;
select plan(28);

delete from private.storage_deletions;

-- ======================================== privileges ===========================================
select ok(not has_function_privilege('anon', 'public.claim_storage_deletions(text, integer)', 'execute'),
  'claim: anon cannot execute');
select ok(not has_function_privilege('authenticated', 'public.claim_storage_deletions(text, integer)', 'execute'),
  'claim: authenticated cannot execute');
select ok(has_function_privilege('service_role', 'public.claim_storage_deletions(text, integer)', 'execute'),
  'claim: service_role can execute');
select ok(not has_function_privilege('anon', 'public.complete_storage_deletions(bigint[])', 'execute'),
  'complete: anon cannot execute');
select ok(not has_function_privilege('authenticated', 'public.complete_storage_deletions(bigint[])', 'execute'),
  'complete: authenticated cannot execute');
select ok(has_function_privilege('service_role', 'public.complete_storage_deletions(bigint[])', 'execute'),
  'complete: service_role can execute');

-- ======================================== claiming =============================================
insert into private.storage_deletions (bucket_id, object_name, attempts, last_attempt_at, done_at) values
  ('host-verifications', 'u1/a-front.jpg', 0, null, null),                           -- 1 due
  ('host-verifications', 'u1/a-back.jpg', 0, null, null),                            -- 2 due
  ('host-verifications', 'u1/a-selfie.jpg', 0, null, null),                          -- 3 due
  ('host-verifications', 'u2/b-front.jpg', 3, now() - interval '51 minutes', null),  -- 4 due again: retry window passed
  ('host-verifications', 'u2/b-back.jpg', 3, now() - interval '49 minutes', null),   -- not due: claimed 49 minutes ago
  ('host-verifications', 'u2/b-selfie.jpg', 24, now() - interval '3 days', null),    -- not due: 24 attempts used
  ('host-verifications', 'u3/c-front.jpg', 1, now() - interval '2 hours', now() - interval '1 hour'), -- done
  ('other-bucket', 'x/y.jpg', 0, null, null);                                        -- another bucket

set local role authenticated;
select throws_ok($$select * from public.claim_storage_deletions('host-verifications', 10)$$, '42501',
  null, 'claim: a signed-in user is refused');
select throws_ok($$select public.complete_storage_deletions(array[1]::bigint[])$$, '42501',
  null, 'complete: a signed-in user is refused');
reset role;

set local role service_role;
create temp table first_claim on commit drop as
  select * from public.claim_storage_deletions('host-verifications', 3);
reset role;
grant select on first_claim to public;

select is((select count(*)::int from first_claim), 3, 'claim: returns at most p_limit rows');
select is((select array_agg(object_name order by id) from first_claim),
  array['u1/a-front.jpg', 'u1/a-back.jpg', 'u1/a-selfie.jpg'], 'claim: oldest queue rows first');
select is((select array_agg(attempts order by id) from private.storage_deletions
           where object_name in (select object_name from first_claim)),
  array[1, 1, 1], 'claim: the attempt is counted when the row is handed out');
select ok((select bool_and(last_attempt_at > now() - interval '1 minute') from private.storage_deletions
           where object_name in (select object_name from first_claim)),
  'claim: last_attempt_at is set');

set local role service_role;
create temp table second_claim on commit drop as
  select * from public.claim_storage_deletions('host-verifications', 100);
reset role;
select is((select array_agg(object_name) from second_claim), array['u2/b-front.jpg'],
  'claim: the next call gets only what is left and due (a retry whose window passed), not the rows just claimed');
select is((select attempts from private.storage_deletions where object_name = 'u2/b-front.jpg'), 4,
  'claim: a retry counts as one more attempt');
select is((select count(*)::int from public.claim_storage_deletions('host-verifications', 100)), 0,
  'claim: nothing is left to hand out');
select is((select attempts from private.storage_deletions where object_name = 'u2/b-back.jpg'), 3,
  'claim: a row claimed 49 minutes ago is left alone');
select is((select attempts from private.storage_deletions where object_name = 'u2/b-selfie.jpg'), 24,
  'claim: a row with 24 attempts is given up on');
select is((select attempts from private.storage_deletions where object_name = 'u3/c-front.jpg'), 1,
  'claim: a done row is left alone');
select is((select array_agg(object_name) from public.claim_storage_deletions('other-bucket', 10)), array['x/y.jpg'],
  'claim: only the requested bucket');
select is((select count(*)::int from public.claim_storage_deletions('missing-bucket', 10)), 0,
  'claim: an unknown bucket has nothing');
select is((select count(*)::int from public.claim_storage_deletions(null, 10)), 0,
  'claim: a null bucket has nothing');

-- The limit is clamped to 1..500 and defaults to 100.
update private.storage_deletions set last_attempt_at = now() - interval '2 hours' where bucket_id = 'host-verifications' and done_at is null and attempts < 24;
select is((select count(*)::int from public.claim_storage_deletions('host-verifications', 0)), 1,
  'claim: a limit below 1 still hands out one row');
update private.storage_deletions set last_attempt_at = now() - interval '2 hours' where bucket_id = 'host-verifications' and done_at is null and attempts < 24;
select is((select count(*)::int from public.claim_storage_deletions('host-verifications', null)), 5,
  'claim: no limit means the default of 100 (all five unfinished rows with attempts left)');

-- ======================================== completing ===========================================
select is(public.complete_storage_deletions((select array_agg(id) from first_claim)), 3,
  'complete: marks the rows done and says how many');
select ok((select bool_and(done_at is not null) from private.storage_deletions
           where id in (select id from first_claim)), 'complete: done_at is set');
select is(public.complete_storage_deletions((select array_agg(id) from first_claim)), 0,
  'complete: doing it again changes nothing');
select is(public.complete_storage_deletions(array[-1, -2]::bigint[]), 0, 'complete: unknown ids are ignored');
select is(public.complete_storage_deletions(null), 0, 'complete: null is no ids');

select * from finish();
rollback;
