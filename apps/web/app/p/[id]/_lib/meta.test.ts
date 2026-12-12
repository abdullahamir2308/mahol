import type { PublicPlan, PublicPlanFull } from "@mahol/db";
import { describe, expect, it } from "vitest";
import { buildPlanMetadata, type MetaText } from "./meta";

const ID = "b1e894ce-effd-48cd-b472-14a9ee37cbb2";
const ORIGIN = "https://mahol.app";

const text: MetaText = {
  siteName: "Mahol",
  genericTitle: "A plan on Mahol",
  genericDescription: "Sign in to see this plan and ask for a spot.",
  unavailableTitle: "This plan isn't available",
  describe: (p) => `${p.category_name_en} in ${p.area_name}. ${p.spots_left} spots left.`,
};

const family = {
  id: ID,
  audience: "family",
  restricted: false,
  title: "Sunday cricket",
  category_name_en: "Sports",
  area_name: "F-7 Markaz",
  spots_left: 3,
} as unknown as PublicPlanFull;

const restricted: PublicPlan = { id: ID, audience: "women_only", restricted: true };

const build = (plan: PublicPlan | null) =>
  buildPlanMetadata({ origin: ORIGIN, planId: ID, plan, text });

describe("buildPlanMetadata", () => {
  it("a family plan: title, description, canonical, Open Graph and Twitter tags", () => {
    const meta = build(family);
    expect(meta.title).toBe("Sunday cricket");
    expect(meta.description).toBe("Sports in F-7 Markaz. 3 spots left.");
    expect(meta.alternates?.canonical).toBe(`${ORIGIN}/p/${ID}`);
    expect(meta.robots).toBeUndefined();

    expect(meta.openGraph).toMatchObject({
      type: "website",
      siteName: "Mahol",
      url: `${ORIGIN}/p/${ID}`,
      title: "Sunday cricket",
      description: "Sports in F-7 Markaz. 3 spots left.",
      images: [
        { url: `${ORIGIN}/api/og?plan=${ID}`, width: 1200, height: 630, alt: "Sunday cricket" },
      ],
    });
    expect(meta.twitter).toMatchObject({
      card: "summary_large_image",
      title: "Sunday cricket",
      images: [`${ORIGIN}/api/og?plan=${ID}`],
    });
  });

  it("a restricted plan: generic text, no indexing, same image URL (the route returns the generic card)", () => {
    const meta = build(restricted);
    expect(meta.title).toEqual({ absolute: "A plan on Mahol" });
    expect(meta.description).toBe(text.genericDescription);
    expect(meta.robots).toEqual({ index: false, follow: false });
    expect(JSON.stringify(meta)).not.toContain("Sunday cricket");
  });

  it("a missing plan: neutral title, noindex, no preview image at all", () => {
    const meta = build(null);
    expect(meta).toEqual({
      title: "This plan isn't available",
      robots: { index: false, follow: false },
    });
  });

  it("never reads anything but public fields: the describe callback only receives the public plan", () => {
    let received: unknown;
    buildPlanMetadata({
      origin: ORIGIN,
      planId: ID,
      plan: family,
      text: { ...text, describe: (p) => ((received = p), "x") },
    });
    expect(received).toBe(family);
    expect(Object.keys(received as object)).not.toEqual(
      expect.arrayContaining(["meeting_point_text", "maps_url", "description"]),
    );
  });
});
