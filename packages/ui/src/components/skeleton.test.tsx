import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Mark } from "../brand/mark";
import { MARK_POSITIONS, markPoint } from "../brand/geometry";
import { expectNoA11yViolations, renderUi } from "../testing";
import { LoadingDots } from "./loading-dots";
import { Skeleton, SkeletonGroup, SkeletonText } from "./skeleton";

describe("Skeleton", () => {
  it("is decorative sand block", () => {
    const { container } = renderUi(<Skeleton className="h-4" />);
    const el = container.querySelector("div[aria-hidden='true']")!;
    expect(el).toHaveClass("bg-sand", "animate-mahol-pulse");
  });

  it("SkeletonText renders the requested number of lines, last one shorter", () => {
    const { container } = renderUi(<SkeletonText lines={4} />);
    const lines = container.querySelectorAll("[aria-hidden='true'] > div");
    expect(lines).toHaveLength(4);
    expect((lines[3] as HTMLElement).style.inlineSize).toBe("60%");
    expect((lines[0] as HTMLElement).style.inlineSize).toBe("100%");
  });

  it("SkeletonGroup announces Loading once and is aria-busy", () => {
    renderUi(
      <SkeletonGroup>
        <Skeleton />
        <Skeleton />
      </SkeletonGroup>,
    );
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-busy", "true");
    expect(status).toHaveTextContent("Loading");
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("SkeletonGroup label is localised and overridable", () => {
    const first = renderUi(<SkeletonGroup>x</SkeletonGroup>, { locale: "ur" });
    expect(screen.getByRole("status")).toHaveTextContent("لوڈ ہو رہا ہے");
    first.unmount();
    renderUi(<SkeletonGroup label="Loading plans">x</SkeletonGroup>);
    expect(screen.getByRole("status")).toHaveTextContent("Loading plans");
  });

  it("passes axe", async () => {
    const { container } = renderUi(
      <SkeletonGroup>
        <SkeletonText />
      </SkeletonGroup>,
    );
    await expectNoA11yViolations(container);
  });
});

describe("LoadingDots", () => {
  it("is a status region with six dots (five solid, one open accent ring) and a Loading label", () => {
    const { container } = renderUi(<LoadingDots />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    const circles = container.querySelectorAll("circle");
    expect(circles).toHaveLength(6);
    expect(container.querySelectorAll("circle[fill='currentColor']")).toHaveLength(5);
    expect(container.querySelectorAll("circle[stroke='var(--color-accent)']")).toHaveLength(1);
  });

  it("dots fade in sequence (increasing animation delays)", () => {
    const { container } = renderUi(<LoadingDots />);
    const delays = [...container.querySelectorAll("circle")].map((c) =>
      parseFloat((c as SVGElement).style.animationDelay),
    );
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
    expect(new Set(delays).size).toBe(6);
  });

  it("decorative mode has no status role (for use inside buttons)", () => {
    renderUi(<LoadingDots decorative />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("label can be overridden", () => {
    renderUi(<LoadingDots label="Sending" />);
    expect(screen.getByRole("status")).toHaveTextContent("Sending");
  });

  it("passes axe", async () => {
    const { container } = renderUi(<LoadingDots />);
    await expectNoA11yViolations(container);
  });
});

describe("Mark", () => {
  it("has six positions on a regular hexagon around the centre", () => {
    expect(MARK_POSITIONS).toHaveLength(6);
    const centre = 130;
    for (const { angle } of MARK_POSITIONS) {
      const { x, y } = markPoint(angle);
      expect(Math.hypot(x - centre, y - centre)).toBeCloseTo(99, 5);
    }
    // The ring is at the top-right (upper right of the top dot), as in the brand icon.
    const ring = MARK_POSITIONS.find((p) => p.ring)!;
    const { x, y } = markPoint(ring.angle);
    expect(x).toBeGreaterThan(centre);
    expect(y).toBeLessThan(centre);
  });

  it("only the ring is orange; dots follow currentColor", () => {
    const { container } = renderUi(<Mark />);
    expect(container.querySelectorAll("circle[stroke='var(--color-accent)']")).toHaveLength(1);
    expect(container.querySelectorAll("circle[fill='currentColor']")).toHaveLength(5);
  });

  it("is decorative by default and an image when labelled", () => {
    const first = renderUi(<Mark />);
    expect(first.container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    first.unmount();
    renderUi(<Mark label="Mahol" />);
    expect(screen.getByRole("img", { name: "Mahol" })).toBeInTheDocument();
  });

  it("passes axe", async () => {
    const { container } = renderUi(<Mark label="Mahol logo" />);
    await expectNoA11yViolations(container);
  });
});
