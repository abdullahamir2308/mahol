import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs";

const Example = ({ count }: { count?: number }) => (
  <Tabs defaultValue="hosting">
    <TabsList label="My plans">
      <TabsTrigger value="hosting" count={count}>
        Hosting
      </TabsTrigger>
      <TabsTrigger value="going">Going</TabsTrigger>
      <TabsTrigger value="past">Past</TabsTrigger>
    </TabsList>
    <TabsContent value="hosting">Hosting panel</TabsContent>
    <TabsContent value="going">Going panel</TabsContent>
    <TabsContent value="past">Past panel</TabsContent>
  </Tabs>
);

describe("Tabs", () => {
  it("is a named tablist with the first tab selected", () => {
    renderUi(<Example />);
    expect(screen.getByRole("tablist", { name: "My plans" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Hosting" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Hosting panel");
  });

  it("switches panels on click", async () => {
    const user = userEvent.setup();
    renderUi(<Example />);
    await user.click(screen.getByRole("tab", { name: "Going" }));
    expect(screen.getByRole("tab", { name: "Going" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Going panel");
  });

  it("LTR: ArrowRight moves to the next tab, ArrowLeft to the previous", async () => {
    const user = userEvent.setup();
    renderUi(<Example />);
    screen.getByRole("tab", { name: "Hosting" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Going" })).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Hosting" })).toHaveFocus();
  });

  it("RTL (Urdu): arrow keys are mirrored, ArrowLeft moves to the next tab", async () => {
    const user = userEvent.setup();
    renderUi(
      <Tabs defaultValue="a">
        <TabsList label="پلان">
          <TabsTrigger value="a">ایک</TabsTrigger>
          <TabsTrigger value="b">دو</TabsTrigger>
        </TabsList>
        <TabsContent value="a">الف</TabsContent>
        <TabsContent value="b">ب</TabsContent>
      </Tabs>,
      { locale: "ur" },
    );
    screen.getByRole("tab", { name: "ایک" }).focus();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "دو" })).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "ایک" })).toHaveFocus();
  });

  it("active tab is bold ink with the accent underline (not colour alone)", () => {
    renderUi(<Example />);
    const active = screen.getByRole("tab", { name: "Hosting" });
    expect(active).toHaveClass(
      "data-[state=active]:font-bold",
      "data-[state=active]:after:bg-accent",
    );
    expect(active).toHaveClass("min-h-11");
  });

  it("shows an optional count", () => {
    renderUi(<Example count={3} />);
    expect(screen.getByRole("tab", { name: /Hosting\s*3/ })).toBeInTheDocument();
  });

  it("the tab list scrolls instead of overflowing when tabs are long", () => {
    renderUi(<Example />);
    expect(screen.getByRole("tablist")).toHaveClass("overflow-x-auto");
  });

  it("passes axe (en and ur)", async () => {
    const { container } = renderUi(<Example count={2} />);
    await expectNoA11yViolations(container);
    const ur = renderUi(<Example />, { locale: "ur" });
    await expectNoA11yViolations(ur.container);
  });
});
