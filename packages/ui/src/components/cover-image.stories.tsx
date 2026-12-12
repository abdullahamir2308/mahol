import type { Story } from "@ladle/react";
import { Frame, Group, Urdu } from "../stories/frames";
import { BROKEN_COVER, placeholderCover } from "../stories/fixtures";
import { CoverImage } from "./cover-image";
import { CategoryFallbackCover } from "./cover-fallback";
import { Skeleton } from "./skeleton";

export default { title: "Components/CoverImage" };

const slugs = [
  "sports",
  "travel-trips",
  "tech-startups",
  "gaming-esports",
  "bikes-cars",
  "womens-circles",
];

export const Default: Story = () => (
  <Frame>
    <CoverImage
      image={placeholderCover()}
      color="#C9BBA6"
      categorySlug="sports"
      className="aspect-[4/3] rounded-card"
    />
    <Group title="Hero (priority, 24px radius)">
      <CoverImage
        image={placeholderCover("#A9B8A2", "#93A48C")}
        priority
        className="aspect-[4/3] rounded-hero"
      />
    </Group>
  </Frame>
);

export const Fallbacks: Story = () => (
  <Frame>
    <div className="grid grid-cols-2 gap-3">
      {slugs.map((slug) => (
        <div key={slug} className="aspect-[4/3] overflow-hidden rounded-card">
          <CategoryFallbackCover categorySlug={slug} />
        </div>
      ))}
    </div>
    <Group title="Thumbnail (64px)">
      <div className="size-16 overflow-hidden rounded-thumb">
        <CategoryFallbackCover categorySlug="gaming-esports" size="sm" />
      </div>
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Skeleton className="aspect-[4/3] w-full rounded-card" />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <CoverImage image={null} categorySlug="travel-trips" className="aspect-[4/3] rounded-card" />
    <CoverImage image={null} className="aspect-[4/3] rounded-card" />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <CoverImage
      image={BROKEN_COVER}
      color="#C9BBA6"
      categorySlug="womens-circles"
      className="aspect-[4/3] rounded-card"
    />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <CoverImage image={placeholderCover()} className="aspect-[4/3] rounded-card">
      <span className="absolute start-3 top-3 rounded-pill bg-canvas px-2.5 py-1 text-caption">
        فیملی
      </span>
    </CoverImage>
    <div className="aspect-[4/3] overflow-hidden rounded-card">
      <CategoryFallbackCover categorySlug="bikes-cars" />
    </div>
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <div className="aspect-[4/3] overflow-hidden rounded-card">
      <CategoryFallbackCover
        categorySlug="tech-startups"
        label="Founders' chai and demo night with a very long accessible description"
      />
    </div>
    <Urdu>
      <CoverImage
        image={null}
        categorySlug="sports"
        alt="کھیل"
        className="aspect-[4/3] rounded-card"
      />
    </Urdu>
  </Frame>
);
