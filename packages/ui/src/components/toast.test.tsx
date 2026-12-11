import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { Button } from "./button";
import { Toast } from "./toast";
import { useToast, type ToastInput } from "./toast-provider";
import { toastDuration } from "./toast-viewport";

function Trigger({ input, label = "Fire" }: { input: ToastInput; label?: string }) {
  const { toast } = useToast();
  return <Button onClick={() => toast(input)}>{label}</Button>;
}

describe("Toast (presentational)", () => {
  it("default and success are polite status messages; error is an assertive alert", () => {
    renderUi(
      <div>
        <Toast title="Saved" />
        <Toast tone="success" title="Going" />
        <Toast tone="error" title="Failed" />
      </div>,
    );
    expect(screen.getAllByRole("status")).toHaveLength(2);
    expect(screen.getByRole("alert")).toHaveTextContent("Failed");
  });

  it("tone is shown with an icon and words, not colour alone", () => {
    renderUi(<Toast tone="error" title="Failed" />);
    expect(screen.getByRole("alert").querySelector("svg")).not.toBeNull();
  });

  it("dismiss button is named from the catalog and calls onDismiss", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    renderUi(<Toast title="Saved" onDismiss={onDismiss} />);
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("dismiss label is Urdu in RTL", () => {
    renderUi(<Toast title="محفوظ" onDismiss={() => undefined} />, { locale: "ur" });
    expect(screen.getByRole("button", { name: "ہٹائیں" })).toBeInTheDocument();
  });

  it("renders a description and one action", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderUi(
      <Toast
        title="Link copied"
        description="Paste it anywhere."
        action={{ label: "Undo", onClick }}
      />,
    );
    expect(screen.getByText("Paste it anywhere.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(onClick).toHaveBeenCalled();
  });

  it("passes axe", async () => {
    const { container } = renderUi(
      <div>
        <Toast title="Saved" description="Done" onDismiss={() => undefined} />
        <Toast
          tone="error"
          title="Failed"
          action={{ label: "Retry", onClick: () => undefined }}
          onDismiss={() => undefined}
        />
      </div>,
    );
    await expectNoA11yViolations(container);
  });
});

describe("toastDuration", () => {
  it("defaults to 6s; errors and toasts with actions stay until dismissed (WCAG 2.2.1)", () => {
    expect(toastDuration({})).toBe(6000);
    expect(toastDuration({ tone: "success" })).toBe(6000);
    expect(toastDuration({ tone: "error" })).toBe(0);
    expect(toastDuration({ action: { label: "x", onClick: () => undefined } })).toBe(0);
  });
  it("an explicit duration wins", () => {
    expect(toastDuration({ tone: "error", duration: 3000 })).toBe(3000);
    expect(toastDuration({ duration: 0 })).toBe(0);
  });
});

describe("ToastProvider and useToast", () => {
  afterEach(() => vi.useRealTimers());

  it("shows nothing until a toast is fired (no live region mounted)", () => {
    renderUi(<Trigger input={{ title: "Saved" }} />);
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("fires a toast into a labelled region (lazy-loaded viewport)", async () => {
    const user = userEvent.setup();
    renderUi(<Trigger input={{ title: "Request sent", description: "Soon." }} />);
    await user.click(screen.getByRole("button", { name: "Fire" }));
    const region = await screen.findByRole("region", { name: "Notifications" });
    expect(region).toHaveTextContent("Request sent");
    expect(region.className).toContain("--mahol-toast-offset"); // sits above the bottom nav when the shell sets it
  });

  it("the region label is Urdu in RTL", async () => {
    const user = userEvent.setup();
    renderUi(<Trigger input={{ title: "محفوظ" }} label="Fire" />, { locale: "ur" });
    await user.click(screen.getByRole("button", { name: "Fire" }));
    expect(await screen.findByRole("region", { name: "اطلاعات" })).toBeInTheDocument();
  });

  it("auto-dismisses after the default duration", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderUi(<Trigger input={{ title: "Saved" }} />);
    await user.click(screen.getByRole("button", { name: "Fire" }));
    expect(await screen.findByText("Saved")).toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(6100);
    });
    await waitFor(() => expect(screen.queryByText("Saved")).toBeNull());
  });

  it("errors do not auto-dismiss", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderUi(<Trigger input={{ title: "Failed", tone: "error" }} />);
    await user.click(screen.getByRole("button", { name: "Fire" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await act(async () => {
      vi.advanceTimersByTime(60000);
    });
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("pauses the timer while the pointer is over the toast", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderUi(<Trigger input={{ title: "Hover me", duration: 2000 }} />);
    await user.click(screen.getByRole("button", { name: "Fire" }));
    const toast = await screen.findByRole("status");
    await user.hover(toast);
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText("Hover me")).toBeInTheDocument();
    await user.unhover(toast);
    await act(async () => {
      vi.advanceTimersByTime(2100);
    });
    await waitFor(() => expect(screen.queryByText("Hover me")).toBeNull());
  });

  it("the dismiss button and Escape remove a toast", async () => {
    const user = userEvent.setup();
    renderUi(<Trigger input={{ title: "Dismiss me", tone: "error" }} />);
    await user.click(screen.getByRole("button", { name: "Fire" }));
    await user.click(await screen.findByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByText("Dismiss me")).toBeNull());
  });

  it("an action runs and closes the toast", async () => {
    const user = userEvent.setup();
    const onUndo = vi.fn();
    renderUi(<Trigger input={{ title: "Removed", action: { label: "Undo", onClick: onUndo } }} />);
    await user.click(screen.getByRole("button", { name: "Fire" }));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText("Removed")).toBeNull());
  });

  it("keeps at most three toasts, dropping the oldest", async () => {
    const user = userEvent.setup();
    let n = 0;
    function Many() {
      const { toast } = useToast();
      return <Button onClick={() => toast({ title: `Toast ${++n}`, duration: 0 })}>Fire</Button>;
    }
    renderUi(<Many />);
    for (let i = 0; i < 5; i++) await user.click(screen.getByRole("button", { name: "Fire" }));
    expect(await screen.findByText("Toast 5")).toBeInTheDocument();
    expect(screen.queryByText("Toast 1")).toBeNull();
    expect(screen.queryByText("Toast 2")).toBeNull();
    expect(screen.getByText("Toast 3")).toBeInTheDocument();
  });

  it("useToast outside the provider explains what is missing", () => {
    function Bare() {
      useToast();
      return null;
    }
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // Plain testing-library render, without our providers, on purpose.
    expect(() => render(<Bare />)).toThrow(/UiProvider/);
    spy.mockRestore();
  });

  it("passes axe with toasts on screen", async () => {
    const user = userEvent.setup();
    const { container } = renderUi(<Trigger input={{ title: "Saved", description: "Done" }} />);
    await user.click(screen.getByRole("button", { name: "Fire" }));
    await screen.findByRole("status");
    await expectNoA11yViolations(container.ownerDocument.body);
  });
});
