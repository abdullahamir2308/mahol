import type { Story } from "@ladle/react";
import { Bike, BookOpen, Coffee, Mountain } from "lucide-react";
import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { Frame, Group } from "../stories/frames";
import { longEn, longUr } from "../stories/fixtures";
import { ChipGroup, type ChipOption } from "./chip";

export default { title: "Components/Chip" };

const interests: ChipOption[] = [
  { value: "cycling", label: "Cycling", icon: <Bike className="size-4" /> },
  { value: "hiking", label: "Hiking", icon: <Mountain className="size-4" /> },
  { value: "books", label: "Book club", icon: <BookOpen className="size-4" /> },
  { value: "chai", label: "Chai meetups", icon: <Coffee className="size-4" /> },
  { value: "cricket", label: "Cricket" },
  { value: "badminton", label: "Badminton" },
];
const interestsUr: ChipOption[] = [
  { value: "cycling", label: "سائیکلنگ", icon: <Bike className="size-4" /> },
  { value: "hiking", label: "پہاڑی سیر", icon: <Mountain className="size-4" /> },
  { value: "books", label: "کتاب کلب", icon: <BookOpen className="size-4" /> },
  { value: "chai", label: "چائے کی نشست", icon: <Coffee className="size-4" /> },
  { value: "cricket", label: "کرکٹ" },
  { value: "badminton", label: "بیڈمنٹن" },
];

function Multi({
  options = interests,
  initial = [] as string[],
  ...rest
}: Partial<React.ComponentProps<typeof ChipGroup>> & { initial?: string[] }) {
  const [value, setValue] = useState<string[]>(initial);
  return (
    <ChipGroup
      label="Interests"
      options={options}
      value={value}
      onValueChange={setValue}
      {...rest}
    />
  );
}

export const Default: Story = () => (
  <Frame>
    <Group title="Multiple (onboarding interests)">
      <Multi initial={["cycling", "chai"]} />
    </Group>
    <Group title="Single, one scrolling line (discover filters)">
      <Multi label="Categories" selectionMode="single" layout="scroll" initial={["hiking"]} />
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Multi loading />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Multi options={[]} empty={<p className="text-base text-muted">No interests to show yet.</p>} />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Multi initial={["cycling"]} />
    <p role="alert" className="flex items-start gap-1.5 text-sm font-medium text-accent-text">
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      Pick at least 3 interests to continue.
    </p>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Multi label="دلچسپیاں" options={interestsUr} initial={["cycling", "chai"]} />
    <Multi
      label="زمرے"
      options={interestsUr}
      selectionMode="single"
      layout="scroll"
      initial={["hiking"]}
    />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Multi
      options={[
        { value: "long", label: longEn },
        { value: "x", label: "Short" },
      ]}
      initial={["long"]}
    />
    <Multi
      label="دلچسپیاں"
      options={[
        { value: "long", label: longUr },
        { value: "x", label: "مختصر" },
      ]}
      initial={["x"]}
    />
  </Frame>
);
