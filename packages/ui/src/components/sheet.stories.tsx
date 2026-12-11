import type { Story } from "@ladle/react";
import { MessageCircle, Link2 } from "lucide-react";
import { useState } from "react";
import { Frame, Urdu } from "../stories/frames";
import { longEn, longUr } from "../stories/fixtures";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { Sheet } from "./sheet";

export default { title: "Components/Sheet" };

/** Stories open the sheet immediately so it is visible in Ladle, screenshots and tests. */
function Opened(props: Partial<React.ComponentProps<typeof Sheet>>) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open sheet</Button>
      <Sheet open={open} onOpenChange={setOpen} title="Share this plan" {...props} />
    </>
  );
}

export const Default: Story = () => (
  <Frame>
    <Opened
      description="Friends can open the link without an account."
      footer={<Button variant="secondary">Done</Button>}
    >
      <div className="flex flex-col gap-2">
        <Button fullWidth startIcon={<MessageCircle className="size-5" />}>
          Share on WhatsApp
        </Button>
        <Button fullWidth variant="secondary" startIcon={<Link2 className="size-5" />}>
          Copy link
        </Button>
      </div>
    </Opened>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Opened loading />
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Opened title="Requests">
      <EmptyState
        title="No requests yet"
        description="When people ask to join, you will see them here."
      />
    </Opened>
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Opened title="Requests">
      <ErrorState onRetry={() => undefined} />
    </Opened>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Opened
      title="اس پلان کو شیئر کریں"
      description="دوست بغیر اکاؤنٹ کے لنک کھول سکتے ہیں۔"
      footer={<Button variant="secondary">ہو گیا</Button>}
    >
      <div className="flex flex-col gap-2">
        <Button fullWidth startIcon={<MessageCircle className="size-5" />}>
          واٹس ایپ پر شیئر کریں
        </Button>
        <Button fullWidth variant="secondary" startIcon={<Link2 className="size-5" />}>
          لنک کاپی کریں
        </Button>
      </div>
    </Opened>
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Opened title={longEn} description={longEn}>
      {Array.from({ length: 8 }, (_, i) => (
        <p key={i} className="py-2 text-base">
          {longEn}
        </p>
      ))}
    </Opened>
    <Urdu>
      <p>{longUr}</p>
    </Urdu>
  </Frame>
);
