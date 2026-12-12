import type { Story } from "@ladle/react";
import { Frame, Group } from "../stories/frames";
import { peopleEn, peopleUr, PLACEHOLDER_IMAGE } from "../stories/fixtures";
import { AvatarStack } from "./avatar-stack";
import { Skeleton } from "./skeleton";

export default { title: "Components/AvatarStack" };

export const Default: Story = () => (
  <Frame>
    <Group title="Initials when there is no photo; +N overflow">
      <AvatarStack people={peopleEn} />
    </Group>
    <Group title="Small, three people">
      <AvatarStack people={peopleEn.slice(0, 3)} size="sm" />
    </Group>
    <Group title="With photos (placeholder block)">
      <AvatarStack
        people={peopleEn.slice(0, 3).map((p) => ({ ...p, photoUrl: PLACEHOLDER_IMAGE }))}
      />
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <div role="status" aria-busy="true" className="flex">
      <span className="sr-only">Loading</span>
      {[0, 1, 2].map((i) => (
        <Skeleton
          key={i}
          className={`size-9 rounded-pill ring-2 ring-surface ${i > 0 ? "-ms-2" : ""}`}
        />
      ))}
    </div>
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Group title="Nobody has joined yet: an open ring">
      <AvatarStack people={[]} />
    </Group>
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Group title="Photos that fail to load fall back to the initial underneath">
      <AvatarStack
        people={peopleEn
          .slice(0, 3)
          .map((p) => ({ ...p, photoUrl: "https://invalid.invalid/missing.jpg" }))}
      />
    </Group>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <AvatarStack people={peopleUr} />
    <AvatarStack people={peopleUr.slice(0, 2)} size="sm" />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Group title="128 going, only 3 loaded: +125 chip and a long accessible label">
      <AvatarStack
        people={[
          { id: "a", name: "Muhammad Abdul Rehman Siddiqui" },
          { id: "b", name: "Syeda Fatima Zahra Naqvi" },
          { id: "c", name: "Ch" },
        ]}
        total={128}
      />
    </Group>
  </Frame>
);
