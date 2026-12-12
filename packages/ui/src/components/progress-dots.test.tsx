import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { ProgressDots } from "./progress-dots";

const steps = ["Cover & title", "When & where", "Spots & cost", "Who can join", "Review"];

describe("ProgressDots", () => {
  it("filled dots for done steps, a ring for the current one, outlines ahead", () => {
    const { container } = renderUi(<ProgressDots label="Steps" steps={steps} current={2} />);
    const items = container.querySelectorAll("li");
    expect([...items].map((li) => li.getAttribute("data-state"))).toEqual([
      "done",
      "done",
      "current",
      "todo",
      "todo",
    ]);
    expect(items[2]).toHaveAttribute("aria-current", "step");
    expect(items[2]!.querySelector("[aria-hidden='true']")).toHaveClass("border-accent");
    expect(items[0]!.querySelector("[aria-hidden='true']")).toHaveClass("bg-ink");
  });

  it("names every step for screen readers", () => {
    renderUi(<ProgressDots label="Steps" steps={steps} current={1} />);
    expect(screen.getByRole("navigation", { name: "Steps" })).toBeInTheDocument();
    expect(screen.getByText("Step 1 of 5: Cover & title (done)")).toBeInTheDocument();
    expect(screen.getByText("Step 2 of 5: When & where")).toBeInTheDocument();
  });

  it("clamps the index and renders nothing without steps", () => {
    const { container } = renderUi(<ProgressDots label="Steps" steps={steps} current={9} />);
    expect(container.querySelectorAll("[aria-current='step']")).toHaveLength(1);
    const empty = renderUi(<ProgressDots label="Steps" steps={[]} current={0} />);
    expect(empty.container.querySelector("nav")).toBeNull();
  });

  it("passes axe (en and ur)", async () => {
    const { container } = renderUi(
      <ProgressDots label="Steps" steps={steps} current={1} showName />,
    );
    await expectNoA11yViolations(container);
    const ur = renderUi(<ProgressDots label="مراحل" steps={["ایک", "دو"]} current={0} />, {
      locale: "ur",
    });
    await expectNoA11yViolations(ur.container);
  });
});
