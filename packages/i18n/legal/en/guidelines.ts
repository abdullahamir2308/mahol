import type { LegalDocument } from "../types";

/** Outline only: headings and what each section must cover. The text is written and reviewed elsewhere. */
export const guidelines: LegalDocument = {
  title: "Community guidelines",
  summary: "How we keep Mahol friendly and safe.",
  sections: [
    {
      id: "spirit",
      heading: "Why these guidelines exist",
      covers:
        "Mahol is for making friends through shared plans, not for dating; a calm and respectful place for everyone.",
    },
    {
      id: "respect",
      heading: "Be respectful",
      covers: "Kindness to everyone; no harassment, bullying, threats or hate.",
    },
    {
      id: "no-dating",
      heading: "No dating or soliciting",
      covers: "No romantic or sexual advances, selling, recruiting or asking for money.",
    },
    {
      id: "be-real",
      heading: "Be real",
      covers: "Your real first name and photos, no impersonation, and honest plan details.",
    },
    {
      id: "hosting",
      heading: "Hosting well",
      covers:
        "Clear and accurate plans, respecting who a plan is for (men only, women only, family), turning up, and cancelling in good time.",
    },
    {
      id: "joining",
      heading: "Joining well",
      covers: "Showing up, cancelling early, being on time, and respecting the host and the place.",
    },
    {
      id: "staying-safe",
      heading: "Staying safe",
      covers:
        "Meeting in public, telling someone you trust, using a family share link, and leaving if you feel uncomfortable.",
    },
    {
      id: "chat",
      heading: "Plan chats",
      covers: "Keep chats about the plan; no spam and no sharing other people's private details.",
    },
    {
      id: "not-allowed",
      heading: "What is not allowed",
      covers:
        "Illegal activity, violence, sexual content, drugs, gambling, hate speech and anything that puts people at risk.",
    },
    {
      id: "reporting",
      heading: "Reporting and blocking",
      covers:
        "How to report a person, message or plan, how to block, and that the person reported is never told who reported.",
    },
    {
      id: "what-happens",
      heading: "What happens next",
      covers: "Warnings, removed content, suspension and bans, and how to ask for a review.",
    },
    {
      id: "contact",
      heading: "Contact",
      covers: "Where to write with questions and review requests.",
    },
  ],
};
