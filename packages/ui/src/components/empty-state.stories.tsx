import type { Story } from "@ladle/react";
import { CalendarPlus } from "lucide-react";
import { Frame, Urdu } from "../stories/frames";
import { longEn, longUr } from "../stories/fixtures";
import { Button } from "./button";
import { buttonClassName } from "./button-styles";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { Skeleton, SkeletonGroup } from "./skeleton";

export default { title: "Components/EmptyState" };

export const Default: Story = () => (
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

export const Loading: Story = () => (
  <Frame>
    <SkeletonGroup className="flex flex-col items-center gap-4 px-6 py-12">
      <Skeleton className="size-14 rounded-pill" />
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-4 w-64" />
    </SkeletonGroup>
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <EmptyState title="Nothing new" />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <ErrorState onRetry={() => undefined} />
    <EmptyState
      tone="error"
      title="This plan is not available"
      description="It may have been cancelled or is not open to you."
      action={<Button variant="secondary">Back to discover</Button>}
    />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <EmptyState
      title="یہاں ابھی کوئی پلان نہیں"
      description="آپ کے شہر کے پلان جلد یہاں نظر آئیں گے۔ پہلا پلان آپ بنائیں۔"
      action={
        <Button startIcon={<CalendarPlus className="size-5" />}>پہلا پلان بنائیں</Button>
      }
    />
    <ErrorState onRetry={() => undefined} />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <EmptyState title={longEn} description={longEn} action={<Button>{longEn}</Button>} />
    <Urdu>
      <EmptyState title={longUr} description={longUr} />
    </Urdu>
  </Frame>
);
