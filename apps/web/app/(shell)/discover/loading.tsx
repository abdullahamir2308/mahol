import { PlanCardSkeleton, Skeleton, SkeletonGroup } from "@mahol/ui";

/** Shown while the Discover page itself loads (before the filters can paint). */
export default function DiscoverLoading() {
  return (
    <div className="flex flex-col gap-4">
      <SkeletonGroup className="flex flex-col gap-4 py-2">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-full" />
      </SkeletonGroup>
      <PlanCardSkeleton />
      <PlanCardSkeleton />
    </div>
  );
}
