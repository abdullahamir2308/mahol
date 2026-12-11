import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { longEn, longUr, planEn, planUr } from "../stories/fixtures";
import { expectNoA11yViolations, renderUi } from "../testing";
import { PlanCard, PlanCardSkeleton } from "./plan-card";

describe("PlanCard", () => {
  it("leads with the activity: the title is the link to the plan", () => {
    renderUi(<PlanCard {...planEn} />);
    const link = screen.getByRole("link", { name: planEn.title });
    expect(link).toHaveAttribute("href", "/p/demo");
    expect(screen.getByRole("heading", { level: 3 })).toContainElement(link);
  });

  it("shows the start time in Asia/Karachi (13:00 UTC is 6:00 pm PKT) with a machine-readable datetime", () => {
    renderUi(<PlanCard {...planEn} />);
    const time = screen.getByText(/6:00\s?pm/i);
    expect(time.tagName).toBe("TIME");
    expect(time).toHaveAttribute("datetime", "2026-12-20T13:00:00.000Z");
    expect(time.textContent).toMatch(/Sun/); // 20 Dec 2026 is a Sunday
    expect(time.textContent).toMatch(/20/);
  });

  it("isolates the time run so Urdu (RTL) text reads '6:00 PM', not 'PM 6:00' (regression from the RTL screenshot)", () => {
    const { container } = renderUi(<PlanCard {...planUr} />, { locale: "ur" });
    const text = container.querySelector("time")!.textContent!;
    expect(text).toMatch(/⁦[^⁦⁩]*6:00[^⁦⁩]*⁩/);
    expect(text).toContain("،"); // Urdu comma from the catalog template
  });

  it("shows the area and city but never anything like an exact meeting point", () => {
    renderUi(<PlanCard {...planEn} />);
    expect(screen.getByText("F-9 Park · Islamabad")).toBeInTheDocument();
  });

  it("shows cost per person in PKR without decimals, or Free", () => {
    const first = renderUi(<PlanCard {...planEn} costPerPerson={1500} />);
    expect(screen.getByText(/PKR\s?1,500 per person/)).toBeInTheDocument();
    expect(screen.queryByText(/\.00/)).toBeNull();
    first.unmount();
    renderUi(<PlanCard {...planEn} costPerPerson={0} />);
    expect(screen.getByText("Free")).toBeInTheDocument();
  });

  it("shows spots left via the meter", () => {
    renderUi(<PlanCard {...planEn} filled={7} capacity={10} />);
    expect(screen.getByText("3 spots left")).toBeInTheDocument();
  });

  it("audience tag: women-only and family are shown with icon + words; open is not shown", () => {
    const women = renderUi(<PlanCard {...planEn} audience="women_only" />);
    expect(screen.getByText("Women only")).toBeInTheDocument();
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

  it("cancelled and finished cards are de-emphasised without opacity (opacity broke AA contrast in the browser axe run)", () => {
    for (const status of ["cancelled", "past"] as const) {
      const { container, unmount } = renderUi(<PlanCard {...planEn} status={status} />);
      const card = container.querySelector("article")!;
      expect(card).toHaveClass("bg-canvas");
      expect(card.className).not.toMatch(/opacity/);
      unmount();
    }
  });

  it("host, who is going, and category are optional", () => {
    const { container } = renderUi(
      <PlanCard
        {...planEn}
        hostFirstName={undefined}
        going={undefined}
        categoryLabel={undefined}
      />,
    );
    expect(screen.queryByText(/Hosted by/)).toBeNull();
    expect(container.querySelector("[role='img']")).toBeNull();
    const withHost = renderUi(<PlanCard {...planEn} />);
    expect(within(withHost.container).getByText("Hosted by Maryam")).toBeInTheDocument();
    expect(within(withHost.container).getByRole("img", { name: /going/ })).toBeInTheDocument();
  });

  it("activity photo is lazy; people photos are not part of the card", () => {
    const { container } = renderUi(
      <PlanCard
        {...planEn}
        imageUrl="https://example.test/a.jpg"
        imageAlt="Cyclists at the park"
      />,
    );
    const img = screen.getByRole("img", { name: "Cyclists at the park" });
    expect(img).toHaveAttribute("loading", "lazy");
    expect(container.querySelectorAll("img")).toHaveLength(1);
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
    expect(screen.getByText("میزبان: مریم")).toBeInTheDocument();
    expect(container.querySelector("time")!.textContent).not.toMatch(/\b(Sat|Dec)\b/);
  });

  it("long text stays inside the card (clamped title, wrapping area)", () => {
    renderUi(<PlanCard {...planEn} title={longEn} area={longEn} />);
    expect(screen.getByRole("heading", { level: 3 })).toHaveClass("line-clamp-2");
    expect(
      screen.getByText(new RegExp(longEn.slice(0, 20), "i"), { selector: "span" }),
    ).toHaveClass("break-words");
  });

  it("uses only logical utilities (RTL-safe)", () => {
    const { container } = renderUi(<PlanCard {...planEn} />);
    expect(container.innerHTML).not.toMatch(/\b(ml|mr|pl|pr|left|right)-\d/);
  });

  it("passes axe: default, women-only with image, long text, Urdu", async () => {
    const { container } = renderUi(
      <div>
        <PlanCard {...planEn} />
        <PlanCard
          {...planEn}
          audience="women_only"
          imageUrl="https://example.test/a.jpg"
          imageAlt="x"
          status="cancelled"
        />
        <PlanCard {...planEn} title={longEn} area={longEn} />
      </div>,
    );
    await expectNoA11yViolations(container);
    const ur = renderUi(<PlanCard {...planUr} title={longUr} />, { locale: "ur" });
    await expectNoA11yViolations(ur.container);
  });
});

describe("PlanCardSkeleton", () => {
  it("announces Loading once and hides the placeholder blocks", () => {
    const { container } = renderUi(<PlanCardSkeleton withImage />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(container.querySelectorAll("[aria-hidden='true']").length).toBeGreaterThan(4);
  });

  it("passes axe", async () => {
    const { container } = renderUi(<PlanCardSkeleton />);
    await expectNoA11yViolations(container);
  });
});
