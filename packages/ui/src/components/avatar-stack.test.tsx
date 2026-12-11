import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { peopleEn, peopleUr } from "../stories/fixtures";
import { expectNoA11yViolations, renderUi } from "../testing";
import { Avatar, AvatarStack } from "./avatar-stack";

describe("AvatarStack", () => {
  it("shows initials when there is no photo", () => {
    const { container } = renderUi(<AvatarStack people={peopleEn.slice(0, 3)} />);
    expect(container.textContent).toBe("MAS");
  });

  it("shows +N for people beyond max", () => {
    renderUi(<AvatarStack people={peopleEn} max={4} />);
    expect(screen.getByText("+2")).toBeInTheDocument();
  });

  it("the +N chip is left-to-right and positioned so it paints above the avatars (regression from the RTL screenshot)", () => {
    const { container } = renderUi(<AvatarStack people={peopleEn} max={4} />, { locale: "ur" });
    const chip = screen.getByText("+2");
    expect(chip).toHaveAttribute("dir", "ltr");
    expect(chip).toHaveClass("relative");
    expect(container.querySelectorAll(".relative").length).toBeGreaterThan(4);
  });

  it("uses `total` when more people are going than were loaded", () => {
    renderUi(<AvatarStack people={peopleEn.slice(0, 3)} total={128} max={3} />);
    expect(screen.getByText("+125")).toBeInTheDocument();
  });

  it("is announced once with a count and the first names", () => {
    renderUi(<AvatarStack people={peopleEn.slice(0, 3)} />);
    expect(
      screen.getByRole("img", { name: "3 people going: Maryam, Ali, and Sana" }),
    ).toBeInTheDocument();
  });

  it("singular and zero counts", () => {
    const first = renderUi(<AvatarStack people={peopleEn.slice(0, 1)} />);
    expect(screen.getByRole("img", { name: /1 person going/ })).toBeInTheDocument();
    first.unmount();
    renderUi(<AvatarStack people={[]} />);
    expect(screen.getByRole("img", { name: "Nobody has joined yet" })).toBeInTheDocument();
  });

  it("zero people draws the open ring", () => {
    const { container } = renderUi(<AvatarStack people={[]} />);
    expect(container.querySelector(".border-accent")).not.toBeNull();
  });

  it("overlaps avatars with a logical negative margin (works in RTL)", () => {
    const { container } = renderUi(<AvatarStack people={peopleEn.slice(0, 3)} />);
    const overlapping = container.querySelectorAll(".-ms-2");
    expect(overlapping).toHaveLength(2);
    expect(container.innerHTML).not.toMatch(/-ml-|-mr-/);
  });

  it("photos are lazy and decorative, with the initial underneath as fallback", () => {
    const { container } = renderUi(
      <AvatarStack people={[{ id: "1", name: "Ali", photoUrl: "https://example.test/a.jpg" }]} />,
    );
    const img = container.querySelector("img")!;
    expect(img).toHaveAttribute("loading", "lazy");
    expect(img).toHaveAttribute("alt", "");
    expect(container.textContent).toContain("A");
  });

  it("handles Urdu names and the Urdu summary", () => {
    renderUi(<AvatarStack people={peopleUr.slice(0, 2)} />, { locale: "ur" });
    expect(screen.getByRole("img")).toHaveAccessibleName(/2 لوگ جا رہے ہیں/);
    expect(screen.getByRole("img").textContent).toBe("مع");
  });

  it("passes axe", async () => {
    const { container } = renderUi(
      <div>
        <AvatarStack people={peopleEn} />
        <AvatarStack people={[]} />
      </div>,
    );
    await expectNoA11yViolations(container);
  });
});

describe("Avatar", () => {
  it("is decorative", () => {
    const { container } = renderUi(<Avatar person={{ name: "Ali" }} />);
    expect(container.querySelector("span")).toHaveAttribute("aria-hidden", "true");
  });
});
