import type { Story } from "@ladle/react";
import { useState } from "react";
import { Frame, Urdu } from "../stories/frames";
import { longEn, longUr } from "../stories/fixtures";
import { Select, type SelectOption } from "./select";

export default { title: "Components/Select" };

const cities: SelectOption[] = [
  { value: "peshawar", label: "Peshawar" },
  { value: "lahore", label: "Lahore" },
  { value: "islamabad", label: "Islamabad" },
  { value: "rawalpindi", label: "Rawalpindi (coming soon)", disabled: true },
];
const citiesUr: SelectOption[] = [
  { value: "peshawar", label: "پشاور" },
  { value: "lahore", label: "لاہور" },
  { value: "islamabad", label: "اسلام آباد" },
  { value: "rawalpindi", label: "راولپنڈی (جلد آ رہا ہے)", disabled: true },
];

function Controlled(props: Partial<React.ComponentProps<typeof Select>> & { initial?: string }) {
  const { initial = "", ...rest } = props;
  const [value, setValue] = useState(initial);
  return <Select label="City" options={cities} value={value} onValueChange={setValue} {...rest} />;
}

export const Default: Story = () => (
  <Frame>
    <Controlled initial="lahore" hint="You can change this later." />
    <Controlled initial="" label="City (nothing chosen)" />
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Controlled initial="" loading options={[]} hint="Loading cities" />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Controlled initial="" options={[]} hint="No cities are open yet." />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Controlled initial="" required error="Choose your city to see plans near you." />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Controlled
      label="شہر"
      options={citiesUr}
      initial="lahore"
      hint="آپ اسے بعد میں بدل سکتے ہیں۔"
    />
    <Controlled
      label="شہر"
      options={citiesUr}
      initial=""
      required
      error="اپنے قریب کے پلان دیکھنے کے لیے شہر چنیں۔"
    />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Controlled
      label={longEn}
      initial="long"
      hint={longEn}
      options={[{ value: "long", label: longEn }, ...cities]}
    />
    <Urdu>
      <Controlled
        label={longUr}
        initial="long"
        options={[{ value: "long", label: longUr }, ...citiesUr]}
      />
    </Urdu>
  </Frame>
);
