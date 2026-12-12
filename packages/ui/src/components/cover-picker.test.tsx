import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { libraryFixture, placeholderCover } from "../stories/fixtures";
import { expectNoA11yViolations, renderUi } from "../testing";
import { CoverPicker, type CoverPickerValue } from "./cover-picker";

const upload: CoverPickerValue = {
  kind: "upload",
  previewUrl: placeholderCover().src,
  focus: { x: 50, y: 50 },
};

function setup(props: Partial<Parameters<typeof CoverPicker>[0]> = {}) {
  const onChange = vi.fn();
  const onFile = vi.fn();
  const utils = renderUi(
    <CoverPicker
      value={{ kind: "auto" }}
      onChange={onChange}
      onFile={onFile}
      library={libraryFixture}
      autoPreview={libraryFixture[0]}
      categorySlug="sports"
      {...props}
    />,
  );
  return { ...utils, onChange, onFile };
}

describe("CoverPicker", () => {
  it("library tab: 'Choose for me' plus the category's photos as a radio group", async () => {
    const { onChange } = setup();
    const group = screen.getByRole("radiogroup", { name: "Photos" });
    const radios = group.querySelectorAll("[role='radio']");
    expect(radios).toHaveLength(libraryFixture.length + 1);
    expect(screen.getByRole("radio", { name: /Choose for me/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await userEvent.click(screen.getByRole("radio", { name: /Photo 2/ }));
    expect(onChange).toHaveBeenCalledWith({ kind: "preset", id: "sports/2" });
  });

  it("asks for a category first when there are no photos", () => {
    setup({ library: [] });
    expect(screen.getByText("Pick a category first to see photos.")).toBeInTheDocument();
  });

  it("upload tab: picking a file hands it to the app", async () => {
    const { onFile, container } = setup();
    await userEvent.click(screen.getByRole("tab", { name: "Upload" }));
    const input = container.querySelector("input[type='file']") as HTMLInputElement;
    expect(input.accept).toContain("image/heic");
    const file = new File(["x"], "a.jpg", { type: "image/jpeg" });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFile).toHaveBeenCalledWith(file);
  });

  it("repositions the 4:3 frame with the arrow keys", () => {
    const { onChange } = setup({ value: upload });
    const frame = screen.getByRole("img", { name: "Cover preview" });
    fireEvent.keyDown(frame, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith({ ...upload, focus: { x: 52, y: 50 } });
    fireEvent.keyDown(frame, { key: "ArrowUp", shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith({ ...upload, focus: { x: 50, y: 40 } });
  });

  it("shows progress, then a retry on failure, and remove goes back to automatic", async () => {
    const { rerender, onChange } = setup({ value: upload, status: "uploading", progress: 40 });
    expect(screen.getByText("Uploading 40%")).toBeInTheDocument();
    const onRetry = vi.fn();
    rerender(
      <CoverPicker
        value={upload}
        onChange={onChange}
        onFile={() => undefined}
        library={libraryFixture}
        status="error"
        error="failed"
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("The upload didn't finish.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Remove photo" }));
    expect(onChange).toHaveBeenLastCalledWith({ kind: "auto" });
  });

  it("passes axe (library and upload)", async () => {
    const lib = setup();
    await expectNoA11yViolations(lib.container);
    lib.unmount();
    const up = setup({ value: upload, status: "uploaded" });
    await expectNoA11yViolations(up.container);
  });
});
