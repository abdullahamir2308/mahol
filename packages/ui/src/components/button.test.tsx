import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Plus } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { Button } from "./button";
import { buttonClassName } from "./button-styles";
import { IconButton } from "./icon-button";

describe("Button", () => {
  it("renders a type=button by default (never submits a form by accident)", () => {
    renderUi(<Button>Join</Button>);
    expect(screen.getByRole("button", { name: "Join" })).toHaveAttribute("type", "button");
  });

  it("uses ink fill with cream text for primary, and 44px minimum height", () => {
    renderUi(<Button>Join</Button>);
    const el = screen.getByRole("button", { name: "Join" });
    expect(el).toHaveClass("bg-ink", "text-canvas", "min-h-11");
  });

  it("never uses white text on the accent colour", () => {
    for (const variant of ["primary", "secondary", "ghost", "destructive"] as const) {
      expect(buttonClassName({ variant })).not.toMatch(/bg-accent(?!-)/);
      expect(buttonClassName({ variant })).not.toMatch(/text-white/);
    }
  });

  it("calls onClick, and supports keyboard activation", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderUi(<Button onClick={onClick}>Join</Button>);
    await user.click(screen.getByRole("button"));
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(onClick).toHaveBeenCalledTimes(3);
  });

  it("loading: sets aria-busy and aria-disabled, announces Loading, keeps the label and ignores clicks", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderUi(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const el = screen.getByRole("button");
    expect(el).toHaveAttribute("aria-busy", "true");
    expect(el).toHaveAttribute("aria-disabled", "true");
    expect(el).toHaveTextContent("Save");
    expect(el).toHaveTextContent("Loading");
    await user.click(el);
    expect(onClick).not.toHaveBeenCalled();
    expect(el).toHaveFocus(); // loading keeps focus, unlike the disabled attribute
  });

  it("loading text comes from the catalog (Urdu)", () => {
    renderUi(<Button loading>محفوظ کریں</Button>, { locale: "ur" });
    expect(screen.getByRole("button")).toHaveTextContent("لوڈ ہو رہا ہے");
  });

  it("disabled blocks clicks", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderUi(
      <Button disabled onClick={onClick}>
        Join
      </Button>,
    );
    await user.click(screen.getByRole("button"));
    expect(onClick).not.toHaveBeenCalled();
  });

  it("asChild renders a link with button styling and its href", () => {
    renderUi(
      <Button asChild variant="secondary">
        <a href="/create">Host a plan</a>
      </Button>,
    );
    const link = screen.getByRole("link", { name: "Host a plan" });
    expect(link).toHaveAttribute("href", "/create");
    expect(link).toHaveClass("border-line", "rounded-pill");
    expect(link).not.toHaveAttribute("type");
  });

  it("renders start and end icons around the label", () => {
    renderUi(
      <Button startIcon={<span data-testid="s" />} endIcon={<span data-testid="e" />}>
        Go
      </Button>,
    );
    expect(screen.getByTestId("s")).toBeInTheDocument();
    expect(screen.getByTestId("e")).toBeInTheDocument();
  });

  it("long text can wrap instead of overflowing", () => {
    renderUi(<Button>{"word ".repeat(40)}</Button>);
    const el = screen.getByRole("button");
    expect(el).toHaveClass("max-w-full", "break-words");
    expect(el).not.toHaveClass("whitespace-nowrap");
  });

  it("has no serious a11y violations in any state or locale", async () => {
    const { container } = renderUi(
      <div>
        <Button>Join</Button>
        <Button variant="secondary" loading>
          Save
        </Button>
        <Button variant="destructive" disabled>
          Cancel
        </Button>
      </div>,
    );
    await expectNoA11yViolations(container);
    const ur = renderUi(<Button>شامل ہوں</Button>, { locale: "ur" });
    await expectNoA11yViolations(ur.container);
  });
});

describe("IconButton", () => {
  it("is named by `label` and hides the icon from assistive tech", () => {
    renderUi(<IconButton label="Add plan" icon={<Plus data-testid="icon" />} />);
    const el = screen.getByRole("button", { name: "Add plan" });
    expect(el).toHaveClass("size-11"); // 44px target
    expect(screen.getByTestId("icon").closest("[aria-hidden='true']")).not.toBeNull();
  });

  it("loading ignores clicks and shows aria-busy", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderUi(<IconButton label="Refresh" icon={<Plus />} loading onClick={onClick} />);
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByRole("button")).toHaveAttribute("aria-busy", "true");
  });

  it("passes axe", async () => {
    const { container } = renderUi(
      <IconButton label="Add plan" icon={<Plus />} variant="primary" />,
    );
    await expectNoA11yViolations(container);
  });
});

describe("buttonClassName", () => {
  it("builds link-as-button classes without client JS", () => {
    const cls = buttonClassName({
      variant: "primary",
      size: "lg",
      fullWidth: true,
      className: "mt-4",
    });
    expect(cls).toContain("bg-ink");
    expect(cls).toContain("min-h-14");
    expect(cls).toContain("w-full");
    expect(cls).toContain("mt-4");
  });

  it("icon size is a square 44px target with no horizontal padding (an icon-only link must not squeeze its icon)", () => {
    const cls = buttonClassName({ variant: "ghost", size: "icon" }).split(" ");
    expect(cls).toEqual(expect.arrayContaining(["size-11", "shrink-0", "p-0"]));
    // px-5 / min-h-11 would leave the 24px icon about 4px of room inside the 44px box.
    expect(cls).not.toContain("px-5");
    expect(cls).not.toContain("py-2");
  });
});
