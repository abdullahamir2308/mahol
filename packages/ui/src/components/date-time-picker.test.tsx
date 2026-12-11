import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { DateTimePicker } from "./date-time-picker";

function Controlled({
  initial = null,
  onValue,
  ...rest
}: Partial<React.ComponentProps<typeof DateTimePicker>> & {
  initial?: string | null;
  onValue?: (v: string | null) => void;
}) {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <DateTimePicker
      label="Starts"
      value={value}
      onValueChange={(v) => {
        setValue(v);
        onValue?.(v);
      }}
      {...rest}
    />
  );
}

describe("DateTimePicker", () => {
  it("wraps the platform datetime-local control", () => {
    renderUi(<Controlled />);
    const input = screen.getByLabelText("Starts");
    expect(input).toHaveAttribute("type", "datetime-local");
    expect(input).toHaveAttribute("step", "300");
  });

  it("shows a UTC instant as Karachi wall time", () => {
    renderUi(<Controlled initial="2026-12-20T13:00:00.000Z" />);
    expect(screen.getByLabelText("Starts")).toHaveValue("2026-12-20T18:00");
  });

  it("converts a typed Karachi time back to a UTC instant", () => {
    const onValue = vi.fn();
    renderUi(<Controlled onValue={onValue} />);
    fireEvent.change(screen.getByLabelText("Starts"), { target: { value: "2026-12-20T18:00" } });
    expect(onValue).toHaveBeenLastCalledWith("2026-12-20T13:00:00.000Z");
  });

  it("clearing reports null", () => {
    const onValue = vi.fn();
    renderUi(<Controlled initial="2026-12-20T13:00:00.000Z" onValue={onValue} />);
    fireEvent.change(screen.getByLabelText("Starts"), { target: { value: "" } });
    expect(onValue).toHaveBeenLastCalledWith(null);
  });

  it("summarises the choice in words, in Pakistan time, announced politely", () => {
    renderUi(<Controlled initial="2026-12-20T13:00:00.000Z" />);
    const summary = screen.getByText(/Pakistan time/);
    expect(summary).toHaveAttribute("aria-live", "polite");
    expect(summary.textContent).toMatch(/Sunday/);
    expect(summary.textContent).toMatch(/6:00\s?PM/i);
    expect(screen.getByLabelText("Starts")).toHaveAccessibleDescription(/Pakistan time/);
  });

  it("empty: invites the user to pick", () => {
    renderUi(<Controlled initial={null} />);
    expect(screen.getByText("Pick a date and time")).toBeInTheDocument();
    expect(screen.getByLabelText("Starts")).toHaveValue("");
  });

  it("date mode uses a date input and a YYYY-MM-DD value with no time zone shift", () => {
    const onValue = vi.fn();
    renderUi(<Controlled mode="date" label="Ends" initial="2026-12-22" onValue={onValue} />);
    const input = screen.getByLabelText("Ends");
    expect(input).toHaveAttribute("type", "date");
    expect(input).toHaveValue("2026-12-22");
    expect(screen.getByText(/Tuesday/)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "2026-12-25" } });
    expect(onValue).toHaveBeenLastCalledWith("2026-12-25");
  });

  it("min and max are converted to the Karachi wall time the control understands", () => {
    renderUi(<Controlled min="2026-12-20T13:00:00.000Z" max="2026-12-31T19:00:00.000Z" />);
    const input = screen.getByLabelText("Starts");
    expect(input).toHaveAttribute("min", "2026-12-20T18:00");
    expect(input).toHaveAttribute("max", "2027-01-01T00:00");
  });

  it("error: aria-invalid with an alert", () => {
    renderUi(
      <Controlled
        initial="2026-12-01T13:00:00.000Z"
        error="Choose a time in the future."
        required
      />,
    );
    expect(screen.getByLabelText("Starts")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a time in the future.");
    expect(screen.getByLabelText("Starts")).toBeRequired();
  });

  it("loading disables the control and sets aria-busy", () => {
    renderUi(<Controlled loading />);
    expect(screen.getByLabelText("Starts")).toBeDisabled();
    expect(screen.getByLabelText("Starts")).toHaveAttribute("aria-busy", "true");
  });

  it("Urdu: summary uses the Urdu catalog and Urdu date formatting", () => {
    renderUi(<Controlled label="آغاز" initial="2026-12-20T13:00:00.000Z" />, { locale: "ur" });
    const summary = screen.getByText(/پاکستانی وقت/);
    expect(summary.textContent).not.toMatch(/Sunday|December/);
  });

  it("passes axe (en and ur)", async () => {
    const { container } = renderUi(
      <div>
        <Controlled initial="2026-12-20T13:00:00.000Z" hint="Pakistan time" />
        <Controlled label="Ends" mode="date" error="Required" />
      </div>,
    );
    await expectNoA11yViolations(container);
    const ur = renderUi(<Controlled label="آغاز" />, { locale: "ur" });
    await expectNoA11yViolations(ur.container);
  });
});
