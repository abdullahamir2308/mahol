import type { Story } from "@ladle/react";
import { useState } from "react";
import { Frame, Urdu } from "../stories/frames";
import { longEn, longUr, STARTS_AT } from "../stories/fixtures";
import { DateTimePicker } from "./date-time-picker";

export default { title: "Components/DateTimePicker" };

function Controlled(
  props: Partial<React.ComponentProps<typeof DateTimePicker>> & { initial?: string | null },
) {
  const { initial = null, ...rest } = props;
  const [value, setValue] = useState<string | null>(initial);
  return <DateTimePicker label="Starts" value={value} onValueChange={setValue} {...rest} />;
}

export const Default: Story = () => (
  <Frame>
    <Controlled initial={STARTS_AT} hint="Times are in Pakistan time." />
    <Controlled label="Ends (multi-day plans)" mode="date" initial="2026-12-22" optional />
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Controlled initial={STARTS_AT} loading />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Controlled initial={null} />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Controlled initial="2026-12-01T13:00:00.000Z" required error="Choose a time in the future." />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Controlled label="آغاز" initial={STARTS_AT} hint="وقت پاکستانی وقت میں ہیں۔" />
    <Controlled label="اختتام (کئی دن کے پلان)" mode="date" initial="2026-12-22" optional />
    <Controlled label="آغاز" initial="2026-12-01T13:00:00.000Z" error="آنے والا وقت چنیں۔" />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Controlled label={longEn} initial={STARTS_AT} hint={longEn} error={longEn} />
    <Urdu>
      <Controlled label={longUr} initial={STARTS_AT} hint={longUr} />
    </Urdu>
  </Frame>
);
