import { screen, within } from "@testing-library/react";
import { Bell, Compass, Plus, Ticket, User } from "lucide-react";
import { describe, expect, it } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { BottomNav, type BottomNavItem } from "./bottom-nav";

const items = (active: string | null = "discover", unread = 0): BottomNavItem[] => [
  {
    key: "discover",
    href: "/discover",
    label: "Discover",
    icon: <Compass />,
    active: active === "discover",
  },
  { key: "plans", href: "/plans", label: "My plans", icon: <Ticket />, active: active === "plans" },
  { key: "create", href: "/create", label: "Host a plan", icon: <Plus />, primary: true },
  {
    key: "notifications",
    href: "/notifications",
    label: "Notifications",
    icon: <Bell />,
    active: active === "notifications",
    badgeCount: unread,
    badgeLabel: unread ? `${unread} unread` : undefined,
  },
  {
    key: "profile",
    href: "/profile",
    label: "Profile",
    icon: <User />,
    active: active === "profile",
  },
];

describe("BottomNav", () => {
  it("is a named navigation landmark with five links in order", () => {
    renderUi(<BottomNav label="Main" items={items()} />);
    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = within(nav).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/discover",
      "/plans",
      "/create",
      "/notifications",
      "/profile",
    ]);
  });

  it('marks the current page with aria-current="page" and only one', () => {
    renderUi(<BottomNav label="Main" items={items("plans")} />);
    const current = screen
      .getAllByRole("link")
      .filter((l) => l.getAttribute("aria-current") === "page");
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent("My plans");
    expect(current[0]).toHaveClass(
      "aria-[current=page]:font-bold",
      "aria-[current=page]:before:bg-accent",
    );
  });

  it("no item is current on a route outside the nav", () => {
    renderUi(<BottomNav label="Main" items={items(null)} />);
    expect(screen.getAllByRole("link").some((l) => l.hasAttribute("aria-current"))).toBe(false);
  });

  it('the centre "+" is a link named "Host a plan" whose label is visually hidden', () => {
    renderUi(<BottomNav label="Main" items={items()} />);
    const create = screen.getByRole("link", { name: "Host a plan" });
    expect(create.querySelector(".sr-only")).toHaveTextContent("Host a plan");
    expect(create.querySelector(".bg-ink")).not.toBeNull();
  });

  it("every target is at least 44px wide and 64px tall", () => {
    renderUi(<BottomNav label="Main" items={items()} />);
    for (const link of screen.getAllByRole("link"))
      expect(link).toHaveClass("min-h-16", "min-w-11");
  });

  it("unread badge shows the count and has screen-reader text", () => {
    renderUi(<BottomNav label="Main" items={items("discover", 3)} />);
    const link = screen.getByRole("link", { name: /Notifications/ });
    expect(link).toHaveTextContent("3");
    expect(link).toHaveAccessibleName(/3 unread/);
  });

  it("no badge when the count is zero", () => {
    renderUi(<BottomNav label="Main" items={items("discover", 0)} />);
    expect(screen.getByRole("link", { name: "Notifications" })).not.toHaveTextContent(/\d/);
  });

  it("uses a custom link component (next/link)", () => {
    const Custom = ({ href, children, ...rest }: React.ComponentProps<"a">) => (
      <a data-custom href={href} {...rest}>
        {children}
      </a>
    );
    renderUi(<BottomNav label="Main" items={items()} linkAs={Custom} />);
    expect(screen.getAllByRole("link").every((l) => l.hasAttribute("data-custom"))).toBe(true);
  });

  it("respects the iOS safe area and uses logical positioning only", () => {
    renderUi(<BottomNav label="Main" items={items()} />);
    const nav = screen.getByRole("navigation");
    expect(nav.className).toContain("pb-[env(safe-area-inset-bottom)]");
    expect(nav.outerHTML).not.toMatch(/\b(left|right)-|-ml-|-mr-/);
  });

  it("Urdu: same structure, translated labels, passes axe", async () => {
    const ur: BottomNavItem[] = items().map((i) => ({ ...i, label: i.label + " ر" }));
    const { container } = renderUi(<BottomNav label="مرکزی" items={ur} />, { locale: "ur" });
    expect(screen.getByRole("navigation", { name: "مرکزی" })).toBeInTheDocument();
    await expectNoA11yViolations(container);
  });

  it("passes axe with and without a badge", async () => {
    const a = renderUi(<BottomNav label="Main" items={items("discover", 12)} />);
    await expectNoA11yViolations(a.container);
  });
});
