import type { Story } from "@ladle/react";
import { Frame, Group, Urdu } from "../stories/frames";
import {
  longEn,
  longUr,
  placeholderCover,
  planEn,
  planUr,
  BROKEN_COVER,
} from "../stories/fixtures";
import { buttonClassName } from "./button-styles";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { PlanCard, PlanCardSkeleton } from "./plan-card";

export default { title: "Components/PlanCard" };

const cover = placeholderCover();

export const Default: Story = () => (
  <Frame>
    <PlanCard {...planEn} categorySlug="sports" cover={cover} coverColor="#C9BBA6" />
    <PlanCard
      {...planEn}
      title="Women-only book club at the library cafe"
      audience="women_only"
      categoryLabel="Women's circles"
      categorySlug="womens-circles"
      filled={4}
      costPerPerson={0}
      area="Model Town"
      city="Lahore"
    />
  </Frame>
);

export const Row: Story = () => (
  <Frame>
    <PlanCard
      {...planEn}
      variant="row"
      categorySlug="sports"
      cover={cover}
      statusPill={{ label: "Hosting", tone: "ink" }}
      actions={
        <a href="/plans/demo/requests" className={buttonClassName({ variant: "secondary" })}>
          Manage requests
        </a>
      }
    />
    <PlanCard
      {...planEn}
      variant="row"
      categorySlug="travel-trips"
      statusPill={{ label: "Requested", tone: "accent" }}
    />
    <PlanCard {...planEn} variant="row" status="past" statusPill={{ label: "Past" }} />
  </Frame>
);

export const Variants: Story = () => (
  <Frame>
    <Group title="Family, full">
      <PlanCard {...planEn} audience="family" filled={10} status="full" cover={cover} />
    </Group>
    <Group title="Cancelled">
      <PlanCard {...planEn} status="cancelled" categorySlug="bikes-cars" />
    </Group>
    <Group title="Past">
      <PlanCard {...planEn} status="past" going={[]} categorySlug="gaming-esports" />
    </Group>
    <Group title="Nobody yet, free">
      <PlanCard
        {...planEn}
        going={undefined}
        costPerPerson={0}
        filled={0}
        categorySlug="tech-startups"
      />
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <PlanCardSkeleton />
    <PlanCardSkeleton variant="row" />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <EmptyState
      title="No plans here yet"
      description="Plans in your city will show up here soon. Be the first to host one."
      action={
        <a href="/create" className={buttonClassName()}>
          Host the first plan
        </a>
      }
    />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Group title="Photo fails: brand fallback">
      <PlanCard {...planEn} categorySlug="sports" cover={BROKEN_COVER} />
    </Group>
    <ErrorState onRetry={() => undefined} />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <PlanCard {...planUr} categorySlug="sports" cover={cover} />
    <PlanCard
      {...planUr}
      audience="women_only"
      title="خواتین کا کتاب کلب"
      categorySlug="womens-circles"
      filled={4}
      costPerPerson={0}
    />
    <PlanCard {...planUr} variant="row" statusPill={{ label: "میزبان", tone: "ink" }} />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <PlanCard
      {...planEn}
      title={longEn}
      area={longEn}
      city="Rawalpindi"
      categoryLabel="Food and drink"
      costPerPerson={1234567}
      cover={cover}
    />
    <PlanCard {...planEn} variant="row" title={longEn} area={longEn} />
    <Urdu>
      <PlanCard {...planUr} title={longUr} area={longUr} costPerPerson={1234567} />
    </Urdu>
  </Frame>
);
