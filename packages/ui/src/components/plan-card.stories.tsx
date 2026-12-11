import type { Story } from "@ladle/react";
import { Frame, Group, Urdu } from "../stories/frames";
import { longEn, longUr, planEn, planUr, PLACEHOLDER_IMAGE } from "../stories/fixtures";
import { buttonClassName } from "./button-styles";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { PlanCard, PlanCardSkeleton } from "./plan-card";

export default { title: "Components/PlanCard" };

export const Default: Story = () => (
  <Frame>
    <PlanCard {...planEn} />
    <PlanCard
      {...planEn}
      title="Women-only book club at the library cafe"
      audience="women_only"
      categoryLabel="Books"
      imageUrl={PLACEHOLDER_IMAGE}
      filled={4}
      costPerPerson={0}
      area="Model Town"
      city="Lahore"
    />
  </Frame>
);

export const Variants: Story = () => (
  <Frame>
    <Group title="Family, full">
      <PlanCard {...planEn} audience="family" filled={10} status="full" />
    </Group>
    <Group title="Cancelled">
      <PlanCard {...planEn} status="cancelled" />
    </Group>
    <Group title="Past">
      <PlanCard {...planEn} status="past" going={[]} />
    </Group>
    <Group title="No host, no going list, free">
      <PlanCard
        {...planEn}
        hostFirstName={undefined}
        going={undefined}
        costPerPerson={0}
        filled={0}
      />
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <PlanCardSkeleton />
    <PlanCardSkeleton withImage />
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
    <ErrorState onRetry={() => undefined} />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <PlanCard {...planUr} />
    <PlanCard
      {...planUr}
      audience="women_only"
      title="خواتین کا کتاب کلب"
      imageUrl={PLACEHOLDER_IMAGE}
      filled={4}
      costPerPerson={0}
    />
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
      hostFirstName="Muhammad Abdul Rehman"
      costPerPerson={1234567}
    />
    <Urdu>
      <PlanCard {...planUr} title={longUr} area={longUr} costPerPerson={1234567} />
    </Urdu>
  </Frame>
);
