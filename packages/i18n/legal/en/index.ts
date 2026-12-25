import type { LegalSet } from "../types";
import { guidelines } from "./guidelines";
import { privacy } from "./privacy";
import { terms } from "./terms";

export const en: LegalSet = {
  // Set to false only after the English text below has been written and reviewed.
  draft: true,
  chrome: {
    draftTitle: "Draft, not yet reviewed",
    draftBody:
      "This page lists what each section will cover. The final text has not been written or reviewed yet.",
    covers: "This section will cover:",
    contactLabel: "Contact",
    contactPlaceholder: "[Contact address to be added]",
    otherPages: "Other legal pages",
  },
  documents: { terms, privacy, guidelines },
};
