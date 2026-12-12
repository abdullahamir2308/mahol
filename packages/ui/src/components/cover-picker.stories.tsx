import type { Story } from "@ladle/react";
import { useState } from "react";
import { Frame, Urdu } from "../stories/frames";
import { libraryFixture, placeholderCover } from "../stories/fixtures";
import { CoverPicker, type CoverPickerValue } from "./cover-picker";

export default { title: "Components/CoverPicker" };

function Interactive({
  initial = { kind: "auto" },
  ...rest
}: { initial?: CoverPickerValue } & Partial<Parameters<typeof CoverPicker>[0]>) {
  const [value, setValue] = useState<CoverPickerValue>(initial);
  return (
    <CoverPicker
      value={value}
      onChange={setValue}
      onFile={(file) =>
        setValue({ kind: "upload", previewUrl: URL.createObjectURL(file), focus: { x: 50, y: 50 } })
      }
      library={libraryFixture}
      autoPreview={libraryFixture[2]}
      categorySlug="sports"
      {...rest}
    />
  );
}

const uploaded: CoverPickerValue = {
  kind: "upload",
  previewUrl: placeholderCover("#B9A9B3", "#A3939D").src,
  focus: { x: 50, y: 50 },
};

export const Default: Story = () => (
  <Frame>
    <Interactive />
  </Frame>
);

export const Uploading: Story = () => (
  <Frame>
    <Interactive initial={uploaded} status="uploading" progress={64} />
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <CoverPicker
      value={{ kind: "auto" }}
      onChange={() => undefined}
      onFile={() => undefined}
      library={[]}
      loading
    />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Interactive library={[]} autoPreview={null} categorySlug={null} />
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Interactive initial={uploaded} status="error" error="failed" onRetry={() => undefined} />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Interactive initial={{ kind: "preset", id: "sports/2" }} />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Interactive initial={uploaded} status="uploaded" />
    <Urdu>
      <Interactive initial={uploaded} status="error" error="unsupported" />
    </Urdu>
  </Frame>
);
