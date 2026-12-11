import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { CostSplit } from "./cost-split";

function Editable({ initial, people }: { initial: number | null; people: number }) {
  const [total, setTotal] = useState<number | null>(initial);
  return <CostSplit total={total} people={people} onTotalChange={setTotal} />;
}

describe("CostSplit", () => {
  it("shows the per-person share in PKR with no decimals", () => {
    renderUi(<CostSplit total={5000} people={10} />);
    expect(screen.getByTestId("per-person")).toHaveTextContent(/PKR\s?500 per person/);
    expect(screen.getByText(/PKR\s?5,000 shared by 10 people/)).toBeInTheDocument();
    expect(screen.queryByText(/\.\d\d/)).toBeNull();
    expect(screen.queryByText("Rounded up to the next rupee")).toBeNull();
  });

  it("rounds up and says so", () => {
    renderUi(<CostSplit total={1000} people={3} />);
    expect(screen.getByTestId("per-person")).toHaveTextContent(/PKR\s?334/);
    expect(screen.getByText("Rounded up to the next rupee")).toBeInTheDocument();
  });

  it("singular people", () => {
    renderUi(<CostSplit total={800} people={1} />);
    expect(screen.getByText(/shared by 1 person$/)).toBeInTheDocument();
  });

  it("free: zero or empty total", () => {
    const a = renderUi(<CostSplit total={0} people={10} />);
    expect(screen.getByText("Free, nothing to split")).toBeInTheDocument();
    a.unmount();
    renderUi(<CostSplit total={null} people={10} />);
    expect(screen.getByText("Free, nothing to split")).toBeInTheDocument();
  });

  it("invalid: no people to split between", () => {
    renderUi(<CostSplit total={5000} people={0} />);
    expect(screen.getByText("Add at least one person to split the cost")).toBeInTheDocument();
  });

  it("is a labelled group (not a landmark) and the result is announced politely", () => {
    const { container } = renderUi(<CostSplit total={5000} people={10} />);
    expect(screen.getByRole("group", { name: "Cost per person" })).toBeInTheDocument();
    expect(container.querySelector("[aria-live='polite']")).not.toBeNull();
  });

  it("read-only by default; editable shows a PKR field that updates the result", async () => {
    const user = userEvent.setup();
    const a = renderUi(<CostSplit total={5000} people={10} />);
    expect(screen.queryByRole("textbox")).toBeNull();
    a.unmount();
    renderUi(<Editable initial={1000} people={4} />);
    const field = screen.getByLabelText("Total cost (PKR)");
    expect(field).toHaveValue("1000");
    expect(screen.getByTestId("per-person")).toHaveTextContent(/PKR\s?250/);
    await user.clear(field);
    await user.type(field, "2,000");
    expect(screen.getByTestId("per-person")).toHaveTextContent(/PKR\s?500/);
  });

  it("accepts Urdu digits in the total field", () => {
    renderUi(<Editable initial={null} people={5} />);
    fireEvent.change(screen.getByLabelText("Total cost (PKR)"), { target: { value: "۱۰۰۰" } });
    expect(screen.getByTestId("per-person")).toHaveTextContent(/200/);
  });

  it("clearing the field returns to Free", async () => {
    const user = userEvent.setup();
    renderUi(<Editable initial={500} people={5} />);
    await user.clear(screen.getByLabelText("Total cost (PKR)"));
    expect(screen.getByText("Free, nothing to split")).toBeInTheDocument();
  });

  it("shows a field error", () => {
    renderUi(
      <CostSplit
        total={5000}
        people={10}
        onTotalChange={() => undefined}
        error="Cost cannot be negative."
      />,
    );
    expect(screen.getByLabelText("Total cost (PKR)")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Cost cannot be negative.");
  });

  it("is localised (Urdu)", () => {
    renderUi(<CostSplit total={5000} people={10} />, { locale: "ur" });
    expect(screen.getByText("فی کس خرچہ")).toBeInTheDocument();
    expect(screen.getByTestId("per-person").textContent).toMatch(/فی کس/);
  });

  it("copes with very large totals", () => {
    renderUi(<CostSplit total={1234567890} people={7} />);
    expect(screen.getByTestId("per-person")).toHaveTextContent(/176,366,842/);
  });

  it("passes axe", async () => {
    const { container } = renderUi(
      <div>
        <CostSplit total={5000} people={10} />
        <Editable initial={1000} people={3} />
        <CostSplit total={5000} people={0} />
      </div>,
    );
    await expectNoA11yViolations(container);
    const ur = renderUi(<CostSplit total={5000} people={10} />, { locale: "ur" });
    await expectNoA11yViolations(ur.container);
  });
});
