import type { Story } from "@ladle/react";
import { Frame, Group, Urdu } from "../stories/frames";
import { longEn, longUr } from "../stories/fixtures";
import { Button } from "./button";
import { LoadingDots } from "./loading-dots";
import { Toast } from "./toast";
import { useToast } from "./toast-provider";

export default { title: "Components/Toast" };

function Trigger({
  label,
  ...toast
}: { label: string } & Parameters<ReturnType<typeof useToast>["toast"]>[0]) {
  const api = useToast();
  return (
    <Button variant="secondary" onClick={() => api.toast(toast)}>
      {label}
    </Button>
  );
}

export const Default: Story = () => (
  <Frame>
    <Group title="Presentational toasts (ink fill, cream text)">
      <Toast
        title="Request sent"
        description="The host will reply soon."
        onDismiss={() => undefined}
      />
      <Toast tone="success" title="You are going" onDismiss={() => undefined} />
      <Toast
        tone="default"
        title="Link copied"
        action={{ label: "Undo", onClick: () => undefined }}
        onDismiss={() => undefined}
      />
    </Group>
    <Group title="Live: useToast() fires toasts (lazy-loaded on first use)">
      <Trigger
        label="Show a toast"
        title="Request sent"
        description="The host will reply soon."
        tone="success"
      />
    </Group>
  </Frame>
);

export const Loading: Story = () => (
  <Frame>
    <Toast
      title="Sending your request"
      description="This can take a few seconds on a slow connection."
      onDismiss={() => undefined}
    />
    <div className="flex items-center gap-2 text-muted">
      <LoadingDots size={20} />
    </div>
  </Frame>
);

export const Empty: Story = () => (
  <Frame>
    <Group title="No toast is on screen until something happens (no live region is mounted)">
      <Trigger label="Show a toast" title="Saved" />
    </Group>
  </Frame>
);

export const Error: Story = () => (
  <Frame>
    <Toast
      tone="error"
      title="Could not send your request"
      description="Check your connection and try again."
      action={{ label: "Try again", onClick: () => undefined }}
      onDismiss={() => undefined}
    />
  </Frame>
);

export const Rtl: Story = () => (
  <Frame locale="ur">
    <Toast
      title="درخواست بھیج دی گئی"
      description="میزبان جلد جواب دیں گے۔"
      onDismiss={() => undefined}
    />
    <Toast tone="success" title="آپ شامل ہو گئے" onDismiss={() => undefined} />
    <Toast
      tone="error"
      title="درخواست نہیں بھیجی جا سکی"
      action={{ label: "دوبارہ کوشش کریں", onClick: () => undefined }}
      onDismiss={() => undefined}
    />
  </Frame>
);

export const LongText: Story = () => (
  <Frame width={360}>
    <Toast
      title={longEn}
      description={longEn}
      onDismiss={() => undefined}
      action={{ label: longEn, onClick: () => undefined }}
    />
    <Urdu>
      <Toast tone="error" title={longUr} description={longUr} onDismiss={() => undefined} />
    </Urdu>
  </Frame>
);
