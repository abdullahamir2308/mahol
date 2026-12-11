import type { Story } from "@ladle/react";
import { useState } from "react";
import { Frame, Group } from "../stories/frames";
import { Skeleton, SkeletonGroup } from "./skeleton";
import { CostSplit } from "./cost-split";

export default { title: "Components/CostSplit" };

function Editable({
  initial,
  people,
  error,
}: {
  initial: number | null;
  people: number;
  error?: string;
}) {
  const [total, setTotal] = useState<number | null>(initial);
  return <CostSplit total={total} people={people} onTotalChange={setTotal} error={error} />;
}

export const Default: Story = () => (
  <Frame>
    <Group title="Read-only summary on the plan page">
      <CostSplit total={5000} people={10} />
    </Group>
    <Group title="Editable (host creating a plan): rounds up and says so">
      <Editable initial={1000} people={3} />
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <SkeletonGroup className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
      <Skeleton className="h-4 w-28" />
      <Skeleton className="h-9 w-48" />
      <Skeleton className="h-5 w-56" />
    </SkeletonGroup>
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Group title="No cost entered: the plan is free">
      <Editable initial={null} people={10} />
    </Group>
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Group title="No people to split between">
      <CostSplit total={5000} people={0} />
    </Group>
    <Group title="Field error from validation">
      <Editable initial={5000} people={10} error="Cost can not be negative." />
    </Group>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <CostSplit total={5000} people={10} />
    <Editable initial={1000} people={3} />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Group title="Large amounts">
      <CostSplit total={1234567890} people={7} />
    </Group>
  </Frame>
);
