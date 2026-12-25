import type { LegalDocument } from "../types";

/** Outline only: headings and what each section must cover. The text is written and reviewed elsewhere. */
export const terms: LegalDocument = {
  title: "Terms of use",
  summary: "The rules for using Mahol.",
  sections: [
    {
      id: "who-can-use",
      heading: "Who can use Mahol",
      covers:
        "Age 18 or older, one account per person, a real phone number and accurate profile details.",
    },
    {
      id: "what-mahol-is",
      heading: "What Mahol is, and is not",
      covers:
        "A way to make friends through shared-interest plans; not a dating service; Mahol does not run or guarantee plans.",
    },
    {
      id: "your-account",
      heading: "Your account",
      covers: "Signing in with your phone, keeping the account to yourself, and sharing it.",
    },
    {
      id: "plans",
      heading: "Plans: hosting and joining",
      covers:
        "Hosting and joining, requests and spots, cancelling, how reliability is counted, and who a plan is for (men only, women only, family).",
    },
    {
      id: "conduct",
      heading: "How to behave",
      covers:
        "Respect for others; no dating, solicitation, harassment, fraud, impersonation or illegal activity; a pointer to the community guidelines.",
    },
    {
      id: "your-content",
      heading: "What you post",
      covers: "Who owns it, what Mahol may show, and what must not be posted.",
    },
    {
      id: "safety",
      heading: "Safety and meeting people",
      covers:
        "Meeting people is your own choice, how to protect yourself, and how to report and block.",
    },
    {
      id: "costs",
      heading: "Costs",
      covers: "Who pays what on a plan, and whether Mahol handles any payment.",
    },
    {
      id: "reports-and-action",
      heading: "Reports, warnings, suspension and bans",
      covers:
        "How Mahol acts on reports, what people are told, how long a ban lasts, and how to ask for a review.",
    },
    {
      id: "ending",
      heading: "Ending your account",
      covers:
        "Deleting the account, what is kept and for how long, and what a ban means after deletion.",
    },
    {
      id: "liability",
      heading: "Responsibility and limits",
      covers: "What Mahol is and is not responsible for, and the limits of that responsibility.",
    },
    {
      id: "changes",
      heading: "Changes to these terms",
      covers: "How people are told about a new version and when they must accept again.",
    },
    {
      id: "law",
      heading: "Governing law and disputes",
      covers: "Which law applies and where disputes are handled.",
    },
    {
      id: "contact",
      heading: "Contact",
      covers: "Where to write with questions and review requests.",
    },
  ],
};
