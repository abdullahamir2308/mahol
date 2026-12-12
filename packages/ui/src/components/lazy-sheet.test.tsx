import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { LazySheet } from "./lazy-sheet";

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <LazySheet
      open={open}
      onOpenChange={setOpen}
      title="Choose a city"
      trigger={<button type="button">Lahore</button>}
    >
      <p>Cities</p>
    </LazySheet>
  );
}

describe("LazySheet", () => {
  it("renders only the trigger until it is opened, then the sheet; closing returns focus", async () => {
    const user = userEvent.setup();
    const { container } = renderUi(<Harness />);
    const trigger = screen.getByRole("button", { name: "Lahore" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog")).toBeNull();
    await expectNoA11yViolations(container);

    await user.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Choose a city" });
    expect(dialog).toHaveTextContent("Cities");
    expect(trigger).toHaveAttribute("aria-expanded", "true");

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });
});
