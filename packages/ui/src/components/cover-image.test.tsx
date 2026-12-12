import { act, fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { placeholderCover } from "../stories/fixtures";
import { expectNoA11yViolations, renderUi } from "../testing";
import { CategoryFallbackCover } from "./cover-fallback";
import { CoverImage } from "./cover-image";

const image = { ...placeholderCover(), srcSet: "/a-800.webp 800w, /a-1600.webp 1600w" };

describe("CoverImage", () => {
  it("renders the photo with width/height (no layout shift), srcSet and sizes", () => {
    const { container } = renderUi(
      <CoverImage image={image} sizes="100vw" className="aspect-[4/3]" />,
    );
    const img = container.querySelector("img")!;
    expect(img).toHaveAttribute("width", "800");
    expect(img).toHaveAttribute("height", "600");
    expect(img).toHaveAttribute("srcset", image.srcSet);
    expect(img).toHaveAttribute("sizes", "100vw");
    expect(img).toHaveAttribute("loading", "lazy");
  });

  it("shows the colour placeholder behind the photo", () => {
    const { container } = renderUi(<CoverImage image={image} color="#AABBCC" />);
    expect(
      (container.firstElementChild!.firstElementChild as HTMLElement).style.backgroundColor,
    ).toBe("rgb(170, 187, 204)");
  });

  it("priority: eager, high fetch priority, no fade", () => {
    const { container } = renderUi(<CoverImage image={image} priority />);
    const img = container.querySelector("img")!;
    expect(img).toHaveAttribute("loading", "eager");
    expect(img).toHaveAttribute("fetchpriority", "high");
    expect(img).not.toHaveClass("fade-image");
  });

  it("a photo still loading at hydration fades in when it loads", () => {
    const { container } = renderUi(<CoverImage image={image} />);
    const img = container.querySelector("img")!;
    // jsdom never loads images: `complete` is false, so it starts transparent.
    expect(img).toHaveClass("opacity-0");
    act(() => {
      fireEvent.load(img);
    });
    expect(img).toHaveClass("opacity-100", "fade-image");
  });

  it("falls back to the brand cover when there is no photo or it fails", () => {
    const none = renderUi(<CoverImage image={null} categorySlug="sports" />);
    expect(none.container.querySelector("[data-cover='fallback']")).toHaveClass("bg-cat-sports");
    none.unmount();
    const broken = renderUi(<CoverImage image={image} categorySlug="travel-trips" />);
    act(() => {
      fireEvent.error(broken.container.querySelector("img")!);
    });
    expect(broken.container.querySelector("img")).toBeNull();
    expect(broken.container.querySelector(".bg-cat-travel")).not.toBeNull();
  });

  it("overlays are rendered inside the frame", () => {
    const { getByText } = renderUi(
      <CoverImage image={image}>
        <span className="absolute start-3 top-3">Family</span>
      </CoverImage>,
    );
    expect(getByText("Family")).toBeInTheDocument();
  });

  it("passes axe (photo, fallback, Urdu)", async () => {
    const { container } = renderUi(
      <div>
        <CoverImage image={image} />
        <CoverImage image={null} categorySlug="sports" alt="Sports plan" />
      </div>,
    );
    await expectNoA11yViolations(container);
    const ur = renderUi(<CoverImage image={null} categorySlug="sports" />, { locale: "ur" });
    await expectNoA11yViolations(ur.container);
  });
});

describe("CategoryFallbackCover", () => {
  it.each([
    ["sports", "bg-cat-sports"],
    ["travel-trips", "bg-cat-travel"],
    ["tech-startups", "bg-cat-tech"],
    ["gaming-esports", "bg-cat-gaming"],
    ["bikes-cars", "bg-cat-bikes"],
    ["womens-circles", "bg-cat-womens"],
    ["unknown", "bg-sand"],
  ])("%s uses %s with an ink icon", (slug, tint) => {
    const { container } = renderUi(<CategoryFallbackCover categorySlug={slug} />);
    const root = container.querySelector("[data-cover='fallback']")!;
    expect(root).toHaveClass(tint, "text-ink");
    expect(root.querySelector("svg")).not.toBeNull();
  });

  it("is decorative unless labelled", () => {
    const plain = renderUi(<CategoryFallbackCover categorySlug="sports" />);
    expect(plain.container.firstElementChild!.firstElementChild).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    plain.unmount();
    const labelled = renderUi(<CategoryFallbackCover categorySlug="sports" label="Sports plan" />);
    expect(labelled.getByRole("img", { name: "Sports plan" })).toBeInTheDocument();
  });
});
