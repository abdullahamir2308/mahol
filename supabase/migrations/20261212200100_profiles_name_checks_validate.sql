-- Validate the profile name checks added NOT VALID in 20261212200000_security_review_fixes
-- (separate migration, so the ACCESS EXCLUSIVE lock taken to add them stays short and the scan
-- here only needs SHARE UPDATE EXCLUSIVE). Rows that broke the rules were scrubbed there.
alter table public.profiles validate constraint profiles_first_name_format;
alter table public.profiles validate constraint profiles_last_initial_format;
