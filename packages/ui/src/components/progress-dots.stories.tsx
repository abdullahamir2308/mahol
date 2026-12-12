import type { Story } from "@ladle/react";
import { Frame, Group, Urdu } from "../stories/frames";
import { ProgressDots } from "./progress-dots";

export default { title: "Components/ProgressDots" };

const steps = ["Cover & title", "When & where", "Spots & cost", "Who can join", "Review"];

export const Default: Story = () => (
  <Frame>
    <Group title="Step 1">
      <ProgressDots label="Steps" steps={steps} current={0} />
    </Group>
    <Group title="Step 3, with name">
      <ProgressDots label="Steps" steps={steps} current={2} showName />
    </Group>
    <Group title="Last step">
      <ProgressDots label="Steps" steps={steps} current={4} />
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <ProgressDots label="Steps" steps={steps} current={0} loading />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <ProgressDots label="Steps" steps={[]} current={0} />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Group title="Out-of-range index is clamped">
      <ProgressDots label="Steps" steps={steps} current={9} />
    </Group>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <ProgressDots
      label="مراحل"
      steps={["کور اور عنوان", "کب اور کہاں", "جگہیں اور خرچ", "کون شامل ہو سکتا ہے", "جائزہ"]}
      current={1}
      showName
    />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <ProgressDots
      label="Steps"
      steps={Array.from({ length: 9 }, (_, i) => `A very long step name number ${i + 1}`)}
      current={4}
      showName
    />
    <Urdu>
      <ProgressDots label="مراحل" steps={["ایک", "دو", "تین"]} current={2} />
    </Urdu>
  </Frame>
);
