import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { expectNoA11yViolations, renderUi } from "../testing";
import { OtpInput } from "./otp-input";

function Controlled({
  initial = "",
  ...rest
}: Partial<React.ComponentProps<typeof OtpInput>> & { initial?: string }) {
  const [value, setValue] = useState(initial);
  return <OtpInput value={value} onValueChange={setValue} {...rest} />;
}

describe("OtpInput", () => {
  it("is one labelled input that supports SMS autofill", () => {
    renderUi(<Controlled />);
    const input = screen.getByLabelText("Verification code");
    expect(input).toHaveAttribute("autocomplete", "one-time-code");
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
  });

  it("shows typed digits in the boxes and keeps only digits", async () => {
    const user = userEvent.setup();
    const { container } = renderUi(<Controlled />);
    await user.type(screen.getByLabelText("Verification code"), "1a2b3");
    const boxes = container.querySelectorAll("span[aria-hidden='true']");
    expect([...boxes].map((b) => b.textContent).join("")).toBe("123");
  });

  it("limits to the length and fires onComplete exactly once", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    renderUi(<Controlled onComplete={onComplete} />);
    const input = screen.getByLabelText("Verification code");
    await user.type(input, "123456789");
    expect(input).toHaveValue("123456");
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith("123456");
  });

  it("accepts a pasted code with spaces and Urdu digits", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    renderUi(<Controlled onComplete={onComplete} />);
    const input = screen.getByLabelText("Verification code");
    await user.click(input);
    await user.paste("123 456");
    expect(input).toHaveValue("123456");
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.change(input, { target: { value: "١٢٣٤٥٦" } });
    expect(input).toHaveValue("123456");
    expect(onComplete).toHaveBeenCalledTimes(2);
  });

  it("supports other lengths", async () => {
    const user = userEvent.setup();
    const { container } = renderUi(<Controlled length={4} />);
    expect(container.querySelectorAll("span[aria-hidden='true']")).toHaveLength(4);
    await user.type(screen.getByLabelText("Verification code"), "98765");
    expect(screen.getByLabelText("Verification code")).toHaveValue("9876");
  });

  it("digits stay left-to-right in RTL", () => {
    const { container } = renderUi(<Controlled initial="12" />, { locale: "ur" });
    expect(container.querySelector("[dir='ltr']")).not.toBeNull();
    expect(screen.getByLabelText("تصدیقی کوڈ")).toBeInTheDocument();
  });

  it("error and loading states", () => {
    renderUi(<Controlled initial="123456" error="Wrong code." loading />);
    const input = screen.getByLabelText("Verification code");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Wrong code.");
    expect(screen.getByRole("status")).toHaveTextContent("Loading");
  });

  it("disabled input cannot be typed into", async () => {
    const user = userEvent.setup();
    renderUi(<Controlled disabled />);
    await user.type(screen.getByLabelText("Verification code"), "1");
    expect(screen.getByLabelText("Verification code")).toHaveValue("");
  });

  it("takes eight digits, in two groups, pasted with a space", async () => {
    const onComplete = vi.fn();
    const { container } = renderUi(<Controlled length={8} onComplete={onComplete} />);
    const input = screen.getByLabelText("Verification code");
    expect(input).toHaveAttribute("autocomplete", "one-time-code");
    await userEvent.click(input);
    await userEvent.paste("1234 5678");
    expect(input).toHaveValue("12345678");
    expect(onComplete).toHaveBeenCalledExactlyOnceWith("12345678");
    const boxes = container.querySelectorAll('span[aria-hidden="true"]');
    expect(boxes).toHaveLength(8);
    expect([...boxes].map((box) => box.className.includes("me-3")).indexOf(true)).toBe(3);
  });

  it("passes axe", async () => {
    const { container } = renderUi(
      <Controlled initial="123" hint="Sent to your phone" error="Wrong" />,
    );
    await expectNoA11yViolations(container);
  });
});
