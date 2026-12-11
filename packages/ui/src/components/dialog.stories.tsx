import type { Story } from "@ladle/react";
import { useState } from "react";
import { Frame } from "../stories/frames";
import { longEn, longUr } from "../stories/fixtures";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";

export default { title: "Components/Dialog" };

function Opened(props: Partial<React.ComponentProps<typeof Dialog>>) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open dialog</Button>
      <Dialog open={open} onOpenChange={setOpen} title="Cancel your spot?" {...props} />
    </>
  );
}

export const Default: Story = () => (
  <Frame>
    <Opened
      description="Your spot goes to the next person on the waitlist. Cancelling less than 2 hours before the plan lowers your reliability."
      footer={
        <>
          <Button variant="destructive">Cancel my spot</Button>
          <Button variant="secondary">Keep my spot</Button>
        </>
      }
    />
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Opened
      title="Cancelling"
      dismissible={false}
      loading
      footer={
        <Button variant="destructive" loading>
          Cancel my spot
        </Button>
      }
    />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Opened title="Members">
      <EmptyState
        title="Nobody here yet"
        description="Be the first to join this plan."
        headingLevel={3}
      />
    </Opened>
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Opened title="Report this plan">
      <ErrorState onRetry={() => undefined} />
    </Opened>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Opened
      title="کیا آپ اپنی جگہ منسوخ کرنا چاہتے ہیں؟"
      description="آپ کی جگہ ویٹ لسٹ کے اگلے شخص کو مل جائے گی۔"
      footer={
        <>
          <Button variant="destructive">جگہ منسوخ کریں</Button>
          <Button variant="secondary">جگہ رکھیں</Button>
        </>
      }
    />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Opened
      title={longEn}
      description={longEn}
      footer={
        <>
          <Button variant="destructive">{longEn}</Button>
          <Button variant="secondary">{longEn}</Button>
        </>
      }
    >
      <p className="text-base">{longUr}</p>
    </Opened>
  </Frame>
);
