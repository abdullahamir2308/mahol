import type { LegalSet } from "../types";
import { guidelines } from "./guidelines";
import { privacy } from "./privacy";
import { terms } from "./terms";

export const ur: LegalSet = {
  // Set to false only after the Urdu text below has been written and reviewed.
  draft: true,
  chrome: {
    draftTitle: "مسودہ، ابھی نظرِ ثانی نہیں ہوئی",
    draftBody: "اس صفحے پر ہر حصے کے موضوعات لکھے ہیں۔ حتمی متن ابھی لکھا یا جانچا نہیں گیا۔",
    covers: "اس حصے میں یہ شامل ہوگا:",
    contactLabel: "رابطہ",
    contactPlaceholder: "[رابطے کا پتہ جلد شامل کیا جائے گا]",
    otherPages: "دیگر قانونی صفحات",
  },
  documents: { terms, privacy, guidelines },
};
