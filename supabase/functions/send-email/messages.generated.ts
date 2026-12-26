// GENERATED from the `codeEmail` namespace of packages/i18n/messages/{en,ur}.json.
// Do not edit. Run `pnpm --filter @mahol/web notify:sync` after changing those keys.

export interface CodeEmailCatalog {
  brand: string;
  codeEmail: Record<"subject" | "intro" | "expiry" | "ignore", string>;
}

export const CODE_EMAIL_MESSAGES: Record<"en" | "ur", CodeEmailCatalog> = {
  "en": {
    "brand": "Mahol",
    "codeEmail": {
      "subject": "{code} is your {brand} code",
      "intro": "Here is your code to sign in to {brand}:",
      "expiry": "Type it on the sign-in page. It works once, for a short time. Never share it with anyone: we will not ask for it.",
      "ignore": "If you didn't ask for this code, you can ignore this email."
    }
  },
  "ur": {
    "brand": "ماحول",
    "codeEmail": {
      "subject": "{code} آپ کا {brand} کوڈ ہے",
      "intro": "{brand} میں سائن اِن کرنے کے لیے آپ کا کوڈ یہ ہے:",
      "expiry": "اسے سائن اِن کے صفحے پر لکھیں۔ یہ صرف ایک بار، تھوڑی دیر کے لیے کام کرتا ہے۔ اسے کسی کو نہ بتائیں: ہم آپ سے یہ کبھی نہیں پوچھیں گے۔",
      "ignore": "اگر آپ نے یہ کوڈ نہیں منگوایا تو اس ای میل کو نظر انداز کر دیں۔"
    }
  }
};
