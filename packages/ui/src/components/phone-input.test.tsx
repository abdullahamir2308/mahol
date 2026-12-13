import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { PhoneInput } from "./phone-input";

function Controlled({
  onValue,
  ...rest
}: Partial<React.ComponentProps<typeof PhoneInput>> & { onValue?: (v: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <PhoneInput
      label="Mobile number"
      value={value}
      onValueChange={(v) => {
        setValue(v);
        onValue?.(v);
      }}
      {...rest}
    />
  );
}

describe("PhoneInput", () => {
  it("shows +92 by default and is a tel input with national autocomplete", () => {
    renderUi(<Controlled />);
    const input = screen.getByLabelText("Mobile number");
    expect(input).toHaveAttribute("type", "tel");
    expect(input).toHaveAttribute("autocomplete", "tel-national");
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(screen.getByText("+92")).toBeInTheDocument();
  });

  it("describes the field with the country code so screen readers hear it", () => {
    renderUi(<Controlled hint="Without the leading 0" />);
    expect(screen.getByLabelText("Mobile number")).toHaveAccessibleDescription(
      /Country code.*\+92.*Without the leading 0|\+92/s,
    );
  });

  it("normalises typed and pasted numbers", async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    renderUi(<Controlled onValue={(v) => seen.push(v)} />);
    const input = screen.getByLabelText("Mobile number");
    await user.click(input);
    await user.paste("+92 300 1234567");
    expect(seen.at(-1)).toBe("3001234567");
    expect(input).toHaveValue("3001234567");
    await user.clear(input);
    await user.paste("0300-1234567");
    expect(input).toHaveValue("3001234567");
  });

  it("accepts Urdu digits", () => {
    renderUi(<Controlled />);
    const input = screen.getByLabelText("Mobile number");
    fireEvent.change(input, { target: { value: "۰۳۰۰۱۲۳۴۵۶۷" } });
    expect(input).toHaveValue("3001234567");
  });

  it("stays left-to-right inside an RTL page", () => {
    renderUi(<Controlled />, { locale: "ur" });
    expect(screen.getByLabelText(/موبائل|Mobile number/)).toHaveAttribute("dir", "ltr");
  });

  // D-11: the field group is always left-to-right, so the "+92" prefix sits on the visual left of the
  // digits in Urdu as well. jsdom has no layout, so these check the direction the browser lays out with.
  it("keeps the whole field group left-to-right under an RTL page, prefix before the digits", () => {
    renderUi(<Controlled label="موبائل نمبر" />, { locale: "ur" });
    const input = screen.getByLabelText("موبائل نمبر");
    const group = input.parentElement!;
    expect(group).toHaveAttribute("dir", "ltr");
    // The page itself stays right-to-left.
    expect(group.closest("[lang]")).toHaveAttribute("dir", "rtl");
    // Prefix first, then the digits (flex rows start at the left edge in a ltr group).
    const prefix = screen.getByText("+92");
    expect(group.firstElementChild).toBe(prefix.closest("span"));
    expect(group.firstElementChild!.compareDocumentPosition(input)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("leaves the label, hint and error on the page direction", () => {
    renderUi(<Controlled label="موبائل نمبر" hint="ہم کوڈ بھیجیں گے۔" error="غلط نمبر" />, {
      locale: "ur",
    });
    const group = screen.getByLabelText("موبائل نمبر").parentElement!;
    for (const text of ["موبائل نمبر", "ہم کوڈ بھیجیں گے۔", "غلط نمبر"]) {
      const el = screen.getByText(text);
      expect(group.contains(el)).toBe(false);
      expect(el.closest("[dir]")).toHaveAttribute("dir", "rtl");
    }
  });

  it("sets the group direction in English too, and uses logical spacing only", () => {
    const { container } = renderUi(<Controlled />);
    const group = screen.getByLabelText("Mobile number").parentElement!;
    expect(group).toHaveAttribute("dir", "ltr");
    // Logical utilities resolve against the group's dir; no physical left/right classes (CLAUDE.md).
    const physical =
      /^(?:-?[mp][lr]-|text-(?:left|right)$|(?:left|right)-|(?:rounded|border)-[lr]\b)/;
    const classes = [...container.querySelectorAll("[class]")].flatMap((el) => [...el.classList]);
    expect(classes.filter((c) => physical.test(c.replace(/^.*:/, "")))).toEqual([]);
  });

  it("supports another country code", () => {
    const onValue = vi.fn();
    renderUi(<Controlled countryCode="+44" onValue={onValue} />);
    expect(screen.getByText("+44")).toBeInTheDocument();
  });

  it("keeps a fixed prefix with a single country (no picker)", () => {
    renderUi(
      <Controlled countries={[{ value: "PK", label: "Pakistan", dialCode: "+92" }]} country="PK" />,
    );
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.getByText("+92")).toBeInTheDocument();
  });

  it("shows a country picker when two or more countries are enabled", async () => {
    const user = userEvent.setup();
    const onCountryChange = vi.fn();
    renderUi(
      <Controlled
        countries={[
          { value: "PK", label: "Pakistan", dialCode: "+92" },
          { value: "AE", label: "United Arab Emirates", dialCode: "+971" },
        ]}
        country="PK"
        onCountryChange={onCountryChange}
      />,
    );
    const picker = screen.getByRole("combobox", { name: "Country code" });
    expect(picker).toHaveValue("PK");
    expect(screen.getAllByRole("option")).toHaveLength(2);
    await user.selectOptions(picker, "AE");
    expect(onCountryChange).toHaveBeenCalledWith("AE");
  });

  it("stops at the country's longest national number", () => {
    renderUi(<Controlled countryCode="+971" maxDigits={9} />);
    const input = screen.getByLabelText("Mobile number");
    fireEvent.change(input, { target: { value: "5012345678" } });
    expect(input).toHaveValue("501234567");
    fireEvent.change(input, { target: { value: "+971 50 123 4567" } });
    expect(input).toHaveValue("501234567");
  });

  it("passes axe with the picker", async () => {
    const { container } = renderUi(
      <Controlled
        countries={[
          { value: "PK", label: "Pakistan", dialCode: "+92" },
          { value: "AE", label: "UAE", dialCode: "+971" },
        ]}
        country="PK"
      />,
    );
    await expectNoA11yViolations(container);
  });

  it("error and loading states", () => {
    renderUi(<Controlled error="Enter a valid number." loading />);
    const input = screen.getByLabelText("Mobile number");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid number.");
  });

  it("passes axe (en and ur)", async () => {
    const { container } = renderUi(<Controlled hint="We will text you." error="Invalid" />);
    await expectNoA11yViolations(container);
    const ur = renderUi(<Controlled label="موبائل نمبر" />, { locale: "ur" });
    await expectNoA11yViolations(ur.container);
  });
});
