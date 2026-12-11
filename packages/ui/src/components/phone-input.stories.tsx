import type { Story } from "@ladle/react";
import { useState } from "react";
import { Frame, Urdu } from "../stories/frames";
import { longEn, longUr } from "../stories/fixtures";
import { PhoneInput } from "./phone-input";

export default { title: "Components/PhoneInput" };

function Controlled(
  props: Partial<React.ComponentProps<typeof PhoneInput>> & { initial?: string },
) {
  const { initial = "", ...rest } = props;
  const [value, setValue] = useState(initial);
  return <PhoneInput label="Mobile number" value={value} onValueChange={setValue} {...rest} />;
}

export const Default: Story = () => (
  <Frame>
    <Controlled initial="3001234567" hint="We will text you a 6-digit code." />
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Controlled initial="3001234567" loading hint="Sending code" />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Controlled
      initial=""
      placeholder="300 1234567"
      hint="Paste a number in any format: +92, 0300 or 300."
    />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Controlled
      initial="2001234"
      error="Enter a valid Pakistani mobile number, for example 300 1234567."
    />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Controlled
      label="موبائل نمبر"
      initial="3001234567"
      hint="ہم آپ کو 6 ہندسوں کا کوڈ بھیجیں گے۔"
    />
    <Controlled
      label="موبائل نمبر"
      initial="2001234"
      error="درست پاکستانی موبائل نمبر لکھیں، مثلاً 300 1234567۔"
    />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Controlled label={longEn} initial="3001234567" hint={longEn} error={longEn} />
    <Urdu>
      <Controlled label={longUr} initial="" hint={longUr} />
    </Urdu>
  </Frame>
);
