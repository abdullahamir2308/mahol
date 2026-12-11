import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { AudienceBadge, Badge, VerifiedBadge, type Audience } from "./badge";

describe("Badge", () => {
  it("renders text and hides its icon from assistive tech", () => {
    renderUi(
      <Badge icon={<svg data-testid="i" />} tone="accent">
        New
      </Badge>,
    );
    expect(screen.getByText("New")).toBeInTheDocument();
    expect(screen.getByTestId("i").closest("[aria-hidden='true']")).not.toBeNull();
  });

  it("accent tone uses accent-text on accent-tint (never the bright accent for text)", () => {
    renderUi(<Badge tone="accent">X</Badge>);
    const el = screen.getByText("X").parentElement!;
    expect(el).toHaveClass("bg-accent-tint", "text-accent-text");
  });

  it("truncates long text instead of overflowing", () => {
    renderUi(<Badge>{"long ".repeat(50)}</Badge>);
    expect(screen.getByText(/long/).parentElement).toHaveClass("max-w-full");
    expect(screen.getByText(/long/)).toHaveClass("truncate");
  });
});

describe("AudienceBadge", () => {
  const cases: [Audience, string, string][] = [
    ["women_only", "Women only", "صرف خواتین"],
    ["men_only", "Men only", "صرف مرد"],
    ["family", "Family", "فیملی"],
    ["open", "Open to all", "سب کے لیے"],
  ];

  it.each(cases)("%s reads %j in English and %j in Urdu, with an icon", (audience, en, ur) => {
    const first = renderUi(<AudienceBadge audience={audience} />);
    expect(screen.getByText(en)).toBeInTheDocument();
    expect(first.container.querySelector("svg")).not.toBeNull(); // meaning is never colour alone
    first.unmount();
    renderUi(<AudienceBadge audience={audience} />, { locale: "ur" });
    expect(screen.getByText(ur)).toBeInTheDocument();
  });

  it("passes axe for every audience in both languages", async () => {
    for (const locale of ["en", "ur"] as const) {
      const { container, unmount } = renderUi(
        <div>
          {cases.map(([a]) => (
            <AudienceBadge key={a} audience={a} />
          ))}
          <VerifiedBadge />
        </div>,
        { locale },
      );
      await expectNoA11yViolations(container);
      unmount();
    }
  });
});

describe("VerifiedBadge", () => {
  it("says Verified", () => {
    renderUi(<VerifiedBadge />);
    expect(screen.getByText("Verified")).toBeInTheDocument();
  });
});
