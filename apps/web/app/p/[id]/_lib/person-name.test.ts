import { loadMessages } from "@mahol/i18n/messages";
import { createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { isolateName, withBdiName } from "./person-name";

// D-10: a Latin name inside an Urdu sentence needs its own bidi isolate, or the full stop that ends
// the name ("Fahad F.") is drawn before the name. These tests use the real catalogs.

const FSI = String.fromCodePoint(0x2068);
const PDI = String.fromCodePoint(0x2069);
const html = (node: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(node);

async function translator(locale: "en" | "ur") {
  const messages = await loadMessages(locale);
  return {
    ui: createTranslator({ locale, messages, namespace: "ui" }),
    profile: createTranslator({ locale, messages, namespace: "profile" }),
    requests: createTranslator({ locale, messages, namespace: "requests" }),
  };
}

describe("withBdiName", () => {
  it("wraps the host name of the plan page in <bdi> (English)", async () => {
    const { ui } = await translator("en");
    const node = withBdiName((name) => ui("planCard.hostedBy", { name }), "Fahad F.");
    expect(html(node)).toBe("Hosted by <bdi>Fahad F.</bdi>");
  });

  it("wraps the host name of the plan page in <bdi> (Urdu), with nothing of the name outside it", async () => {
    const { ui } = await translator("ur");
    const node = withBdiName((name) => ui("planCard.hostedBy", { name }), "Fahad F.");
    expect(html(node)).toBe("میزبان: <bdi>Fahad F.</bdi>");
  });

  it("wraps the name in the 'Plans hosted by' heading of a profile, where the name comes first in Urdu", async () => {
    const en = await translator("en");
    const ur = await translator("ur");
    expect(html(withBdiName((name) => en.profile("public.plans", { name }), "Sana K."))).toBe(
      "Plans hosted by <bdi>Sana K.</bdi>",
    );
    expect(html(withBdiName((name) => ur.profile("public.plans", { name }), "Sana K."))).toBe(
      "<bdi>Sana K.</bdi> کے پلان",
    );
  });

  it("keeps an Urdu name in <bdi> too, and escapes markup in a name", async () => {
    const { ui } = await translator("ur");
    expect(html(withBdiName((name) => ui("planCard.hostedBy", { name }), "فہد"))).toBe(
      "میزبان: <bdi>فہد</bdi>",
    );
    expect(html(withBdiName((name) => ui("planCard.hostedBy", { name }), "<b>x</b>"))).toBe(
      "میزبان: <bdi>&lt;b&gt;x&lt;/b&gt;</bdi>",
    );
  });

  it("isolates every place the name appears in a message", () => {
    const node = withBdiName((name) => `${name} and ${name}`, "Ali");
    expect(html(node)).toBe("<bdi>Ali</bdi> and <bdi>Ali</bdi>");
  });

  it("returns the plain text when the message has no name, or the name is empty", () => {
    expect(html(withBdiName(() => "Hosted", "Ali"))).toBe("Hosted");
    expect(withBdiName((name) => `Hosted by ${name}`, "")).toBe("Hosted by ");
  });
});

describe("isolateName", () => {
  it("adds a first-strong isolate around the name in a right-to-left locale", () => {
    expect(isolateName("Fahad F.", "ur")).toBe(`${FSI}Fahad F.${PDI}`);
    expect(isolateName("", "ur")).toBe("");
  });

  it("leaves the name alone in English, so accessible names and on-screen text stay plain", async () => {
    expect(isolateName("Fahad F.", "en")).toBe("Fahad F.");
    const { requests } = await translator("en");
    expect(requests("pending.approveLabel", { name: isolateName("Bilal B.", "en") })).toBe(
      "Approve Bilal B.",
    );
    expect(requests("toast.approved", { name: isolateName("Bilal B.", "en") })).toBe(
      "Bilal B. approved",
    );
  });

  it("keeps the name isolated inside the Approve and Decline labels and the toast (Urdu)", async () => {
    const { requests } = await translator("ur");
    const who = isolateName("Fahad F.", "ur");
    expect(requests("pending.approveLabel", { name: who })).toBe(
      `${FSI}Fahad F.${PDI} کو قبول کریں`,
    );
    expect(requests("pending.declineLabel", { name: who })).toBe(
      `${FSI}Fahad F.${PDI} کو مسترد کریں`,
    );
    expect(requests("toast.approved", { name: who })).toBe(`${FSI}Fahad F.${PDI} کو قبول کر لیا`);
  });
});
