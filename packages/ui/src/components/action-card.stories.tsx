import type { Story } from "@ladle/react";
import { Share2 } from "lucide-react";
import { Frame, Group, Urdu } from "../stories/frames";
import { longEn } from "../stories/fixtures";
import { ActionCard, StickyActionBar } from "./action-card";
import { buttonClassName } from "./button-styles";
import { IconButton } from "./icon-button";
import { SpotsMeter } from "./spots-meter";

export default { title: "Components/ActionCard" };

const summary = (
  <>
    <span className="text-body font-semibold num">PKR 500 per person</span>
    <SpotsMeter filled={7} total={10} labelMode="left" tone="accent" hideDots />
  </>
);
const cta = (
  <a href="/sign-in" className={buttonClassName({ size: "lg" })}>
    Request to join
  </a>
);
const share = <IconButton label="Share" icon={<Share2 className="size-5" />} variant="secondary" />;

export const Default: Story = () => (
  <Frame>
    <ActionCard
      label="Join this plan"
      header={
        <>
          <span className="text-heading num">PKR 500 per person</span>
          <SpotsMeter filled={7} total={10} size="lg" />
        </>
      }
      footer={
        <a href="#share" className="text-meta text-accent-text underline">
          Share on WhatsApp
        </a>
      }
    >
      <a href="/sign-in" className={buttonClassName({ size: "lg", fullWidth: true })}>
        Request to join
      </a>
    </ActionCard>
    <Group title="Mobile bar (fixed to the bottom of the viewport)">
      <div className="h-24" />
    </Group>
    <StickyActionBar label="Join this plan" summary={summary} action={cta} extra={share} />
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <ActionCard loading>{null}</ActionCard>
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <ActionCard label="Join this plan">
      <p className="text-body text-muted">You&apos;re hosting this plan.</p>
    </ActionCard>
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <ActionCard label="Join this plan" header={summary}>
      {cta}
      <p role="alert" className="text-meta font-medium text-accent-text">
        Something went wrong. Try again.
      </p>
    </ActionCard>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <StickyActionBar
      label="پلان میں شامل ہوں"
      summary={<span className="text-body font-semibold">فی کس PKR 500</span>}
      action={
        <a href="/sign-in" className={buttonClassName({ size: "lg" })}>
          شامل ہوں
        </a>
      }
      extra={share}
    />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <ActionCard label="Join this plan" header={<span className="text-body">{longEn}</span>}>
      <a href="/sign-in" className={buttonClassName({ size: "lg", fullWidth: true })}>
        {longEn}
      </a>
    </ActionCard>
    <Urdu>
      <ActionCard label="شامل ہوں">
        <p className="text-body">آپ اس پلان کے میزبان ہیں۔</p>
      </ActionCard>
    </Urdu>
  </Frame>
);
