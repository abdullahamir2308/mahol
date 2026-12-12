import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { ActionCard, StickyActionBar } from "./action-card";

describe("StickyActionBar", () => {
  it("is a named region fixed to the bottom with safe-area padding and the floating shadow", () => {
    renderUi(
      <StickyActionBar
        label="Join this plan"
        summary={<span>PKR 500</span>}
        action={<button>Join</button>}
      />,
    );
    const bar = screen.getByRole("region", { name: "Join this plan" });
    expect(bar).toHaveClass("fixed", "bottom-0", "shadow-float");
    expect(bar.className).toMatch(/safe-area-inset-bottom/);
    // Summary on the start side, action on the end side (DOM order = reading order).
    expect(bar.textContent).toBe("PKR 500Join");
  });
});

describe("ActionCard", () => {
  it("is a card by default and the mobile bar below 1024px with mobileBar (one element)", () => {
    const card = renderUi(<ActionCard label="Join">CTA</ActionCard>);
    expect(screen.getByRole("region", { name: "Join" })).toHaveClass("rounded-card", "p-6");
    card.unmount();
    renderUi(
      <ActionCard label="Join" mobileBar>
        CTA
      </ActionCard>,
    );
    const el = screen.getByRole("region", { name: "Join" });
    expect(el).toHaveClass("fixed", "lg:static", "lg:rounded-card");
    expect(screen.getAllByText("CTA")).toHaveLength(1);
  });

  it("passes axe", async () => {
    const { container } = renderUi(
      <ActionCard label="Join" header={<p>PKR 500</p>} footer={<a href="#s">Share</a>}>
        <button type="button">Request to join</button>
      </ActionCard>,
    );
    await expectNoA11yViolations(container);
  });
});
