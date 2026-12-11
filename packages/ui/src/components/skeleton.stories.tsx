import type { Story } from "@ladle/react";
import { Frame, Group } from "../stories/frames";
import { longEn } from "../stories/fixtures";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { PlanCardSkeleton } from "./plan-card";
import { Skeleton, SkeletonGroup, SkeletonText } from "./skeleton";

export default { title: "Components/Skeleton" };

export const Default: Story = () => (
  <Frame>
    <Group title="Blocks and text lines (sand, gentle pulse, static under reduced motion)">
      <SkeletonGroup className="flex flex-col gap-3">
        <Skeleton className="h-6 w-2/3" />
        <SkeletonText lines={3} />
        <Skeleton className="h-11 w-full rounded-pill" />
      </SkeletonGroup>
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Group title="A list of plan card skeletons announces Loading once">
      <PlanCardSkeleton />
      <PlanCardSkeleton withImage />
    </Group>
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Group title="Loading finished with no results: swap the skeleton for an empty state">
      <EmptyState title="No plans yet" description="Check back soon." headingLevel={3} />
    </Group>
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Group title="Loading failed: swap the skeleton for an error state">
      <ErrorState onRetry={() => undefined} />
    </Group>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <PlanCardSkeleton withImage />
    <SkeletonGroup>
      <SkeletonText lines={3} />
    </SkeletonGroup>
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Group title="Custom accessible label for the loading region">
      <SkeletonGroup label={longEn}>
        <SkeletonText lines={5} />
      </SkeletonGroup>
    </Group>
  </Frame>
);
