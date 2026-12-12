import type { Story } from "@ladle/react";
import { Ban, Sparkles } from "lucide-react";
import { Frame, Group, Urdu } from "../stories/frames";
import { longEn, longUr } from "../stories/fixtures";
import { AudienceBadge, Badge, VerifiedBadge } from "./badge";
import { Skeleton } from "./skeleton";

export default { title: "Components/Badge" };

export const Default: Story = () => (
  <Frame>
    <Group title="Audience (icon + words, never colour alone)">
      <div className="flex flex-wrap gap-2">
        <AudienceBadge audience="women_only" />
        <AudienceBadge audience="men_only" />
        <AudienceBadge audience="family" />
        <AudienceBadge audience="open" />
      </div>
    </Group>
    <Group title="Verified and category">
      <div className="flex flex-wrap gap-2">
        <VerifiedBadge />
        <Badge tone="outline">Sports</Badge>
        <Badge>Book club</Badge>
        <Badge tone="accent" icon={<Sparkles className="size-4" />}>
          New
        </Badge>
      </div>
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <div role="status" aria-busy="true" className="flex gap-2">
      <span className="sr-only">Loading</span>
      <Skeleton className="h-7 w-24 rounded-pill" />
      <Skeleton className="h-7 w-16 rounded-pill" />
    </div>
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Group title="No tags: nothing is rendered, the row collapses">
      <div className="flex min-h-0 flex-wrap gap-2" />
    </Group>
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Group title="Status that needs attention (icon + words)">
      <div className="flex flex-wrap gap-2">
        <Badge tone="accent" icon={<Ban className="size-4" />}>
          Cancelled
        </Badge>
      </div>
    </Group>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <div className="flex flex-wrap gap-2">
      <AudienceBadge audience="women_only" />
      <AudienceBadge audience="family" />
      <AudienceBadge audience="men_only" />
      <VerifiedBadge />
      <Badge tone="outline">کھیل</Badge>
    </div>
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <div className="flex flex-col items-start gap-2">
      <Badge tone="outline">{longEn}</Badge>
      <Badge icon={<Sparkles className="size-4" />}>{longEn}</Badge>
      <Urdu className="w-full">
        <Badge tone="outline">{longUr}</Badge>
      </Urdu>
    </div>
  </Frame>
);
