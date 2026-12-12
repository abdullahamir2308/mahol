import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { CategoryRail } from "./category-rail";

const options = [
  { value: "sports", label: "Sports" },
  { value: "travel-trips", label: "Travel & trips" },
];

describe("CategoryRail", () => {
  it("is a named group of toggle buttons with tinted icon circles; All is pressed by default", () => {
    const { container } = renderUi(
      <CategoryRail
        label="Categories"
        options={options}
        value={null}
        onValueChange={() => undefined}
      />,
    );
    expect(screen.getByRole("group", { name: "Categories" })).toHaveClass("rail");
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Sports" })).toHaveAttribute("aria-pressed", "false");
    expect(container.querySelector(".bg-cat-sports")).not.toBeNull();
    expect(container.querySelector(".bg-cat-travel")).not.toBeNull();
  });

  it("selected = ink fill + cream text; tapping it again clears back to All", async () => {
    const onChange = vi.fn();
    renderUi(
      <CategoryRail label="Categories" options={options} value="sports" onValueChange={onChange} />,
    );
    const sports = screen.getByRole("button", { name: "Sports" });
    expect(sports).toHaveClass("bg-ink", "text-canvas");
    await userEvent.click(sports);
    expect(onChange).toHaveBeenLastCalledWith(null);
    await userEvent.click(screen.getByRole("button", { name: "Travel & trips" }));
    expect(onChange).toHaveBeenLastCalledWith("travel-trips");
  });

  it("can hide the All chip", () => {
    renderUi(
      <CategoryRail
        label="Categories"
        options={options}
        value={null}
        showAll={false}
        onValueChange={() => undefined}
      />,
    );
    expect(screen.queryByRole("button", { name: "All" })).toBeNull();
  });

  it("passes axe (en and ur)", async () => {
    const { container } = renderUi(
      <CategoryRail
        label="Categories"
        options={options}
        value="sports"
        onValueChange={() => undefined}
      />,
    );
    await expectNoA11yViolations(container);
    const ur = renderUi(
      <CategoryRail
        label="زمرے"
        options={[{ value: "sports", label: "کھیل" }]}
        value={null}
        onValueChange={() => undefined}
      />,
      { locale: "ur" },
    );
    expect(screen.getByRole("button", { name: "سب" })).toBeInTheDocument();
    await expectNoA11yViolations(ur.container);
  });
});
