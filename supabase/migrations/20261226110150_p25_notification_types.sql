-- Phase 2.5, G1 part B: the four moderation notice types (20261226110100) in the notifications.type check.
-- contract: widens the notifications.type check (drops and re-adds it with four more allowed values); every existing row still passes and nothing is removed.
--
-- In a file of its own on purpose. Swapping the check takes an ACCESS EXCLUSIVE lock on notifications,
-- which stops everyone's reads and writes there. It must not be held while waiting for a lock on another
-- busy table (messages), so nothing else belongs in this file. NOT VALID keeps the lock short; the check
-- is validated in 20261226110300. Nothing sends the new types before this: notices are off by default.
set local lock_timeout = '3s';

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
  'request_received', 'request_approved', 'request_declined', 'waitlist_promoted',
  'plan_cancelled', 'plan_updated', 'chat_message', 'reminder_24h', 'reminder_2h',
  'confirm_request', 'rate_plan', 'crew_invite', 'new_follower', 'verification_decided',
  'report_actioned', 'plan_created_on_behalf',
  'moderation_warning', 'moderation_message_hidden', 'moderation_plan_hidden', 'plan_removed')) not valid;
