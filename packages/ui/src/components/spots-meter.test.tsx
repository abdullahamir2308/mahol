import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { MAX_DOTS, meterDots, SpotsMeter } from "./spots-meter";

const dots = (container: HTMLElement) => ({
  filled: container.querySelectorAll("[data-dot='filled']").length,
  open: container.querySelectorAll("[data-dot='open']").length,
});

describe("meterDots", () => {
  it("one dot per spot up to the cap", () => {
    expect(meterDots(7, 10)).toEqual({ filled: 7, total: 10 });
    expect(meterDots(0, 2)).toEqual({ filled: 0, total: 2 });
    expect(meterDots(12, 12)).toEqual({ filled: 12, total: 12 });
  });

  it("scales large capacities to MAX_DOTS proportionally", () => {
    expect(meterDots(25, 50)).toEqual({ filled: 6, total: MAX_DOTS });
    expect(meterDots(50, 50)).toEqual({ filled: MAX_DOTS, total: MAX_DOTS });
    expect(meterDots(0, 50)).toEqual({ filled: 0, total: MAX_DOTS });
  });

  it("never rounds to empty or full when that is not true", () => {
    expect(meterDots(1, 50).filled).toBe(1);
    expect(meterDots(49, 50).filled).toBe(MAX_DOTS - 1);
  });

  it("clamps bad input", () => {
    expect(meterDots(12, 10)).toEqual({ filled: 10, total: 10 });
    expect(meterDots(-4, 10)).toEqual({ filled: 0, total: 10 });
    expect(meterDots(3, 0)).toEqual({ filled: 0, total: 0 });
    expect(meterDots(3.9, 10.9)).toEqual({ filled: 3, total: 10 });
  });
});

describe("SpotsMeter", () => {
  it('draws filled dots for taken spots and open rings for free spots, labelled "7 of 10 filled"', () => {
    const { container } = renderUi(<SpotsMeter filled={7} total={10} />);
    expect(dots(container)).toEqual({ filled: 7, open: 3 });
    expect(screen.getByText("7 of 10 filled")).toBeInTheDocument();
  });

  it("left mode says how many spots are left, with plurals", () => {
    const first = renderUi(<SpotsMeter filled={7} total={10} labelMode="left" />);
    expect(screen.getByText("3 spots left")).toBeInTheDocument();
    first.unmount();
    renderUi(<SpotsMeter filled={9} total={10} labelMode="left" />);
    expect(screen.getByText("1 spot left")).toBeInTheDocument();
  });

  it("full: all dots filled and the label says Full", () => {
    const { container } = renderUi(<SpotsMeter filled={10} total={10} labelMode="left" />);
    expect(dots(container)).toEqual({ filled: 10, open: 0 });
    expect(screen.getByText("Full")).toBeInTheDocument();
  });

  it("empty plan: every spot is an open ring", () => {
    const { container } = renderUi(<SpotsMeter filled={0} total={6} />);
    expect(dots(container)).toEqual({ filled: 0, open: 6 });
  });

  it("clamps filled above capacity", () => {
    renderUi(<SpotsMeter filled={14} total={10} />);
    expect(screen.getByText("Full")).toBeInTheDocument();
  });

  it("hideLabel exposes the count as an image label instead", () => {
    renderUi(<SpotsMeter filled={3} total={8} hideLabel />);
    expect(screen.getByRole("img", { name: "3 of 8 spots taken" })).toBeInTheDocument();
    expect(screen.queryByText(/of 8 filled/)).toBeNull();
  });

  it("is localised (Urdu)", () => {
    renderUi(<SpotsMeter filled={7} total={10} />, { locale: "ur" });
    expect(screen.getByText("10 میں سے 7 بھر چکی")).toBeInTheDocument();
  });

  it("passes axe", async () => {
    const { container } = renderUi(
      <div>
        <SpotsMeter filled={7} total={10} />
        <SpotsMeter filled={2} total={4} hideLabel />
      </div>,
    );
    await expectNoA11yViolations(container);
  });
});
