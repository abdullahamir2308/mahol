import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { expectNoA11yViolations } from "./axe";

/** Guards the guard: if axe silently stopped working, every component test would pass for the wrong reason. */
describe("expectNoA11yViolations", () => {
  it("fails on a button without an accessible name (critical)", async () => {
    const { container } = render(<button type="button" />);
    await expect(expectNoA11yViolations(container)).rejects.toThrow(/button-name/);
  });

  it("fails on an image without alt text (critical)", async () => {
    // An <img> without alt is the violation under test.
    // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
    const { container } = render(<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" />);
    await expect(expectNoA11yViolations(container)).rejects.toThrow(/image-alt/);
  });

  it("fails on an input without a label (critical)", async () => {
    const { container } = render(<input type="text" />);
    await expect(expectNoA11yViolations(container)).rejects.toThrow(/label/);
  });

  it("passes for an accessible form field", async () => {
    const { container } = render(
      <div>
        <label htmlFor="a">Name</label>
        <input id="a" type="text" />
        <button type="button">Save</button>
      </div>,
    );
    await expect(expectNoA11yViolations(container)).resolves.toBeUndefined();
  });
});
