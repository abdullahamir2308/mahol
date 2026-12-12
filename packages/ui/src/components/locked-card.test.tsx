import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { LockedCard } from "./locked-card";

describe("LockedCard", () => {
  it("is an icon, one sentence and the next step", () => {
    const { container } = renderUi(
      <LockedCard title="Only for members." action={<a href="/sign-in">Sign in</a>} />,
    );
    expect(screen.getByText("Only for members.").tagName).toBe("P");
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
    expect(container.querySelector("[aria-hidden='true'] svg")).not.toBeNull();
  });

  it("can be the page heading (restricted plans)", () => {
    renderUi(
      <LockedCard variant="page" headingLevel={1} title="A plan for women. Sign in to see it." />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "A plan for women. Sign in to see it." }),
    ).toBeInTheDocument();
  });

  it("announces loading once", () => {
    renderUi(<LockedCard title="x" loading />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
  });

  it("passes axe", async () => {
    const { container } = renderUi(
      <LockedCard title="Only for members." action={<a href="/sign-in">Sign in</a>} />,
    );
    await expectNoA11yViolations(container);
  });
});
