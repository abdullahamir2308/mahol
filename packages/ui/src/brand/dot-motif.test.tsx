import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DotMotif } from "./dot-motif";

describe("DotMotif", () => {
  it.each(["find", "request", "show"] as const)("draws %s from the mark, decoratively", (step) => {
    const { container } = render(<DotMotif step={step} />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    // Exactly one accent element: the open spot (or the ring round the spot that was taken).
    expect(svg.querySelectorAll('[stroke="var(--color-accent)"]')).toHaveLength(1);
  });
});
