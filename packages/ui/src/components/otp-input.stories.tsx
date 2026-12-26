import type { Story } from "@ladle/react";
import { useState } from "react";
import { Frame, Urdu } from "../stories/frames";
import { longEn, longUr } from "../stories/fixtures";
import { OtpInput } from "./otp-input";

export default { title: "Components/OtpInput" };

function Controlled(props: Partial<React.ComponentProps<typeof OtpInput>> & { initial?: string }) {
  const { initial = "", ...rest } = props;
  const [value, setValue] = useState(initial);
  return <OtpInput value={value} onValueChange={setValue} {...rest} />;
}

export const Default: Story = () => (
  <Frame>
    <Controlled initial="123" hint="Sent to +92 300 1234567. Resend in 0:42." />
  </Frame>
);

export const EightDigits: Story = () => (
  <Frame width={320}>
    <Controlled length={8} initial="12345" hint="Codes by email have eight digits." />
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Controlled initial="123456" loading hint="Checking your code" />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Controlled initial="" hint="Tap the boxes and type the code, or paste it." />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Controlled initial="123456" error="That code is not right. Try again or ask for a new one." />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Controlled
      initial="123"
      hint="کوڈ +92 300 1234567 پر بھیجا گیا۔ دوبارہ بھیجنے کے لیے 0:42 باقی۔"
    />
    <Controlled initial="123456" error="یہ کوڈ درست نہیں۔ دوبارہ کوشش کریں یا نیا کوڈ منگوائیں۔" />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Controlled length={8} initial="1234" label={longEn} hint={longEn} error={longEn} />
    <Urdu>
      <Controlled length={4} initial="12" label={longUr} hint={longUr} />
    </Urdu>
  </Frame>
);
