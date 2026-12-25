import {
  AlarmClock,
  BadgeCheck,
  Bell,
  CalendarClock,
  CalendarPlus,
  CalendarX,
  CircleCheck,
  CircleHelp,
  Clock,
  Info,
  MessageCircle,
  MessageSquareX,
  ShieldAlert,
  ShieldCheck,
  Star,
  Ticket,
  UserPlus,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  request_received: UserPlus,
  request_approved: CircleCheck,
  request_declined: Info,
  waitlist_promoted: Ticket,
  plan_cancelled: CalendarX,
  plan_updated: CalendarClock,
  chat_message: MessageCircle,
  reminder_24h: Clock,
  reminder_2h: AlarmClock,
  confirm_request: CircleHelp,
  rate_plan: Star,
  crew_invite: UsersRound,
  new_follower: UserPlus,
  verification_decided: BadgeCheck,
  report_actioned: ShieldCheck,
  plan_created_on_behalf: CalendarPlus,
  moderation_warning: ShieldAlert,
  moderation_message_hidden: MessageSquareX,
  moderation_plan_hidden: CalendarX,
  plan_removed: CalendarX,
};

/** The line icon of a notification type, in ink on a sand circle. Never colour alone: the words say the rest. */
export function NotificationIcon({ type }: { type: string }) {
  const Icon = ICONS[type] ?? Bell;
  return (
    <span
      aria-hidden="true"
      className="flex size-11 shrink-0 items-center justify-center rounded-pill bg-sand text-ink"
    >
      <Icon className="size-5" />
    </span>
  );
}
