import { LegalDocumentView } from "../_components/legal-document";
import { legalMetadata } from "../_lib/metadata";

export const generateMetadata = () => legalMetadata("guidelines");

/** Public, no data: opens signed out, in both languages (docs/phases/phase-2.5.md, G2). */
export default function GuidelinesPage() {
  return <LegalDocumentView slug="guidelines" />;
}
