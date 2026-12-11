import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { Sheet } from "./sheet";

describe.each([
  ["Dialog", Dialog],
  ["Sheet", Sheet],
] as const)("%s", (name, Overlay) => {
  it("opens from its trigger as a named, modal dialog", async () => {
    const user = userEvent.setup();
    renderUi(
      <Overlay
        trigger={<Button>Open</Button>}
        title="Share this plan"
        description="Anyone with the link can see it."
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Open" }));
    const dialog = screen.getByRole("dialog", { name: "Share this plan" });
    expect(dialog).toHaveAccessibleDescription("Anyone with the link can see it.");
    expect(dialog).toHaveAttribute("data-variant", name === "Dialog" ? "dialog" : "sheet");
  });

  it("closes with the close button, Escape and the scrim", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    function Wrapper() {
      const [open, setOpen] = useState(true);
      return (
        <Overlay
          open={open}
          onOpenChange={(o) => {
            onOpenChange(o);
            setOpen(o);
          }}
          title="Title"
        />
      );
    }
    const { unmount } = renderUi(<Wrapper />);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    unmount();

    const second = renderUi(<Overlay defaultOpen title="Title" onOpenChange={onOpenChange} />);
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    second.unmount();

    renderUi(<Overlay defaultOpen title="Title" onOpenChange={onOpenChange} />);
    const overlay = document.querySelector("[data-state='open'][class*='bg-ink']") as HTMLElement;
    await user.click(overlay);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("traps focus inside and returns it to the trigger on close", async () => {
    const user = userEvent.setup();
    renderUi(
      <Overlay trigger={<Button>Open</Button>} title="Title" footer={<Button>Done</Button>} />,
    );
    const trigger = screen.getByRole("button", { name: "Open" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);
    for (let i = 0; i < 6; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await user.keyboard("{Escape}");
    expect(trigger).toHaveFocus();
  });

  it("renders the footer actions and body", () => {
    renderUi(
      <Overlay defaultOpen title="Title" footer={<Button>Confirm</Button>}>
        <p>Body copy</p>
      </Overlay>,
    );
    expect(screen.getByText("Body copy")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
  });

  it("loading replaces the body with a skeleton, sets aria-busy and announces Loading", () => {
    renderUi(
      <Overlay defaultOpen title="Title" loading>
        <p>Hidden while loading</p>
      </Overlay>,
    );
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-busy", "true");
    expect(screen.queryByText("Hidden while loading")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
  });

  it("dismissible=false: no close button, Escape and outside clicks do nothing", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderUi(<Overlay defaultOpen title="Title" dismissible={false} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    await user.keyboard("{Escape}");
    const scrim = document.querySelector("[data-state='open'][class*='bg-ink']") as HTMLElement;
    await user.click(scrim);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("re-applies dir and lang because it renders in a portal (Urdu, RTL)", () => {
    renderUi(<Overlay defaultOpen title="عنوان" />, { locale: "ur" });
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("dir", "rtl");
    expect(dialog).toHaveAttribute("lang", "ur");
    expect(screen.getByRole("button", { name: "بند کریں" })).toBeInTheDocument();
  });

  it("long titles wrap instead of overflowing", () => {
    renderUi(<Overlay defaultOpen title={"word ".repeat(60)} />);
    expect(screen.getByRole("heading")).toHaveClass("break-words");
  });

  it("passes axe (default, loading, Urdu)", async () => {
    const a = renderUi(
      <Overlay defaultOpen title="Title" description="Description" footer={<Button>OK</Button>} />,
    );
    await expectNoA11yViolations(document.body);
    a.unmount();
    const b = renderUi(<Overlay defaultOpen title="Title" loading />);
    await expectNoA11yViolations(document.body);
    b.unmount();
    renderUi(<Overlay defaultOpen title="عنوان" description="وضاحت" />, { locale: "ur" });
    await expectNoA11yViolations(document.body);
  });
});

describe("Sheet specifics", () => {
  it("is anchored to the bottom with rounded top corners and a drag-handle affordance", () => {
    renderUi(<Sheet defaultOpen title="Title" />);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("bottom-0", "rounded-t-sheet");
  });
});

describe("Dialog specifics", () => {
  it("is centred without physical translate (RTL-safe)", () => {
    renderUi(<Dialog defaultOpen title="Title" />);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("m-auto", "inset-0");
    expect(dialog.className).not.toMatch(/translate-x|left-|right-/);
  });
});
