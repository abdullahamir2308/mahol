import type { Story } from "@ladle/react";
import { useState } from "react";
import { Frame, Urdu } from "../stories/frames";
import { longEn } from "../stories/fixtures";
import { CategoryRail } from "./category-rail";

export default { title: "Components/CategoryRail" };

const options = [
  { value: "sports", label: "Sports" },
  { value: "travel-trips", label: "Travel & trips" },
  { value: "tech-startups", label: "Tech & startups" },
  { value: "gaming-esports", label: "Gaming & esports" },
  { value: "bikes-cars", label: "Bikes & cars" },
  { value: "womens-circles", label: "Women's circles" },
];

function Interactive({ initial = null }: { initial?: string | null }) {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <CategoryRail label="Categories" options={options} value={value} onValueChange={setValue} />
  );
}

export const Default: Story = () => (
  <Frame>
    <Interactive />
    <Interactive initial="travel-trips" />
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <CategoryRail
      label="Categories"
      options={[]}
      value={null}
      onValueChange={() => undefined}
      loading
    />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <CategoryRail
      label="Categories"
      options={[]}
      value={null}
      onValueChange={() => undefined}
      empty={<p className="text-meta text-muted">No categories yet.</p>}
    />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <CategoryRail
      label="Categories"
      options={options}
      value="not-a-category"
      onValueChange={() => undefined}
    />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <CategoryRail
      label="زمرے"
      options={[
        { value: "sports", label: "کھیل" },
        { value: "travel-trips", label: "سفر اور ٹرپس" },
        { value: "tech-startups", label: "ٹیک اور اسٹارٹ اپس" },
      ]}
      value="sports"
      onValueChange={() => undefined}
    />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <CategoryRail
      label="Categories"
      options={[{ value: "sports", label: longEn }, ...options]}
      value={null}
      onValueChange={() => undefined}
    />
    <Urdu>
      <CategoryRail
        label="زمرے"
        options={[{ value: "sports", label: "کھیل" }]}
        value={null}
        onValueChange={() => undefined}
      />
    </Urdu>
  </Frame>
);
