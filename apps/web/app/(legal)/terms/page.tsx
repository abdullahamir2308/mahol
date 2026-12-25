import { LegalDocumentView } from "../_components/legal-document";
import { legalMetadata } from "../_lib/metadata";

export const generateMetadata = () => legalMetadata("terms");

/** Public, no data: opens signed out, in both languages (docs/phases/phase-2.5.md, G2). */
export default function TermsPage() {
  return <LegalDocumentView slug="terms" />;
}
