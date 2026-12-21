import type { Story } from "@ladle/react";
import { ArrowRight, Plus, RefreshCw, Settings, Share2, Trash2 } from "lucide-react";
import { Frame, Group, Urdu } from "../stories/frames";
import { longEn, longUr } from "../stories/fixtures";
import { Button } from "./button";
import { buttonClassName } from "./button-styles";
import { IconButton } from "./icon-button";

export default { title: "Components/Button" };

export const Default: Story = () => (
  <Frame>
    <Group title="Variants">
      <Button>Request to join</Button>
      <Button variant="secondary">Share plan</Button>
      <Button variant="ghost">Maybe later</Button>
      <Button variant="destructive" startIcon={<Trash2 className="size-5" />}>
        Cancel my spot
      </Button>
    </Group>
    <Group title="Large, full width, with icons">
      <Button size="lg" fullWidth endIcon={<ArrowRight className="size-5 rtl:rotate-180" />}>
        Continue
      </Button>
      <Button variant="secondary" startIcon={<Share2 className="size-5" />}>
        Share on WhatsApp
      </Button>
    </Group>
    <Group title="IconButton (44px target, aria-label required)">
      <div className="flex gap-2">
        <IconButton label="Add plan" variant="primary" icon={<Plus className="size-6" />} />
        <IconButton label="Share" variant="secondary" icon={<Share2 className="size-5" />} />
        <IconButton label="Refresh" icon={<RefreshCw className="size-5" />} />
      </div>
    </Group>
    <Group title="Icon-only link (buttonClassName size icon: square 44px, icon keeps its 24px)">
      <a
        href="#settings"
        aria-label="Notification settings"
        className={buttonClassName({ variant: "ghost", size: "icon" })}
      >
        <Settings aria-hidden="true" className="size-6" />
      </a>
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Group title="loading: six-dot loader, label stays, clicks ignored">
      <Button loading>Sending request</Button>
      <Button variant="secondary" loading>
        Saving
      </Button>
      <Button size="lg" loading fullWidth>
        Publishing plan
      </Button>
      <IconButton label="Refreshing" icon={<RefreshCw className="size-5" />} loading />
    </Group>
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Group title="Disabled: nothing to submit yet">
      <Button disabled>Request to join</Button>
      <Button variant="secondary" disabled>
        Share plan
      </Button>
      <IconButton label="Add plan" icon={<Plus className="size-6" />} disabled />
    </Group>
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Group title="Failed action: say what happened, offer retry">
      <p role="alert" className="text-base font-medium text-accent-text">
        We could not send your request. Check your connection.
      </p>
      <Button variant="secondary" startIcon={<RefreshCw className="size-5" />}>
        Try again
      </Button>
      <Button variant="destructive">Cancel my spot</Button>
    </Group>
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Button>شمولیت کی درخواست</Button>
    <Button variant="secondary" startIcon={<Share2 className="size-5" />}>
      واٹس ایپ پر شیئر کریں
    </Button>
    <Button variant="ghost" endIcon={<ArrowRight className="size-5 rtl:rotate-180" />}>
      آگے بڑھیں
    </Button>
    <Button loading>بھیجا جا رہا ہے</Button>
    <div className="flex gap-2">
      <IconButton label="پلان بنائیں" variant="primary" icon={<Plus className="size-6" />} />
      <IconButton label="شیئر" variant="secondary" icon={<Share2 className="size-5" />} />
    </div>
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Button fullWidth>{longEn}</Button>
    <Button variant="secondary" fullWidth startIcon={<Share2 className="size-5" />}>
      {longEn}
    </Button>
    <Button variant="ghost">
      Supercalifragilisticexpialidocious_unbroken_token_without_spaces
    </Button>
    <Urdu>
      <Button fullWidth>{longUr}</Button>
    </Urdu>
  </Frame>
);
