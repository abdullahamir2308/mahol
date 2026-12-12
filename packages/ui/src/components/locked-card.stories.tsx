import type { Story } from "@ladle/react";
import { EyeOff } from "lucide-react";
import { Frame, Urdu } from "../stories/frames";
import { longEn, longUr } from "../stories/fixtures";
import { buttonClassName } from "./button-styles";
import { CategoryFallbackCover } from "./cover-fallback";
import { LockedCard } from "./locked-card";

export default { title: "Components/LockedCard" };

export const Default: Story = () => (
  <Frame>
    <LockedCard
      title="The exact meeting point is shared with people who are going."
      action={
        <a href="/sign-in" className={buttonClassName({ variant: "secondary" })}>
          Sign in to join
        </a>
      }
    />
    <div className="flex flex-col gap-4">
      <div className="aspect-[4/3] overflow-hidden rounded-hero">
        <CategoryFallbackCover />
      </div>
      <LockedCard
        variant="page"
        headingLevel={1}
        title="A plan for women. Sign in to see it."
        action={
          <a href="/sign-in" className={buttonClassName()}>
            Sign in
          </a>
        }
      />
    </div>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <LockedCard title="" loading />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <LockedCard icon={<EyeOff className="size-5" />} title="This profile is private." />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <LockedCard
      variant="page"
      title="This plan isn't available"
      description="It may have been removed, or it isn't open to you."
      action={
        <a href="/discover" className={buttonClassName()}>
          Find other plans
        </a>
      }
    />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <LockedCard title="ملنے کی جگہ صرف شامل ہونے والوں کو دکھائی جاتی ہے۔" />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <LockedCard title={longEn} description={longEn} />
    <Urdu>
      <LockedCard variant="page" title={longUr} />
    </Urdu>
  </Frame>
);
