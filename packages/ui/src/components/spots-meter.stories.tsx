import type { Story } from "@ladle/react";
import { Frame, Group } from "../stories/frames";
import { Skeleton } from "./skeleton";
import { SpotsMeter } from "./spots-meter";

export default { title: "Components/SpotsMeter" };

export const Default: Story = () => (
  <Frame>
    <Group title="filled: 7 of 10 filled">
      <SpotsMeter filled={7} total={10} />
    </Group>
    <Group title="left: plan card style">
      <SpotsMeter filled={7} total={10} labelMode="left" />
      <SpotsMeter filled={9} total={10} labelMode="left" />
    </Group>
    <Group title="Full: all dots filled, no open ring">
      <SpotsMeter filled={10} total={10} />
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <div role="status" aria-busy="true" className="flex items-center gap-2">
      <span className="sr-only">Loading</span>
      <Skeleton className="h-3 w-28 rounded-pill" />
      <Skeleton className="h-4 w-20" />
    </div>
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Group title="Nobody yet: every spot is an open orange ring">
      <SpotsMeter filled={0} total={8} />
    </Group>
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Group title="Bad data is clamped: 12 of 10 reads as Full, negative as 0">
      <SpotsMeter filled={12} total={10} />
      <SpotsMeter filled={-3} total={10} />
    </Group>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <SpotsMeter filled={7} total={10} />
    <SpotsMeter filled={7} total={10} labelMode="left" />
    <SpotsMeter filled={10} total={10} />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Group title="Capacity 50 scales to 12 dots; a single taken spot never reads as empty">
      <SpotsMeter filled={31} total={50} />
      <SpotsMeter filled={1} total={50} />
      <SpotsMeter filled={49} total={50} />
    </Group>
  </Frame>
);
