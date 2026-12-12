import type { Story } from "@ladle/react";
import { Search, Mail } from "lucide-react";
import { useState } from "react";
import { Frame, Urdu } from "../stories/frames";
import { longEn, longUr, longWord } from "../stories/fixtures";
import { Input } from "./input";

export default { title: "Components/Input" };

function Controlled(props: Partial<React.ComponentProps<typeof Input>> & { initial?: string }) {
  const { initial = "", ...rest } = props;
  const [value, setValue] = useState(initial);
  return (
    <Input label="First name" value={value} onChange={(e) => setValue(e.target.value)} {...rest} />
  );
}

export const Default: Story = () => (
  <Frame>
    <Controlled
      initial="Maryam"
      hint="Only your first name and last initial are shown."
      autoComplete="given-name"
    />
    <Controlled
      label="Search plans"
      initial=""
      placeholder="Cycling, chai, books"
      startAdornment={<Search className="size-5" />}
    />
    <Controlled
      label="Email"
      optional
      initial=""
      type="email"
      endAdornment={<Mail className="size-5" />}
    />
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Controlled label="Username" initial="maryam_k" loading hint="Checking availability" />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Controlled
      label="Area"
      initial=""
      placeholder="e.g. F-9 Park"
      hint="Where will people meet? The exact point is shown only to members."
    />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Controlled label="First name" initial="" required error="Enter your first name to continue." />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Controlled
      label="پہلا نام"
      initial="مریم"
      hint="صرف آپ کا پہلا نام اور آخری نام کا پہلا حرف دکھایا جاتا ہے۔"
    />
    <Controlled
      label="علاقہ"
      initial=""
      placeholder="مثلاً ایف نائن پارک"
      startAdornment={<Search className="size-5" />}
    />
    <Controlled
      label="پہلا نام"
      initial=""
      required
      error="جاری رکھنے کے لیے اپنا پہلا نام لکھیں۔"
    />
    <Controlled label="ای میل" optional initial="" type="email" />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Controlled label={longEn} initial={longWord} hint={longEn} error={longEn} />
    <Urdu>
      <Controlled label={longUr} initial="" hint={longUr} error={longUr} />
    </Urdu>
  </Frame>
);
