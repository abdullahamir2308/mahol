import type { Story } from "@ladle/react";
import { Bell, Compass, Plus, Ticket, User } from "lucide-react";
import type { ReactNode } from "react";
import { Frame, Urdu } from "../stories/frames";
import { longEn, longUr } from "../stories/fixtures";
import { BottomNav, type BottomNavItem } from "./bottom-nav";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { LoadingDots } from "./loading-dots";

export default { title: "Components/BottomNav" };

type Labels = {
  discover: string;
  plans: string;
  create: string;
  notifications: string;
  profile: string;
};

const make = (labels: Labels, active: string | null, unread?: number): BottomNavItem[] => [
  {
    key: "discover",
    href: "/discover",
    label: labels.discover,
    icon: <Compass className="size-6" />,
    active: active === "discover",
  },
  {
    key: "plans",
    href: "/plans",
    label: labels.plans,
    icon: <Ticket className="size-6" />,
    active: active === "plans",
  },
  {
    key: "create",
    href: "/create",
    label: labels.create,
    icon: <Plus className="size-6" />,
    primary: true,
  },
  {
    key: "notifications",
    href: "/notifications",
    label: labels.notifications,
    icon: <Bell className="size-6" />,
    active: active === "notifications",
    badgeCount: unread,
    badgeLabel: unread ? `${unread} unread` : undefined,
  },
  {
    key: "profile",
    href: "/profile",
    label: labels.profile,
    icon: <User className="size-6" />,
    active: active === "profile",
  },
];

const en: Labels = {
  discover: "Discover",
  plans: "My plans",
  create: "Host a plan",
  notifications: "Notifications",
  profile: "Profile",
};
const ur: Labels = {
  discover: "دریافت",
  plans: "میرے پلان",
  create: "پلان بنائیں",
  notifications: "اطلاعات",
  profile: "پروفائل",
};

/** The nav is `position: fixed`; a transformed wrapper makes it fixed to this box instead of the viewport. */
function Phone({ children }: { children: ReactNode }) {
  return (
    <div className="relative h-72 transform-gpu overflow-hidden rounded-card border border-line bg-canvas">
      {children}
    </div>
  );
}

export const Default: Story = () => (
  <Frame>
    <Phone>
      <BottomNav label="Main" items={make(en, "discover")} />
    </Phone>
    <Phone>
      <BottomNav label="Main (with unread badge)" items={make(en, "notifications", 3)} />
    </Phone>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Phone>
      <div className="flex h-56 items-center justify-center">
        <LoadingDots size={40} />
      </div>
      <BottomNav label="Main" items={make(en, "discover")} />
    </Phone>
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Phone>
      <EmptyState
        title="Nothing new"
        description="Requests and reminders show up here."
        className="py-6"
      />
      <BottomNav label="Main" items={make(en, null)} />
    </Phone>
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Phone>
      <ErrorState onRetry={() => undefined} className="py-4" />
      <BottomNav label="Main" items={make(en, "plans")} />
    </Phone>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Phone>
      <BottomNav label="مرکزی" items={make(ur, "discover")} />
    </Phone>
    <Phone>
      <BottomNav label="مرکزی (نئی اطلاعات کے ساتھ)" items={make(ur, "notifications", 12)} />
    </Phone>
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Phone>
      <BottomNav
        label="Main"
        items={make(
          {
            discover: longEn,
            plans: "My upcoming plans and requests",
            create: longEn,
            notifications: "Notifications",
            profile: longEn,
          },
          "plans",
          120,
        )}
      />
    </Phone>
    <Phone>
      <Urdu>
        <BottomNav
          label="مرکزی"
          items={make(
            {
              discover: longUr,
              plans: longUr,
              create: "پلان",
              notifications: longUr,
              profile: longUr,
            },
            "discover",
          )}
        />
      </Urdu>
    </Phone>
  </Frame>
);
