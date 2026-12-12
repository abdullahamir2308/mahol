import { describe, expect, it } from "vitest";
import { ogImagePath, planPath, resolveOrigin } from "./origin";
import { whatsappHref } from "./share";
import { planViewSource } from "./source";
import { isolateLtr, sameKarachiDay } from "./time";

describe("resolveOrigin", () => {
  it("the configured site URL wins and is normalised to an origin", () => {
    expect(resolveOrigin({ configured: "https://mahol.app/", host: "evil.test" })).toBe(
      "https://mahol.app",
    );
    expect(resolveOrigin({ configured: "https://staging.mahol.app/some/path?x=1" })).toBe(
      "https://staging.mahol.app",
    );
  });

  it("falls back to the request host: https in production, http on localhost", () => {
    expect(resolveOrigin({ host: "preview-abc.vercel.app" })).toBe(
      "https://preview-abc.vercel.app",
    );
    expect(resolveOrigin({ host: "localhost:3102" })).toBe("http://localhost:3102");
    expect(resolveOrigin({ host: "127.0.0.1:3000", proto: "https" })).toBe("http://127.0.0.1:3000");
    expect(resolveOrigin({ host: "app.example.com", proto: "http" })).toBe(
      "http://app.example.com",
    );
  });

  it("takes the first value of a forwarded list", () => {
    expect(resolveOrigin({ host: "a.example.com, b.internal", proto: "https, http" })).toBe(
      "https://a.example.com",
    );
  });

  it("ignores an unusable configured value and rejects a malformed host", () => {
    expect(resolveOrigin({ configured: "not a url", host: "mahol.app" })).toBe("https://mahol.app");
    expect(resolveOrigin({ host: 'evil.com/"><script>' })).toBe("http://localhost:3000");
    expect(resolveOrigin({ host: "" })).toBe("http://localhost:3000");
    expect(resolveOrigin({})).toBe("http://localhost:3000");
  });
});

describe("paths and share links", () => {
  it("plan and OG paths", () => {
    expect(planPath("abc")).toBe("/p/abc");
    expect(ogImagePath("abc")).toBe("/api/og?plan=abc");
    expect(ogImagePath("a b&c")).toBe("/api/og?plan=a%20b%26c");
  });

  it("WhatsApp link carries the whole message, encoded", () => {
    const href = whatsappHref("Hiking, Sat 6 PM. Join me: https://mahol.app/p/1?x=1&y=2");
    expect(href.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(href.slice("https://wa.me/?text=".length))).toBe(
      "Hiking, Sat 6 PM. Join me: https://mahol.app/p/1?x=1&y=2",
    );
    expect(href).not.toContain(" ");
    expect(href).not.toContain("&y=2"); // the ampersand is escaped, not a new query parameter
  });
});

describe("planViewSource", () => {
  it("our own lists tag the link; anything else is a shared link", () => {
    expect(planViewSource("discover")).toBe("discover");
    expect(planViewSource("my_plans")).toBe("my_plans");
    expect(planViewSource("profile")).toBe("profile");
    expect(planViewSource(undefined)).toBe("share_link");
    expect(planViewSource("javascript:alert(1)")).toBe("share_link");
    expect(planViewSource(["discover", "x"])).toBe("discover");
    expect(planViewSource([])).toBe("share_link");
  });
});

describe("time helpers", () => {
  it("isolateLtr wraps text in bidi isolates", () => {
    expect(isolateLtr("6:00 PM")).toBe("⁦6:00 PM⁩");
  });

  it("sameKarachiDay uses the Karachi calendar, not UTC", () => {
    expect(sameKarachiDay(new Date("2026-12-12T18:00:00Z"), new Date("2026-12-12T18:59:00Z"))).toBe(
      true,
    );
    // 23:30 PKT and 00:30 PKT the next day, but the same UTC date.
    expect(sameKarachiDay(new Date("2026-12-12T18:30:00Z"), new Date("2026-12-12T19:30:00Z"))).toBe(
      false,
    );
  });
});
