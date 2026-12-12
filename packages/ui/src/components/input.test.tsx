import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { Input } from "./input";

function Controlled(props: Partial<React.ComponentProps<typeof Input>>) {
  const [value, setValue] = useState("");
  return (
    <Input label="First name" value={value} onChange={(e) => setValue(e.target.value)} {...props} />
  );
}

describe("Input", () => {
  it("associates the label with the input", () => {
    renderUi(<Controlled />);
    expect(screen.getByLabelText("First name")).toBeInstanceOf(HTMLInputElement);
  });

  it("types and reports changes", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderUi(<Input label="Area" value="" onChange={onChange} />);
    await user.type(screen.getByLabelText("Area"), "F-9");
    expect(onChange).toHaveBeenCalledTimes(3);
  });

  it("links the hint with aria-describedby", () => {
    renderUi(<Controlled hint="Only your first name is shown." />);
    const input = screen.getByLabelText("First name");
    expect(input).toHaveAccessibleDescription("Only your first name is shown.");
  });

  it("error: aria-invalid, announced with an Error prefix and an icon, linked first in describedby", () => {
    renderUi(<Controlled hint="Hint text" error="Enter your first name." />);
    const input = screen.getByLabelText("First name");
    expect(input).toHaveAttribute("aria-invalid", "true");
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Error: Enter your first name.");
    expect(alert.querySelector("svg")).not.toBeNull(); // not colour alone
    expect(input.getAttribute("aria-describedby")?.split(" ")[0]).toBe(alert.id);
    expect(input).toHaveAccessibleDescription(/Enter your first name\..*Hint text/);
  });

  it("required sets the native required attribute", () => {
    renderUi(<Controlled required />);
    expect(screen.getByLabelText("First name")).toBeRequired();
  });

  it("optional adds the catalog word, in Urdu too", () => {
    const { unmount } = renderUi(<Controlled optional />);
    expect(screen.getByText("(optional)")).toBeInTheDocument();
    unmount();
    renderUi(<Controlled label="ای میل" optional />, { locale: "ur" });
    expect(screen.getByText("(اختیاری)")).toBeInTheDocument();
  });

  it("loading sets aria-busy and shows the loader", () => {
    renderUi(<Controlled loading />);
    expect(screen.getByLabelText("First name")).toHaveAttribute("aria-busy", "true");
  });

  it("start and end adornments reserve padding on the logical sides", () => {
    renderUi(
      <Controlled startAdornment={<i data-testid="s" />} endAdornment={<i data-testid="e" />} />,
    );
    const input = screen.getByLabelText("First name");
    expect(input).toHaveClass("ps-10", "pe-10");
    expect(screen.getByTestId("s")).toBeInTheDocument();
  });

  it("is at least 44px tall with a visible 3:1 border", () => {
    renderUi(<Controlled />);
    expect(screen.getByLabelText("First name")).toHaveClass("min-h-11", "border-muted");
  });

  it("passes axe in default, error and Urdu states", async () => {
    const { container } = renderUi(
      <div>
        <Controlled hint="Hint" />
        <Controlled label="Last initial" error="Required" required />
      </div>,
    );
    await expectNoA11yViolations(container);
    const ur = renderUi(<Controlled label="پہلا نام" error="ضروری" />, { locale: "ur" });
    await expectNoA11yViolations(ur.container);
  });
});
