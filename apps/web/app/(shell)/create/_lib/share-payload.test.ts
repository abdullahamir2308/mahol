import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/p/[id]/_lib/origin", () => ({
  siteOrigin: async () => "https://mahol.test",
  planPath: (id: string) => `/p/${id}`,
}));
vi.mock("@/app/p/[id]/_lib/share", () => ({
  whatsappHref: (message: string) => `https://wa.me/?text=${encodeURIComponent(message)}`,
}));
vi.mock("@/app/p/[id]/_lib/when", () => ({
  getWhenFormatter: async () => ({ when: (date: Date) => `WHEN ${date.toISOString()}` }),
}));
vi.mock("next-intl/server", () => ({
  getTranslations: async (ns: string) => (key: string, values?: Record<string, string>) =>
    ns === "brand"
      ? "Mahol"
      : `${key}:${values?.title}|${values?.when}|${values?.brand}|${values?.url}`,
}));

const { buildSharePayload } = await import("./share-payload");

describe("buildSharePayload", () => {
  it("links to /p/<id> on the site's own origin and puts the same link in the WhatsApp message", async () => {
    const payload = await buildSharePayload("abc", "Sunday cricket", "2026-12-20T13:00:00.000Z");
    expect(payload.url).toBe("https://mahol.test/p/abc");
    expect(payload.title).toBe("Sunday cricket");
    expect(payload.message).toBe(
      "message:Sunday cricket|WHEN 2026-12-20T13:00:00.000Z|Mahol|https://mahol.test/p/abc",
    );
    expect(payload.whatsappHref).toBe(`https://wa.me/?text=${encodeURIComponent(payload.message)}`);
  });
});
