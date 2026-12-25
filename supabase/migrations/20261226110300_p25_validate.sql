-- Phase 2.5, G1 part B: validates the widened notifications.type check (20261226110100) in its own
-- transaction, so the scan runs under a lock that doesn't stop reads or writes (docs/ops.md §10.3).
alter table public.notifications validate constraint notifications_type_check;
