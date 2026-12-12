import { afterEach, describe, expect, it, vi } from "vitest";
import { CoverUploadError, uploadCover } from "./upload";

type Sent = { method: string; url: string; headers: Record<string, string>; body: FormData };

function fakeXhr(status = 200) {
  const sent: Sent[] = [];
  class FakeXhr {
    status = 0;
    upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number }) => void) | null } = {
      onprogress: null,
    };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private req = { method: "", url: "", headers: {} as Record<string, string> };
    open(method: string, url: string) {
      this.req.method = method;
      this.req.url = url;
    }
    setRequestHeader(k: string, v: string) {
      this.req.headers[k] = v;
    }
    send(body: FormData) {
      sent.push({ ...this.req, body });
      this.upload.onprogress?.({ lengthComputable: true, loaded: 5 });
      this.status = status;
      queueMicrotask(() => this.onload?.());
    }
  }
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  return sent;
}

afterEach(() => vi.unstubAllGlobals());

const encoded = {
  800: new Blob([new Uint8Array(10)], { type: "image/webp" }),
  1600: new Blob([new Uint8Array(30)], { type: "image/webp" }),
  format: "webp" as const,
};
const targets = [
  { width: 1600 as const, url: "https://s/upload/sign/plan-covers/p/k-1600.webp?token=b" },
  { width: 800 as const, url: "https://s/upload/sign/plan-covers/p/k-800.webp?token=a" },
];

describe("uploadCover", () => {
  it("PUTs each variant to its signed URL (small first) with progress, and returns the key", async () => {
    const sent = fakeXhr();
    const progress: number[] = [];
    const create = vi.fn(async () => ({
      status: "ok" as const,
      key: "test-upload-key-0003",
      targets,
    }));
    const key = await uploadCover("p", encoded, (n) => progress.push(n), create);
    expect(key).toBe("test-upload-key-0003");
    expect(create).toHaveBeenCalledWith({ planId: "p", format: "webp" });
    expect(sent.map((s) => [s.method, s.url])).toEqual([
      ["PUT", targets[1]!.url],
      ["PUT", targets[0]!.url],
    ]);
    expect(sent[0]!.headers["x-upsert"]).toBe("false");
    expect((sent[0]!.body.get("") as Blob).size).toBe(10);
    expect(progress.at(-1)).toBe(100);
    expect(progress.slice(0, -1).every((n) => n <= 99)).toBe(true);
  });

  it("fails without uploading when the server refuses, or when storage rejects a PUT", async () => {
    const sent = fakeXhr(403);
    await expect(
      uploadCover(
        "p",
        encoded,
        () => {},
        async () => ({ status: "error", code: "not_authenticated" }),
      ),
    ).rejects.toEqual(new CoverUploadError(401));
    expect(sent).toHaveLength(0);
    await expect(
      uploadCover(
        "p",
        encoded,
        () => {},
        async () => ({ status: "ok", key: "k", targets }),
      ),
    ).rejects.toBeInstanceOf(CoverUploadError);
  });
});
