import { render } from "@testing-library/react";
import type { ComponentType } from "react";
import { describe, expect, it } from "vitest";
import { expectNoA11yViolations } from "./testing/axe";

type StoryModule = Record<string, unknown>;

/** Stories every component must ship (design.md 2.3 and the W1.3 brief). */
const REQUIRED = ["Default", "Loading", "Empty", "Error", "Rtl", "LongText"] as const;

const componentStories = import.meta.glob<StoryModule>("./components/*.stories.tsx", {
  eager: true,
});
const otherStories = import.meta.glob<StoryModule>("./stories/*.stories.tsx", { eager: true });

/** The 20 P1 components of design.md 2.3 (+ IconButton, ChipGroup) and the story file that covers each. */
const COVERAGE: Record<string, string> = {
  Button: "button",
  IconButton: "button",
  Input: "input",
  PhoneInput: "phone-input",
  OtpInput: "otp-input",
  Select: "select",
  Chip: "chip",
  ChipGroup: "chip",
  Badge: "badge",
  PlanCard: "plan-card",
  SpotsMeter: "spots-meter",
  AvatarStack: "avatar-stack",
  Sheet: "sheet",
  Dialog: "dialog",
  Tabs: "tabs",
  BottomNav: "bottom-nav",
  EmptyState: "empty-state",
  Skeleton: "skeleton",
  Toast: "toast",
  DateTimePicker: "date-time-picker",
  CostSplit: "cost-split",
  // Visual direction v2 (design.md 2.7.5)
  CoverImage: "cover-image",
  CategoryFallbackCover: "cover-image",
  DateTile: "facts",
  FactRow: "facts",
  StatTiles: "facts",
  Facepile: "facepile",
  StickyActionBar: "action-card",
  ActionCard: "action-card",
  LockedCard: "locked-card",
  CategoryRail: "category-rail",
  CoverPicker: "cover-picker",
  ProgressDots: "progress-dots",
};

const isStory = (key: string, mod: StoryModule) =>
  key !== "default" && typeof mod[key] === "function";

describe("story coverage", () => {
  it.each(Object.entries(COVERAGE))("%s has a story file (%s.stories.tsx)", (_component, file) => {
    expect(Object.keys(componentStories)).toContain(`./components/${file}.stories.tsx`);
  });

  it.each(Object.entries(componentStories))(
    "%s exports Default, Loading, Empty, Error, Rtl and LongText",
    (path, mod) => {
      for (const name of REQUIRED)
        expect(typeof mod[name], `${path} is missing the ${name} story`).toBe("function");
    },
  );
});

describe.each([...Object.entries(componentStories), ...Object.entries(otherStories)])(
  "stories in %s",
  (_path, mod) => {
    for (const key of Object.keys(mod).filter((k) => isStory(k, mod))) {
      it(`${key} renders with no serious or critical axe violations`, async () => {
        const Story = mod[key] as ComponentType;
        const { container } = render(<Story />);
        expect(container.firstElementChild).not.toBeNull();
        await expectNoA11yViolations(document.body);
      });
    }
  },
);
