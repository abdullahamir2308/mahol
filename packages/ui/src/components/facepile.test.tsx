import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { peopleEn, peopleUr } from "../stories/fixtures";
import { expectNoA11yViolations, renderUi } from "../testing";
import { Facepile } from "./facepile";

describe("Facepile", () => {
  it("shows at most 5 avatars plus +N and a first-names line", () => {
    const { container } = renderUi(<Facepile people={peopleEn} total={9} />);
    expect(container.querySelectorAll("[aria-hidden='true'].rounded-pill.bg-sand")).toHaveLength(5);
    expect(screen.getByText("+4")).toBeInTheDocument();
    expect(screen.getByText("Maryam, Ali and 7 others")).toBeInTheDocument();
  });

  it("announces once: the avatar row is the accessible content, the names line is hidden", () => {
    renderUi(<Facepile people={peopleEn.slice(0, 3)} />);
    expect(
      screen.getByRole("img", { name: /3 people going: Maryam, Ali, and Sana/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("Maryam, Ali and 1 other")).toHaveAttribute("aria-hidden", "true");
  });

  it("handles one, two, one-visible-of-many and hidden profiles", () => {
    const one = renderUi(<Facepile people={peopleEn.slice(0, 1)} />);
    expect(screen.getByText("Maryam")).toBeInTheDocument();
    one.unmount();
    const two = renderUi(<Facepile people={peopleEn.slice(0, 2)} />);
    expect(screen.getByText("Maryam and Ali")).toBeInTheDocument();
    two.unmount();
    const partial = renderUi(<Facepile people={peopleEn.slice(0, 1)} total={5} />);
    expect(screen.getByText("Maryam and 4 others")).toBeInTheDocument();
    partial.unmount();
    renderUi(<Facepile people={[]} total={4} />);
    expect(screen.getByText("4 people")).toBeInTheDocument();
  });

  it("Urdu names line", () => {
    renderUi(<Facepile people={peopleUr} total={9} />, { locale: "ur" });
    expect(screen.getByText(/مریم، علی اور/)).toBeInTheDocument();
  });

  it("passes axe", async () => {
    const { container } = renderUi(<Facepile people={peopleEn} total={9} />);
    await expectNoA11yViolations(container);
  });
});
