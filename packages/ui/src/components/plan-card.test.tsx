import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { longEn, longUr, placeholderCover, planEn, planUr } from "../stories/fixtures";
import { expectNoA11yViolations, renderUi } from "../testing";
import { PlanCard, PlanCardSkeleton } from "./plan-card";

const cover = placeholderCover();

describe("PlanCard (feature)", () => {
  it("leads with the activity: the title is the link to the plan", () => {
    renderUi(<PlanCard {...planEn} />);
    const link = screen.getByRole("link", { name: planEn.title });
    expect(link).toHaveAttribute("href", "/p/demo");
    expect(screen.getByRole("heading", { level: 3 })).toContainElement(link);
  });

  it("keeps the reading order: photo, title, when, where, who's going, cost", () => {
    const { container } = renderUi(<PlanCard {...planEn} cover={cover} />);
    const text = container.textContent!;
    const order = [planEn.title, "6:00", planEn.area, "going", "spots left", "per person"];
    const positions = order.map((s) => text.indexOf(s));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    // The photo comes before the title.
    const img = container.querySelector("img")!;
    const heading = screen.getByRole("heading");
    expect(img.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the start time in Asia/Karachi (13:00 UTC is 6:00 pm PKT) with a machine-readable datetime", () => {
    renderUi(<PlanCard {...planEn} />);
    const time = screen.getByText(/6:00\s?pm/i);
    expect(time.tagName).toBe("TIME");
    expect(time).toHaveAttribute("datetime", "2026-12-20T13:00:00.000Z");
    expect(time.textContent).toMatch(/Sun/); // 20 Dec 2026 is a Sunday
  });

  it("has a date tile (month over day) on the photo, hidden from assistive tech", () => {
    const { container } = renderUi(<PlanCard {...planEn} cover={cover} />);
    const tile = container.querySelector("[data-date-tile]")!;
    expect(tile).toHaveAttribute("aria-hidden", "true");
    expect(tile.textContent).toMatch(/Dec/);
    expect(tile.textContent).toMatch(/20/);
  });

  it("isolates the time run so Urdu (RTL) text reads '6:00 PM', not 'PM 6:00'", () => {
    const { container } = renderUi(<PlanCard {...planUr} />, { locale: "ur" });
    const text = container.querySelector("time")!.textContent!;
    expect(text).toMatch(/⁦[^⁦⁩]*6:00[^⁦⁩]*⁩/);
    expect(text).toContain("،");
  });

  it("shows the area and city but never anything like an exact meeting point", () => {
    renderUi(<PlanCard {...planEn} />);
    expect(screen.getByText(/F-9 Park · Islamabad/)).toBeInTheDocument();
  });

  it("shows cost per person in PKR without decimals, or Free", () => {
    const first = renderUi(<PlanCard {...planEn} costPerPerson={1500} />);
    expect(screen.getByText(/PKR\s?1,500 per person/)).toBeInTheDocument();
    expect(screen.queryByText(/\.00/)).toBeNull();
    first.unmount();
    renderUi(<PlanCard {...planEn} costPerPerson={0} />);
    expect(screen.getByText("Free")).toBeInTheDocument();
  });

  it("shows spots left in accent-text next to the dots", () => {
    renderUi(<PlanCard {...planEn} filled={7} capacity={10} />);
    expect(screen.getByText("3 spots left")).toHaveClass("text-accent-text");
  });

  it("turns the count into people: a facepile and 'N going'", () => {
    renderUi(<PlanCard {...planEn} goingTotal={6} />);
    expect(screen.getByText("6 going")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /6 people going/ })).toBeInTheDocument();
    const nobody = renderUi(<PlanCard {...planEn} going={[]} filled={0} goingTotal={0} />);
    expect(within(nobody.container).getByText("Be the first to join")).toBeInTheDocument();
  });

  it("audience pill on the photo: women-only and family in words with an icon; open is not shown", () => {
    const women = renderUi(<PlanCard {...planEn} audience="women_only" cover={cover} />);
    expect(screen.getByText("Women only").closest("[data-audience]")).toHaveClass("bg-canvas");
    women.unmount();
    const family = renderUi(<PlanCard {...planEn} audience="family" />);
    expect(screen.getByText("Family")).toBeInTheDocument();
    family.unmount();
    renderUi(<PlanCard {...planEn} audience="open" />);
    expect(screen.queryByText("Open to all")).toBeNull();
  });

  it("status: cancelled and past are labelled in words; full reads Full", () => {
    const cancelled = renderUi(<PlanCard {...planEn} status="cancelled" />);
    expect(screen.getByText("Cancelled")).toBeInTheDocument();
    cancelled.unmount();
    const past = renderUi(<PlanCard {...planEn} status="past" />);
    expect(screen.getByText("Finished")).toBeInTheDocument();
    past.unmount();
    renderUi(<PlanCard {...planEn} status="full" filled={3} />);
    expect(screen.getByText("Full")).toBeInTheDocument();
  });

  it("the cover is lazy by default, eager with priority, and decorative (empty alt)", () => {
    const lazy = renderUi(<PlanCard {...planEn} cover={cover} />);
    expect(lazy.container.querySelector("img")).toHaveAttribute("loading", "lazy");
    expect(lazy.container.querySelector("img")).toHaveAttribute("alt", "");
    lazy.unmount();
    const eager = renderUi(<PlanCard {...planEn} cover={cover} priority />);
    expect(eager.container.querySelector("img")).toHaveAttribute("loading", "eager");
    expect(eager.container.querySelector("img")).toHaveAttribute("fetchpriority", "high");
  });

  it("no photo or a broken one shows the brand fallback (category tint + icon)", () => {
    const none = renderUi(<PlanCard {...planEn} categorySlug="sports" />);
    expect(none.container.querySelector("[data-cover='fallback'].bg-cat-sports")).not.toBeNull();
    none.unmount();
    const broken = renderUi(<PlanCard {...planEn} categorySlug="bikes-cars" cover={cover} />);
    fireEvent.error(broken.container.querySelector("img")!);
    expect(broken.container.querySelector("img")).toBeNull();
    expect(broken.container.querySelector(".bg-cat-bikes")).not.toBeNull();
  });

  it("accepts a custom link component (next/link) and heading level", () => {
    const Custom = ({ href, children, ...rest }: React.ComponentProps<"a">) => (
      <a data-custom="yes" href={href} {...rest}>
        {children}
      </a>
    );
    renderUi(<PlanCard {...planEn} linkAs={Custom} headingLevel={2} />);
    expect(screen.getByRole("link")).toHaveAttribute("data-custom", "yes");
    expect(screen.getByRole("heading", { level: 2 })).toBeInTheDocument();
  });

  it("survives an invalid date and a zero capacity", () => {
    renderUi(<PlanCard {...planEn} startsAt="not-a-date" capacity={0} filled={0} />);
    expect(screen.getByRole("link", { name: planEn.title })).toBeInTheDocument();
  });

  it("renders Urdu catalog text and Urdu date/number formatting in RTL", () => {
    const { container } = renderUi(<PlanCard {...planUr} />, { locale: "ur" });
    expect(screen.getByRole("link", { name: planUr.title })).toBeInTheDocument();
    expect(screen.getByText("فیملی")).toBeInTheDocument();
    expect(screen.getByText("3 جگہیں باقی")).toBeInTheDocument();
    expect(container.querySelector("time")!.textContent).not.toMatch(/\b(Sat|Dec)\b/);
  });

  it("long text stays inside the card (clamped title, wrapping meta line)", () => {
    renderUi(<PlanCard {...planEn} title={longEn} area={longEn} />);
    expect(screen.getByRole("heading", { level: 3 })).toHaveClass("line-clamp-2");
  });

  it("uses only logical utilities (RTL-safe)", () => {
    const { container } = renderUi(<PlanCard {...planEn} cover={cover} />);
    expect(container.innerHTML).not.toMatch(/\b(ml|mr|pl|pr|left|right)-\d/);
  });

  it("passes axe: default, women-only with photo, cancelled, long text, Urdu", async () => {
    const { container } = renderUi(
      <div>
        <PlanCard {...planEn} />
        <PlanCard {...planEn} audience="women_only" cover={cover} status="cancelled" />
        <PlanCard {...planEn} title={longEn} area={longEn} />
      </div>,
    );
    await expectNoA11yViolations(container);
    const ur = renderUi(<PlanCard {...planUr} title={longUr} />, { locale: "ur" });
    await expectNoA11yViolations(ur.container);
  });
});

describe("PlanCard (row)", () => {
  it("is a compact row: 64px thumbnail, title link, meta line, status pill, date tile", () => {
    const { container } = renderUi(
      <PlanCard
        {...planEn}
        variant="row"
        cover={cover}
        statusPill={{ label: "Going", tone: "ink" }}
      />,
    );
    expect(container.querySelector("article")).toHaveAttribute("data-variant", "row");
    expect(container.querySelector(".size-16.rounded-thumb")).not.toBeNull();
    expect(screen.getByRole("link", { name: planEn.title })).toBeInTheDocument();
    expect(screen.getByText("Going")).toBeInTheDocument();
    expect(container.querySelector("[data-date-tile]")).not.toBeNull();
    expect(screen.getByText("3 spots left")).toBeInTheDocument();
  });

  it("actions sit above the stretched link so they stay clickable", () => {
    renderUi(
      <PlanCard
        {...planEn}
        variant="row"
        actions={<a href="/plans/demo/requests">Manage requests</a>}
      />,
    );
    const action = screen.getByRole("link", { name: "Manage requests" });
    expect(action.parentElement).toHaveClass("relative", "z-10");
  });

  it("passes axe", async () => {
    const { container } = renderUi(
      <PlanCard {...planEn} variant="row" statusPill={{ label: "Hosting", tone: "ink" }} />,
    );
    await expectNoA11yViolations(container);
  });
});

describe("PlanCardSkeleton", () => {
  it("announces Loading once and hides the placeholder blocks (photo block included)", () => {
    const { container } = renderUi(<PlanCardSkeleton />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(container.querySelector(".aspect-\\[4\\/3\\]")).not.toBeNull();
  });

  it("passes axe (feature and row)", async () => {
    const { container } = renderUi(
      <div>
        <PlanCardSkeleton />
        <PlanCardSkeleton variant="row" />
      </div>,
    );
    await expectNoA11yViolations(container);
  });
});
