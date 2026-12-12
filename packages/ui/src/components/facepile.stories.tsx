import type { Story } from "@ladle/react";
import { Frame, Group, Urdu } from "../stories/frames";
import { peopleEn, peopleUr } from "../stories/fixtures";
import { Facepile } from "./facepile";

export default { title: "Components/Facepile" };

export const Default: Story = () => (
  <Frame>
    <Facepile people={peopleEn} total={9} />
    <Group title="Two people">
      <Facepile people={peopleEn.slice(0, 2)} />
    </Group>
    <Group title="Small, no names line">
      <Facepile people={peopleEn} size="sm" showNames={false} />
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Facepile people={[]} loading />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Facepile people={[]} total={0} />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Group title="Profiles hidden from this viewer (count only)">
      <Facepile people={[]} total={4} />
    </Group>
    <Group title="One visible of five">
      <Facepile people={peopleEn.slice(0, 1)} total={5} />
    </Group>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Facepile people={peopleUr} total={9} />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Facepile
      people={[
        { id: "a", name: "Muhammad Abdul Rehman" },
        { id: "b", name: "Syeda Fatima Zahra" },
      ]}
      total={48}
    />
    <Urdu>
      <Facepile people={peopleUr} total={120} />
    </Urdu>
  </Frame>
);
