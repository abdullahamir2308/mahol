import { describe, expect, it } from "vitest";
import { ogAssetOrigin } from "./asset-origin";

describe("ogAssetOrigin", () => {
  it("prefers the configured site URL over the request host", () => {
    expect(
      ogAssetOrigin({ siteUrl: "https://mahol.app/x", requestOrigin: "https://evil.example" }),
    ).toBe("https://mahol.app");
  });

  it("falls back to Vercel's deployment host", () => {
    expect(
      ogAssetOrigin({ vercelUrl: "mahol-abc.vercel.app", requestOrigin: "https://evil.example" }),
    ).toBe("https://mahol-abc.vercel.app");
  });

  it("skips an invalid configured URL", () => {
    expect(
      ogAssetOrigin({
        siteUrl: "not a url",
        vercelUrl: "mahol-abc.vercel.app",
        requestOrigin: "https://evil.example",
      }),
    ).toBe("https://mahol-abc.vercel.app");
  });

  it("trusts the request origin only when it is local", () => {
    expect(ogAssetOrigin({ requestOrigin: "http://localhost:3000" })).toBe("http://localhost:3000");
    expect(ogAssetOrigin({ requestOrigin: "http://127.0.0.1:3120" })).toBe("http://127.0.0.1:3120");
  });

  it("returns null for a non-local request host with nothing configured", () => {
    expect(ogAssetOrigin({ requestOrigin: "https://evil.example" })).toBeNull();
    expect(ogAssetOrigin({ requestOrigin: "https://localhost.evil.example" })).toBeNull();
  });
});
