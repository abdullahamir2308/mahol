import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { Chip, ChipGroup, type ChipOption } from "./chip";

const options: ChipOption[] = [
  { value: "a", label: "Cycling" },
  { value: "b", label: "Hiking" },
  { value: "c", label: "Chai", disabled: true },
];

function Group({
  initial = [] as string[],
  ...rest
}: Partial<React.ComponentProps<typeof ChipGroup>> & { initial?: string[] }) {
  const [value, setValue] = useState<string[]>(initial);
  return (
    <ChipGroup
      label="Interests"
      options={options}
      value={value}
      onValueChange={setValue}
      {...rest}
    />
  );
}

describe("Chip", () => {
  it("exposes selection with aria-pressed and a check mark (not colour alone)", () => {
    renderUi(
      <div>
        <Chip selected>On</Chip>
        <Chip>Off</Chip>
      </div>,
    );
    const on = screen.getByRole("button", { name: "On" });
    const off = screen.getByRole("button", { name: "Off" });
    expect(on).toHaveAttribute("aria-pressed", "true");
    expect(off).toHaveAttribute("aria-pressed", "false");
    expect(on.querySelector("svg")).not.toBeNull();
    expect(off.querySelector("svg")).toBeNull();
    expect(on).toHaveClass("bg-ink", "text-canvas");
    expect(on).toHaveClass("min-h-11");
  });
});

describe("ChipGroup", () => {
  it("is a named group of toggle buttons", () => {
    renderUi(<Group />);
    expect(screen.getByRole("group", { name: "Interests" })).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(3);
  });

  it("multiple: toggles values on and off", async () => {
    const user = userEvent.setup();
    renderUi(<Group />);
    await user.click(screen.getByRole("button", { name: "Cycling" }));
    await user.click(screen.getByRole("button", { name: "Hiking" }));
    expect(screen.getByRole("button", { name: "Cycling" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Hiking" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Cycling" }));
    expect(screen.getByRole("button", { name: "Cycling" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("single: selecting another replaces; tapping the selected one clears when allowDeselect", async () => {
    const user = userEvent.setup();
    renderUi(<Group selectionMode="single" initial={["a"]} />);
    await user.click(screen.getByRole("button", { name: "Hiking" }));
    expect(screen.getByRole("button", { name: "Cycling" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Hiking" })).toHaveAttribute("aria-pressed", "true");
    await user.click(screen.getByRole("button", { name: "Hiking" }));
    expect(screen.getByRole("button", { name: "Hiking" })).toHaveAttribute("aria-pressed", "false");
  });

  it("single with allowDeselect=false keeps the choice (radio-like)", async () => {
    const user = userEvent.setup();
    renderUi(<Group selectionMode="single" allowDeselect={false} initial={["a"]} />);
    await user.click(screen.getByRole("button", { name: "Cycling" }));
    expect(screen.getByRole("button", { name: "Cycling" })).toHaveAttribute("aria-pressed", "true");
  });

  it("disabled chips cannot be toggled", async () => {
    const user = userEvent.setup();
    renderUi(<Group />);
    await user.click(screen.getByRole("button", { name: "Chai" }));
    expect(screen.getByRole("button", { name: "Chai" })).toHaveAttribute("aria-pressed", "false");
  });

  it("works from the keyboard (Tab, Space, Enter)", async () => {
    const user = userEvent.setup();
    renderUi(<Group />);
    await user.tab();
    await user.keyboard(" ");
    expect(screen.getByRole("button", { name: "Cycling" })).toHaveAttribute("aria-pressed", "true");
    await user.tab();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Hiking" })).toHaveAttribute("aria-pressed", "true");
  });

  it("loading: placeholder chips, aria-busy, no buttons", () => {
    renderUi(<Group loading />);
    const group = screen.getByRole("group", { name: "Interests" });
    expect(group).toHaveAttribute("aria-busy", "true");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("empty: renders the empty node", () => {
    renderUi(<Group options={[]} empty={<p>Nothing here</p>} />);
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    expect(screen.queryByRole("group")).toBeNull();
  });

  it("scroll layout does not wrap and chips do not shrink", () => {
    renderUi(<Group layout="scroll" />);
    expect(screen.getByRole("group")).toHaveClass("flex-nowrap", "overflow-x-auto");
    expect(screen.getByRole("button", { name: "Cycling" })).toHaveClass("shrink-0");
  });

  it("passes axe (en and ur)", async () => {
    const { container } = renderUi(<Group initial={["a"]} />);
    await expectNoA11yViolations(container);
    const ur = renderUi(<Group initial={["b"]} />, { locale: "ur" });
    await expectNoA11yViolations(ur.container);
  });
});
