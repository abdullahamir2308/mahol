-- contract: city_requests_name_visible is dropped and added again in the same statement, looser; no data or app version depends on it
-- Phase 2.6: village names in city requests may have "/" between a number and a letter ("Chak No. 123/EB").
-- Every other "/" stays refused. Only loosens the check of 20261228120000 (expand); same rule as
-- isCityRequestName in packages/core.
set local lock_timeout = '3s';

alter table public.city_requests
  drop constraint city_requests_name_visible,
  add constraint city_requests_name_visible check (
    name !~ '[\u200B-\u200F\u202A-\u202E\u2060-\u2069]'
    -- A "/" without a digit right before it, or without a letter right after it. The second test for digits is
    -- needed because some locales count Urdu digits as letters.
    and name !~ '(?<![0-9۰-۹٠-٩])/|/(?![[:alpha:]])|/(?=[0-9۰-۹٠-٩])');
