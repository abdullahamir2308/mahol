import type { Story } from "@ladle/react";
import { DotMotif } from "../brand/dot-motif";
import { Mark } from "../brand/mark";
import { LoadingDots } from "../components/loading-dots";
import { Frame, Group } from "./frames";

export default { title: "Brand/Mark and loader" };

export const Default: Story = () => (
  <Frame>
    <Group title="Mark at 24, 28, 56 and 96px (dots follow text colour; only the ring is orange)">
      <div className="flex items-end gap-4">
        <Mark size={24} label="Mahol" />
        <Mark size={28} label="Mahol" />
        <Mark size={56} label="Mahol" />
        <Mark size={96} label="Mahol" />
      </div>
    </Group>
    <Group title="Dark surface (dark.canvas) with cream dots">
      <div className="flex justify-center rounded-card bg-ink p-6 text-canvas">
        <Mark size={72} label="Mahol" />
      </div>
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Group title="Six-dot loader: dots fade in sequence; static under prefers-reduced-motion">
      <div className="flex items-center gap-6">
        <LoadingDots size={24} />
        <LoadingDots size={40} />
        <LoadingDots size={64} />
      </div>
    </Group>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <div className="flex items-center gap-3">
      <Mark size={28} />
      <span className="text-xl font-bold">ماحول</span>
    </div>
    <LoadingDots size={40} />
  </Frame>
);

export const HowItWorks: Story = () => (
  <Frame>
    <Group title="Dot motifs for How it works: find a plan, request a spot, show up">
      <div className="flex items-end gap-6">
        <DotMotif step="find" />
        <DotMotif step="request" />
        <DotMotif step="show" />
      </div>
    </Group>
  </Frame>
);
