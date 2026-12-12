import type { PublicPlan, PublicPlanFull } from "@mahol/db";
import type { Metadata } from "next";
import { ogImagePath, planPath } from "./origin";

export interface MetaText {
  siteName: string;
  genericTitle: string;
  genericDescription: string;
  unavailableTitle: string;
  /** One line from public fields only, e.g. "Hiking on Sat, Dec 20, 6:00 PM in F-9 Park. 4 spots left." */
  describe: (plan: PublicPlanFull) => string;
}

/**
 * Page metadata and link-preview tags for /p/[id]. Built from the LOGGED-OUT view of the plan only, so
 * it cannot contain anything private (no meeting point, description or member names) and a restricted
 * (women-only / men-only) plan gets a generic preview.
 */
export function buildPlanMetadata(input: {
  origin: string;
  planId: string;
  /** The logged-out result of getPublicPlan: null when the plan doesn't exist or isn't public. */
  plan: PublicPlan | null;
  text: MetaText;
}): Metadata {
  const { origin, planId, plan, text } = input;

  if (!plan) {
    return { title: text.unavailableTitle, robots: { index: false, follow: false } };
  }

  const url = `${origin}${planPath(planId)}`;
  const image = `${origin}${ogImagePath(planId)}`;
  const restricted = plan.restricted;
  const title = restricted ? text.genericTitle : plan.title;
  const description = restricted ? text.genericDescription : text.describe(plan);

  return {
    // The generic title already names the brand; the layout template would add it twice.
    title: restricted ? { absolute: title } : title,
    description,
    alternates: { canonical: url },
    // A restricted plan's existence is not something search engines should list.
    robots: restricted ? { index: false, follow: false } : undefined,
    openGraph: {
      type: "website",
      siteName: text.siteName,
      url,
      title,
      description,
      images: [{ url: image, width: 1200, height: 630, alt: title }],
    },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}
