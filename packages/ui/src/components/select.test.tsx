import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { Select, type SelectOption } from "./select";

const cities: SelectOption[] = [
  { value: "lahore", label: "Lahore" },
  { value: "peshawar", label: "Peshawar" },
  { value: "rawalpindi", label: "Rawalpindi", disabled: true },
];

function Controlled({
  initial = "",
  ...rest
}: Partial<React.ComponentProps<typeof Select>> & { initial?: string }) {
  const [value, setValue] = useState(initial);
  return <Select label="City" options={cities} value={value} onValueChange={setValue} {...rest} />;
}

describe("Select", () => {
  it("is a labelled native select with a placeholder option from the catalog", () => {
    renderUi(<Controlled />);
    const select = screen.getByLabelText("City");
    expect(select.tagName).toBe("SELECT");
    expect(screen.getByRole("option", { name: "Choose an option" })).toBeInTheDocument();
    expect(screen.getAllByRole("option")).toHaveLength(4);
  });

  it("selects an option and reports the value", async () => {
    const user = userEvent.setup();
    renderUi(<Controlled />);
    await user.selectOptions(screen.getByLabelText("City"), "peshawar");
    expect(screen.getByLabelText("City")).toHaveValue("peshawar");
  });

  it("disabled options cannot be chosen", () => {
    renderUi(<Controlled />);
    expect(screen.getByRole("option", { name: "Rawalpindi" })).toBeDisabled();
  });

  it("empty: no options disables the select and says so", () => {
    renderUi(<Select label="Area" options={[]} value="" onValueChange={() => undefined} />);
    expect(screen.getByLabelText("Area")).toBeDisabled();
    expect(screen.getByRole("option", { name: "No options available" })).toBeInTheDocument();
  });

  it("loading disables the select and sets aria-busy", () => {
    renderUi(<Controlled loading />);
    const select = screen.getByLabelText("City");
    expect(select).toBeDisabled();
    expect(select).toHaveAttribute("aria-busy", "true");
  });

  it("error: aria-invalid with a visible alert", () => {
    renderUi(<Controlled error="Choose your city." required />);
    expect(screen.getByLabelText("City")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Choose your city.");
  });

  it("uses Urdu catalog strings in RTL", () => {
    renderUi(<Controlled label="شہر" />, { locale: "ur" });
    expect(screen.getByRole("option", { name: "ایک آپشن چنیں" })).toBeInTheDocument();
  });

  it("passes axe", async () => {
    const { container } = renderUi(
      <div>
        <Controlled hint="Pick one" initial="lahore" />
        <Controlled label="City 2" error="Required" />
      </div>,
    );
    await expectNoA11yViolations(container);
  });
});
