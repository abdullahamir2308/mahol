import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { STARTS_AT } from "../stories/fixtures";
import { expectNoA11yViolations, renderUi } from "../testing";
import { DateTile, FactRow, StatTiles } from "./facts";

describe("DateTile", () => {
  it("shows the Karachi month and day (13:00 UTC on 20 Dec is still 20 Dec in PKT)", () => {
    const { container } = renderUi(<DateTile date={STARTS_AT} />);
    const tile = container.querySelector("[data-date-tile]")!;
    expect(tile.textContent).toBe("Dec20");
    expect(tile).toHaveAttribute("aria-hidden", "true");
  });

  it("uses the Karachi calendar near midnight (20:30 UTC is 01:30 next day in PKT)", () => {
    const { container } = renderUi(<DateTile date="2026-12-20T20:30:00.000Z" />);
    expect(container.textContent).toBe("Dec21");
  });

  it("renders nothing for an invalid date", () => {
    const { container } = renderUi(<DateTile date="nope" />);
    expect(container.querySelector("[data-date-tile]")).toBeNull();
  });

  it("formats in Urdu", () => {
    const { container } = renderUi(<DateTile date={STARTS_AT} />, { locale: "ur" });
    expect(container.textContent).not.toMatch(/Dec/);
  });
});

describe("FactRow", () => {
  it("has the icon square, two lines and a screen-reader label", () => {
    renderUi(
      <FactRow icon={<svg />} primary="F-9 Park" secondary="Exact spot later" label="Area" />,
    );
    expect(screen.getByText("Area:")).toHaveClass("sr-only");
    expect(screen.getByText("F-9 Park")).toBeInTheDocument();
    expect(screen.getByText("Exact spot later")).toHaveClass("text-muted");
  });
});

describe("StatTiles", () => {
  const items = [
    { key: "spots", label: "Spots left", value: "3" },
    { key: "cost", label: "Per person", value: "PKR 500" },
    { key: "level", label: "Level", value: "Beginner" },
  ];

  it("is a description list pairing each label with its value", () => {
    const { container } = renderUi(<StatTiles items={items} />);
    expect(container.querySelector("dl")).not.toBeNull();
    expect(container.querySelectorAll("dt")).toHaveLength(3);
    expect(screen.getByText("PKR 500").tagName).toBe("DD");
    expect(container.querySelector("dl")).toHaveClass("grid-cols-3");
  });

  it("uses two columns for two items and nothing for none", () => {
    const two = renderUi(<StatTiles items={items.slice(0, 2)} />);
    expect(two.container.querySelector("dl")).toHaveClass("grid-cols-2");
    two.unmount();
    const none = renderUi(<StatTiles items={[]} />);
    expect(none.container.querySelector("dl")).toBeNull();
  });

  it("passes axe", async () => {
    const { container } = renderUi(
      <div>
        <StatTiles items={items} />
        <ul>
          <li>
            <FactRow leading={<DateTile date={STARTS_AT} size="lg" />} primary="Sunday" />
          </li>
        </ul>
      </div>,
    );
    await expectNoA11yViolations(container);
  });
});
