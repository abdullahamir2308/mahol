import type { Story } from "@ladle/react";
import { useState } from "react";
import { Button } from "../components/button";
import { ChipGroup, type ChipOption } from "../components/chip";
import { CostSplit } from "../components/cost-split";
import { DateTimePicker } from "../components/date-time-picker";
import { Input } from "../components/input";
import { OtpInput } from "../components/otp-input";
import { PhoneInput } from "../components/phone-input";
import { Select, type SelectOption } from "../components/select";
import { Frame } from "./frames";
import { STARTS_AT } from "./fixtures";

export default { title: "Forms/Sign up and host" };

interface Copy {
  name: string;
  nameHint: string;
  phone: string;
  phoneHint: string;
  otp: string;
  city: string;
  cities: SelectOption[];
  interests: string;
  interestOptions: ChipOption[];
  starts: string;
  cta: string;
  error: string;
}

const en: Copy = {
  name: "First name",
  nameHint: "Only your first name and last initial are shown.",
  phone: "Mobile number",
  phoneHint: "We will text you a 6-digit code.",
  otp: "Verification code",
  city: "City",
  cities: [
    { value: "peshawar", label: "Peshawar" },
    { value: "lahore", label: "Lahore" },
    { value: "islamabad", label: "Islamabad" },
  ],
  interests: "Interests",
  interestOptions: [
    { value: "cycling", label: "Cycling" },
    { value: "hiking", label: "Hiking" },
    { value: "books", label: "Book club" },
    { value: "chai", label: "Chai meetups" },
    { value: "cricket", label: "Cricket" },
  ],
  starts: "Starts",
  cta: "Continue",
  error: "Choose a time in the future.",
};

const ur: Copy = {
  name: "پہلا نام",
  nameHint: "صرف آپ کا پہلا نام اور آخری نام کا پہلا حرف دکھایا جاتا ہے۔",
  phone: "موبائل نمبر",
  phoneHint: "ہم آپ کو 6 ہندسوں کا کوڈ بھیجیں گے۔",
  otp: "تصدیقی کوڈ",
  city: "شہر",
  cities: [
    { value: "peshawar", label: "پشاور" },
    { value: "lahore", label: "لاہور" },
    { value: "islamabad", label: "اسلام آباد" },
  ],
  interests: "دلچسپیاں",
  interestOptions: [
    { value: "cycling", label: "سائیکلنگ" },
    { value: "hiking", label: "پہاڑی سیر" },
    { value: "books", label: "کتاب کلب" },
    { value: "chai", label: "چائے کی نشست" },
    { value: "cricket", label: "کرکٹ" },
  ],
  starts: "آغاز",
  cta: "جاری رکھیں",
  error: "آنے والا وقت چنیں۔",
};

function SignUpForm({ copy, withError = false }: { copy: Copy; withError?: boolean }) {
  const [name, setName] = useState(copy === ur ? "مریم" : "Maryam");
  const [phone, setPhone] = useState("3001234567");
  const [otp, setOtp] = useState("123");
  const [city, setCity] = useState("lahore");
  const [interests, setInterests] = useState<string[]>(["cycling", "chai"]);
  const [starts, setStarts] = useState<string | null>(
    withError ? "2026-12-01T13:00:00.000Z" : STARTS_AT,
  );
  return (
    <form className="flex flex-col gap-5" onSubmit={(e) => e.preventDefault()}>
      <Input
        label={copy.name}
        hint={copy.nameHint}
        value={name}
        onChange={(e) => setName(e.target.value)}
        autoComplete="given-name"
      />
      <PhoneInput label={copy.phone} hint={copy.phoneHint} value={phone} onValueChange={setPhone} />
      <OtpInput label={copy.otp} value={otp} onValueChange={setOtp} />
      <Select label={copy.city} options={copy.cities} value={city} onValueChange={setCity} />
      <ChipGroup
        label={copy.interests}
        options={copy.interestOptions}
        value={interests}
        onValueChange={setInterests}
      />
      <DateTimePicker
        label={copy.starts}
        value={starts}
        onValueChange={setStarts}
        error={withError ? copy.error : undefined}
      />
      <CostSplit total={5000} people={10} />
      <Button size="lg" fullWidth type="submit">
        {copy.cta}
      </Button>
    </form>
  );
}

export const Default: Story = () => (
  <Frame>
    <SignUpForm copy={en} />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <SignUpForm copy={en} withError />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <SignUpForm copy={ur} />
  </Frame>
);
