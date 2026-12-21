-- Validate profiles_hide_from_men_women_only (added NOT VALID in 20261221100000; separate
-- migration so the ACCESS EXCLUSIVE lock taken to add it stays short). The previous migration
-- cleared every row that broke the rule.
alter table public.profiles validate constraint profiles_hide_from_men_women_only;
