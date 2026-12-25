import type { LegalDocument } from "../types";

/** Outline only: headings and what each section must cover. The text is written and reviewed elsewhere. */
export const privacy: LegalDocument = {
  title: "Privacy policy",
  summary: "What Mahol does with your information.",
  sections: [
    {
      id: "who-we-are",
      heading: "Who we are",
      covers: "Who runs Mahol, who is responsible for your data, and how to reach them.",
    },
    {
      id: "what-we-collect",
      heading: "What we collect",
      covers:
        "Phone number; first name and last initial, gender, city, interests, bio and photos; plans, requests and messages; device and notification details; host verification documents; app usage and error data.",
    },
    {
      id: "how-we-use",
      heading: "How we use it",
      covers:
        "Running the service, keeping people safe, sending notifications, and understanding how the app is used.",
    },
    {
      id: "who-sees-what",
      heading: "Who sees what",
      covers:
        "What other people can see about you, the hide-from-men and photo settings, members-only plan details and family share links.",
    },
    {
      id: "sharing",
      heading: "Who we share it with",
      covers:
        "Service providers (hosting, database, message delivery, analytics, error reporting) and when the law requires it.",
    },
    {
      id: "where-stored",
      heading: "Where your data is stored",
      covers: "Where the servers are, and what happens when data moves between countries.",
    },
    {
      id: "retention",
      heading: "How long we keep it",
      covers:
        "Retention for the account, messages, verification documents, reports and evidence, and logs.",
    },
    {
      id: "your-rights",
      heading: "Your choices and rights",
      covers:
        "Downloading your data, deleting your account, correcting details, notification settings, and how to ask.",
    },
    {
      id: "security",
      heading: "How we protect it",
      covers: "The main safeguards in plain words, and what to do if you suspect a problem.",
    },
    {
      id: "age",
      heading: "Age",
      covers: "Mahol is for people aged 18 and over, and what happens if someone is younger.",
    },
    {
      id: "cookies",
      heading: "Cookies and similar technology",
      covers: "Sign-in and language cookies, analytics, and how to control them.",
    },
    {
      id: "changes",
      heading: "Changes to this policy",
      covers: "How people are told about changes.",
    },
    {
      id: "contact",
      heading: "Contact",
      covers: "Where to send questions, requests and complaints about your data.",
    },
  ],
};
