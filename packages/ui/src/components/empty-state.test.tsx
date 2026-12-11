import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";

describe("EmptyState", () => {
  it("renders a heading, description and the next-step action", () => {
    renderUi(
      <EmptyState
        title="No plans here yet"
        description="Be the first."
        action={<Button>Host the first plan</Button>}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "No plans here yet" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Be the first.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Host the first plan" })).toBeInTheDocument();
  });

  it("title-only is valid", () => {
    renderUi(<EmptyState title="Nothing new" />);
    expect(screen.getByRole("heading", { name: "Nothing new" })).toBeInTheDocument();
  });

  it("heading level is configurable", () => {
    renderUi(<EmptyState title="Empty" headingLevel={3} />);
    expect(screen.getByRole("heading", { level: 3 })).toBeInTheDocument();
  });

  it("defaults to the six-dot mark (decorative)", () => {
    const { container } = renderUi(<EmptyState title="Empty" />);
    const svg = container.querySelector("svg")!;
    expect(svg.querySelectorAll("circle")).toHaveLength(6);
    expect(svg.closest("[aria-hidden='true']")).not.toBeNull();
  });

  it("error tone is an alert with an icon instead of the mark", () => {
    const { container } = renderUi(<EmptyState tone="error" title="Oops" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Oops");
    expect(container.querySelector("svg circle + line, svg path")).not.toBeNull();
    expect(container.querySelectorAll("svg circle")).not.toHaveLength(6);
  });

  it("passes axe in en and ur", async () => {
    const { container } = renderUi(
      <EmptyState title="Empty" description="Text" action={<Button>Go</Button>} />,
    );
    await expectNoA11yViolations(container);
    const ur = renderUi(<EmptyState title="خالی" description="متن" />, { locale: "ur" });
    await expectNoA11yViolations(ur.container);
  });
});

describe("ErrorState", () => {
  it("uses catalog strings and retries on click", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    renderUi(<ErrorState onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("is localised and hides the button without a handler", () => {
    renderUi(<ErrorState />, { locale: "ur" });
    expect(screen.getByRole("alert")).toHaveTextContent("کچھ گڑبڑ ہو گئی");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("allows custom copy", () => {
    renderUi(<ErrorState title="Plan unavailable" description="It was cancelled." />);
    expect(screen.getByText("Plan unavailable")).toBeInTheDocument();
  });

  it("passes axe", async () => {
    const { container } = renderUi(<ErrorState onRetry={() => undefined} />);
    await expectNoA11yViolations(container);
  });
});
