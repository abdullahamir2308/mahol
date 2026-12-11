-- Runs last: removes the `tests` helper schema created by 000_helpers, so its SECURITY DEFINER
-- helpers (and their anon/authenticated EXECUTE grants) exist only while `supabase test db` runs.
begin;
select plan(1);
drop schema if exists tests cascade;
select hasnt_schema('tests', 'tests helper schema removed after the run');
select * from finish();
commit;
